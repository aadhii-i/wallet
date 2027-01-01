package rpc

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/qdwallet/wallet-api/internal/platform/metrics"
	"golang.org/x/time/rate"
)

// circuitState is a classic 3-state circuit breaker.
type circuitState int

const (
	circuitClosed circuitState = iota
	circuitOpen
	circuitHalfOpen
)

const (
	consecutiveFailuresToOpen = 5
	openDuration              = 30 * time.Second
	healthCheckInterval       = 10 * time.Second
	headLagDemoteThreshold    = 3
)

// Provider is one upstream RPC endpoint. The URL is never logged or
// exposed to clients; only Name is. Even error logging must never include
// URL or err.Error() from a raw *url.Error, since that embeds the full
// request URL -- which for most providers includes the API key as a path
// segment or query parameter.
type Provider struct {
	Name string
	URL  string

	httpClient *http.Client
	limiter    *rate.Limiter
	logger     *slog.Logger

	mu               sync.Mutex
	state            circuitState
	consecutiveFails int
	openedAt         time.Time
	healthy          bool
	headBlock        uint64
	// chainVerified is set once the upstream's eth_chainId matched the pool's
	// chain; wrongChain once it did not. A wrong-chain provider is never used
	// again: a Mainnet URL configured under EVM_RPC_11155111 would otherwise
	// serve Mainnet balances labelled as Sepolia.
	chainVerified bool
	wrongChain    bool

	// bgLimiter paces background calls (nil: unlimited). cooldownUntil is
	// set by an HTTP 429; cooldownStep is the current cooldown length.
	bgLimiter     *rate.Limiter
	cooldownUntil time.Time
	cooldownStep  time.Duration

	// logRangeCap is the widest eth_getLogs block range this provider said
	// it accepts (0: none seen). Wider requests skip it when another
	// provider can serve them: Alchemy's free tier, for one, accepts 10.
	logRangeCap uint64
}

func newProvider(name, url string, logger *slog.Logger) *Provider {
	if logger == nil {
		logger = slog.Default()
	}
	return &Provider{
		Name:       name,
		URL:        url,
		httpClient: &http.Client{},
		limiter:    rate.NewLimiter(rate.Limit(50), 100),
		logger:     logger,
		healthy:    true,
	}
}

// heavyClientMethods are read methods whose latency/timeout behaviour is
// substantially controlled by client-supplied parameters (a wide
// eth_getLogs range, an expensive eth_call/eth_estimateGas payload). A
// timeout on one of these must not count against the shared provider
// circuit breaker, or a single abusive caller could open the breaker for
// every other user of that provider. Transport errors, non-2xx responses,
// and health-probe failures always count regardless of method.
var heavyClientMethods = map[string]struct{}{
	"eth_call":        {},
	"eth_estimateGas": {},
	"eth_getLogs":     {},
}

// shouldCountAsProviderFailure decides whether err, encountered while
// calling method, should be recorded against the provider's circuit
// breaker. Excluded: the client cancelling its own request (it navigated
// away or closed the tab, which says nothing about the upstream), and a
// context-deadline timeout on a heavy, client-parameterized method. Local
// quota exhaustion and upstream throttling also leave the circuit intact.
// Everything else (connection errors, non-2xx, decode failures, timeouts on
// other methods) counts as before.
func shouldCountAsProviderFailure(err error, method string) bool {
	var lr *LogRangeError
	if errors.Is(err, context.Canceled) || IsRateLimited(err) || errors.As(err, &lr) {
		return false // a plan limit on log ranges is not an outage
	}
	if _, heavy := heavyClientMethods[method]; heavy && errors.Is(err, context.DeadlineExceeded) {
		return false
	}
	return true
}

// sanitizeUpstreamErr strips any upstream URL (and therefore any embedded
// API key) from a transport error, returning only the unwrapped underlying
// cause (e.g. "context deadline exceeded", "connection refused"). Go's HTTP
// client wraps transport errors in a *url.Error whose Error() string
// includes the full request URL, so this must never be skipped.
func sanitizeUpstreamErr(err error) error {
	var urlErr *url.Error
	if errors.As(err, &urlErr) {
		return urlErr.Err
	}
	return err
}

// allowRequest checks (and, for half-open, transitions) the circuit state.
func (p *Provider) allowRequest() bool {
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.wrongChain {
		return false
	}
	switch p.state {
	case circuitOpen:
		if time.Since(p.openedAt) >= openDuration {
			p.state = circuitHalfOpen
			return true
		}
		return false
	default:
		return true
	}
}

func (p *Provider) recordSuccess() {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.consecutiveFails = 0
	p.state = circuitClosed
	p.cooldownStep = 0
}

func (p *Provider) recordFailure() {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.consecutiveFails++
	if p.state == circuitHalfOpen || p.consecutiveFails >= consecutiveFailuresToOpen {
		p.state = circuitOpen
		p.openedAt = time.Now()
	}
}

func (p *Provider) isOpen() bool {
	p.mu.Lock()
	defer p.mu.Unlock()
	return p.state == circuitOpen && time.Since(p.openedAt) < openDuration
}

func (p *Provider) setHealth(healthy bool, head uint64) {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.healthy = healthy
	p.headBlock = head
}

func (p *Provider) Healthy() bool {
	p.mu.Lock()
	defer p.mu.Unlock()
	return p.healthy && p.state != circuitOpen && !p.wrongChain
}

// WrongChain reports whether the upstream answered eth_chainId with a chain
// other than the one it is configured for.
func (p *Provider) WrongChain() bool {
	p.mu.Lock()
	defer p.mu.Unlock()
	return p.wrongChain
}

// rpcEnvelope is a minimal JSON-RPC 2.0 request/response envelope.
type rpcEnvelope struct {
	JSONRPC string          `json:"jsonrpc"`
	ID      json.RawMessage `json:"id,omitempty"`
	Method  string          `json:"method,omitempty"`
	Params  json.RawMessage `json:"params,omitempty"`
	Result  json.RawMessage `json:"result,omitempty"`
	Error   *rpcError       `json:"error,omitempty"`
}

type rpcError struct {
	Code    int             `json:"code"`
	Message string          `json:"message"`
	Data    json.RawMessage `json:"data,omitempty"`
}

// call sends one JSON-RPC request to the provider with the given timeout.
func (p *Provider) call(ctx context.Context, chainIDLabel string, req rpcEnvelope, timeout time.Duration) (*rpcEnvelope, error) {
	if !p.limiter.Allow() {
		wait := backoffBase
		if limit := p.limiter.Limit(); limit > 0 {
			wait = time.Duration(float64(time.Second) / float64(limit))
		}
		return nil, &RateLimitedError{Provider: p.Name, RetryAfter: wait, Local: true}
	}
	ctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()

	body, err := json.Marshal(req)
	if err != nil {
		return nil, err
	}
	httpReq, err := http.NewRequestWithContext(ctx, http.MethodPost, p.URL, bytes.NewReader(body))
	if err != nil {
		return nil, err
	}
	httpReq.Header.Set("Content-Type", "application/json")

	start := time.Now()
	resp, err := p.httpClient.Do(httpReq)
	duration := time.Since(start)
	metrics.RPCUpstreamDuration.WithLabelValues(chainIDLabel, p.Name, req.Method).Observe(duration.Seconds())
	if err != nil {
		cause := sanitizeUpstreamErr(err)
		metrics.RPCUpstreamErrors.WithLabelValues(chainIDLabel, p.Name, req.Method, "transport").Inc()
		// Log provider name + unwrapped cause only -- never the raw error,
		// which for a *url.Error includes the full upstream URL (and thus
		// any API key baked into it).
		p.logger.Error("rpc upstream request failed",
			slog.String("provider", p.Name),
			slog.String("chain_id", chainIDLabel),
			slog.String("method", req.Method),
			slog.String("cause", cause.Error()),
		)
		return nil, fmt.Errorf("rpc: provider %s: %w", p.Name, cause)
	}
	defer resp.Body.Close()
	if resp.StatusCode == http.StatusTooManyRequests {
		retryAfter := parseRetryAfter(resp.Header.Get("Retry-After"), time.Now())
		p.noteRateLimited(retryAfter)
		metrics.RPCUpstreamErrors.WithLabelValues(chainIDLabel, p.Name, req.Method, "rate_limited").Inc()
		p.logger.Warn("rpc upstream rate limited",
			slog.String("provider", p.Name),
			slog.String("chain_id", chainIDLabel),
			slog.String("method", req.Method),
			slog.Int("status", resp.StatusCode),
			slog.Duration("cooldown", p.coolingFor()),
		)
		return nil, &RateLimitedError{Provider: p.Name, RetryAfter: retryAfter}
	}
	if resp.StatusCode >= 300 {
		// Providers explain a refusal in a JSON-RPC error body (Alchemy answers
		// an over-wide eth_getLogs with HTTP 400 and the range it accepts).
		msg := p.upstreamMessage(resp.Body)
		if n := p.noteLogRange(req.Method, msg); n > 0 {
			metrics.RPCUpstreamErrors.WithLabelValues(chainIDLabel, p.Name, req.Method, "log_range").Inc()
			return nil, &LogRangeError{Provider: p.Name, Cap: n, Message: msg}
		}
		metrics.RPCUpstreamErrors.WithLabelValues(chainIDLabel, p.Name, req.Method, "http_status").Inc()
		p.logger.Error("rpc upstream returned non-2xx",
			slog.String("provider", p.Name),
			slog.String("chain_id", chainIDLabel),
			slog.String("method", req.Method),
			slog.Int("status", resp.StatusCode),
			slog.String("message", msg),
		)
		if msg != "" {
			return nil, fmt.Errorf("rpc: provider %s returned HTTP %d: %s", p.Name, resp.StatusCode, msg)
		}
		return nil, fmt.Errorf("rpc: provider %s returned HTTP %d", p.Name, resp.StatusCode)
	}
	var out rpcEnvelope
	if err := json.NewDecoder(resp.Body).Decode(&out); err != nil {
		metrics.RPCUpstreamErrors.WithLabelValues(chainIDLabel, p.Name, req.Method, "decode").Inc()
		return nil, fmt.Errorf("rpc: provider %s: decode response: %w", p.Name, err)
	}
	if out.Error != nil {
		p.noteLogRange(req.Method, out.Error.Message) // some providers refuse with HTTP 200
	}
	return &out, nil
}

// LogRangeError: the provider refused an eth_getLogs range wider than Cap.
// The message is the provider's own (it names the range it accepts), so a
// caller that has no other provider can shrink its range and retry.
type LogRangeError struct {
	Provider string
	Cap      uint64
	Message  string
}

func (e *LogRangeError) Error() string {
	return fmt.Sprintf("rpc: provider %s accepts eth_getLogs ranges of at most %d blocks: %s", e.Provider, e.Cap, e.Message)
}

// logRangeRE matches how providers state their eth_getLogs range limit
// ("up to a 10 block range", "block range limit 2000", "maximum range of 1000").
var logRangeRE = regexp.MustCompile(`(?i)(\d+)[ -]block range|block range (?:of |limit (?:is |of )?)?(\d+)|max(?:imum)? (?:block )?range (?:of |is )?(\d+)`)

func statedLogRange(msg string) uint64 {
	m := logRangeRE.FindStringSubmatch(msg)
	for _, g := range m[min(1, len(m)):] {
		if n, err := strconv.ParseUint(g, 10, 64); err == nil && n > 0 {
			return n
		}
	}
	return 0
}

// noteLogRange records the range a provider stated for eth_getLogs and
// returns it (0 when msg states none). It warns once per new limit.
func (p *Provider) noteLogRange(method, msg string) uint64 {
	if method != "eth_getLogs" {
		return 0
	}
	n := statedLogRange(msg)
	if n == 0 {
		return 0
	}
	p.mu.Lock()
	changed := p.logRangeCap != n
	p.logRangeCap = n
	p.mu.Unlock()
	if changed {
		p.logger.Warn("rpc provider caps eth_getLogs ranges; wider requests go to the next provider",
			slog.String("provider", p.Name), slog.Uint64("max_blocks", n))
	}
	return n
}

// skipsLogRange reports whether an eth_getLogs request spans more blocks than
// this provider accepts (so it should go to another provider first).
func (p *Provider) skipsLogRange(method string, params json.RawMessage) bool {
	if method != "eth_getLogs" {
		return false
	}
	p.mu.Lock()
	limit := p.logRangeCap
	p.mu.Unlock()
	if limit == 0 {
		return false
	}
	var arr []struct {
		FromBlock string `json:"fromBlock"`
		ToBlock   string `json:"toBlock"`
	}
	if err := json.Unmarshal(params, &arr); err != nil || len(arr) != 1 {
		return false
	}
	from, ok1 := parseHexBlock(arr[0].FromBlock)
	to, ok2 := parseHexBlock(arr[0].ToBlock)
	return ok1 && ok2 && to >= from && to-from+1 > limit
}

// upstreamMessage reads a provider's JSON-RPC error message from an error
// response, without the provider URL (which can carry an API key), capped.
func (p *Provider) upstreamMessage(body io.Reader) string {
	raw, _ := io.ReadAll(io.LimitReader(body, 16<<10))
	var env struct {
		Error *struct {
			Message string `json:"message"`
		} `json:"error"`
	}
	if json.Unmarshal(raw, &env) != nil || env.Error == nil {
		return ""
	}
	msg := env.Error.Message
	if p.URL != "" {
		msg = strings.ReplaceAll(msg, p.URL, "[provider]")
		if u, err := url.Parse(p.URL); err == nil && len(u.Path) > 1 {
			msg = strings.ReplaceAll(msg, u.Path, "[provider]")
		}
	}
	if len(msg) > 300 {
		msg = msg[:300]
	}
	return msg
}

// Pool manages the ordered set of providers for one chain.
type Pool struct {
	chainID   int64
	providers []*Provider
	reads     readShare
}

// NewPool builds a provider pool for one chain. logger may be nil, in which
// case slog.Default() is used.
func NewPool(chainID int64, upstreams []Upstream, logger *slog.Logger) *Pool {
	p := &Pool{chainID: chainID}
	for _, u := range upstreams {
		p.providers = append(p.providers, newProvider(u.Name, u.URL, logger))
	}
	return p
}

// Upstream mirrors config.RPCUpstream without importing the config
// package, keeping internal/rpc free of a config dependency.
type Upstream struct {
	Name string
	URL  string
}

func (p *Pool) chainLabel() string { return strconv.FormatInt(p.chainID, 10) }

// candidates returns providers in priority order, skipping open-circuit
// ones, for a read method's failover attempts. Providers cooling down after
// an HTTP 429 come last.
func (p *Pool) candidates() []*Provider {
	out := make([]*Provider, 0, len(p.providers))
	var cooling []*Provider
	for _, prov := range p.providers {
		if prov.allowRequest() {
			if prov.coolingFor() > 0 {
				cooling = append(cooling, prov)
			} else {
				out = append(out, prov)
			}
		}
	}
	out = append(out, cooling...)
	if len(out) == 0 {
		// Every circuit is open: still try the providers so the system
		// fails loudly rather than refusing all traffic silently -- but
		// never one serving the wrong chain.
		for _, prov := range p.providers {
			if !prov.WrongChain() {
				out = append(out, prov)
			}
		}
	}
	return out
}

// ByName returns the first provider with the given name (used for the
// Alchemy history provider integration).
func (p *Pool) ByName(name string) (*Provider, bool) {
	for _, prov := range p.providers {
		if prov.Name == name {
			return prov, true
		}
	}
	return nil, false
}

func (p *Pool) Providers() []*Provider { return p.providers }

// StartHealthChecks launches the periodic eth_blockNumber probe (spec §25.2)
// until ctx is cancelled.
func (p *Pool) StartHealthChecks(ctx context.Context) {
	ticker := time.NewTicker(healthCheckInterval)
	go func() {
		defer ticker.Stop()
		p.checkHealthOnce(ctx)
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				p.checkHealthOnce(ctx)
			}
		}
	}()
}

func (p *Pool) checkHealthOnce(ctx context.Context) {
	var best uint64
	heads := make(map[*Provider]uint64, len(p.providers))
	for _, prov := range p.providers {
		if !p.verifyChain(ctx, prov) {
			prov.setHealth(false, 0)
			metrics.RPCProviderHealthy.WithLabelValues(p.chainLabel(), prov.Name).Set(0)
			continue
		}
		req := rpcEnvelope{JSONRPC: "2.0", ID: json.RawMessage("1"), Method: "eth_blockNumber"}
		resp, err := prov.call(ctx, p.chainLabel(), req, 3*time.Second)
		if IsRateLimited(err) {
			continue // Admission pressure does not establish that the node is unhealthy.
		}
		if err != nil || resp.Error != nil {
			prov.recordFailure()
			prov.setHealth(false, 0)
			metrics.RPCProviderHealthy.WithLabelValues(p.chainLabel(), prov.Name).Set(0)
			continue
		}
		prov.recordSuccess()
		var hexBlock string
		_ = json.Unmarshal(resp.Result, &hexBlock)
		head, _ := parseHexBlock(hexBlock)
		heads[prov] = head
		if head > best {
			best = head
		}
	}
	for prov, head := range heads {
		lag := int64(best) - int64(head)
		healthy := lag <= headLagDemoteThreshold
		prov.setHealth(healthy, head)
		val := 0.0
		if healthy {
			val = 1.0
		}
		metrics.RPCProviderHealthy.WithLabelValues(p.chainLabel(), prov.Name).Set(val)
		metrics.RPCProviderHeadLag.WithLabelValues(p.chainLabel(), prov.Name).Set(float64(lag))
	}
}

// verifyChain checks, once per provider, that the upstream's eth_chainId is
// the chain this pool serves. It returns false while the check has not
// succeeded (unreachable upstream) or after it found a mismatch.
func (p *Pool) verifyChain(ctx context.Context, prov *Provider) bool {
	prov.mu.Lock()
	verified, wrong := prov.chainVerified, prov.wrongChain
	prov.mu.Unlock()
	if wrong {
		return false
	}
	if verified {
		return true
	}
	req := rpcEnvelope{JSONRPC: "2.0", ID: json.RawMessage("1"), Method: "eth_chainId"}
	resp, err := prov.call(ctx, p.chainLabel(), req, 3*time.Second)
	if err != nil {
		if shouldCountAsProviderFailure(err, req.Method) {
			prov.recordFailure()
		}
		return false
	}
	if resp.Error != nil {
		prov.recordFailure()
		return false
	}
	var hexID string
	_ = json.Unmarshal(resp.Result, &hexID)
	got, ok := parseHexBlock(hexID)
	prov.mu.Lock()
	defer prov.mu.Unlock()
	if !ok || got != uint64(p.chainID) {
		prov.wrongChain = true
		// Provider name and chain ids only -- never the URL.
		prov.logger.Error("rpc upstream serves a different chain; provider disabled",
			slog.String("provider", prov.Name),
			slog.String("chain_id", p.chainLabel()),
			slog.String("upstream_chain_id", hexID),
		)
		return false
	}
	prov.chainVerified = true
	return true
}
