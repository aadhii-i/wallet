package btc

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strconv"
	"strings"

	"github.com/go-chi/chi/v5"
	"github.com/qdwallet/wallet-api/internal/platform/httpx"
)

// Handlers serves only explicitly configured Bitcoin networks. Missing networks
// return 404 and never fall back to another network's service.
type Handlers struct {
	services map[Network]*Service
}

// NewHandlers builds the Bitcoin HTTP handlers. svc may be nil.
func NewHandlers(svc *Service) *Handlers {
	services := make(map[Network]*Service)
	if svc != nil {
		services[svc.Network()] = svc
	}
	return NewNetworkHandlers(services)
}

// NewNetworkHandlers keeps providers separate. Missing networks fail closed.
func NewNetworkHandlers(services map[Network]*Service) *Handlers {
	copy := make(map[Network]*Service)
	for network, svc := range services {
		if svc != nil && ValidNetwork(network) && svc.Network() == network {
			copy[network] = svc
		}
	}
	return &Handlers{services: copy}
}

func (h *Handlers) GetIdentity(w http.ResponseWriter, r *http.Request) {
	network, ok := h.resolve(w, r)
	if !ok {
		return
	}
	httpx.WriteJSON(w, 200, map[string]string{"genesis": Genesis(network)})
}

// GetFees implements GET /v1/btc/{network}/fees.
func (h *Handlers) GetFees(w http.ResponseWriter, r *http.Request) {
	network, ok := h.resolve(w, r)
	if !ok {
		return
	}
	quote, err := h.services[network].Fees(r.Context())
	if err != nil {
		httpx.InternalError(w, r, "INTERNAL", "")
		return
	}
	if !quote.Live || quote.Capped {
		code, detail := "BTC_FEES_UNAVAILABLE", "Current Bitcoin fees and chain height could not be verified"
		if quote.Capped {
			code, detail = "BTC_FEE_CAP_EXCEEDED", "Current fee estimates exceed the configured operator limit"
		}
		httpx.WriteProblem(w, r, http.StatusServiceUnavailable, code, "Bitcoin fees unavailable", detail)
		return
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]any{"fees": quote})
}

// GetUTXOs implements GET /v1/btc/{network}/address/{address}/utxos.
func (h *Handlers) GetUTXOs(w http.ResponseWriter, r *http.Request) {
	network, ok := h.resolve(w, r)
	if !ok {
		return
	}
	address := chi.URLParam(r, "address")
	if err := ValidateAddress(address, network); err != nil {
		httpx.BadRequest(w, r, "INVALID_ADDRESS", "address is not a valid address for this network")
		return
	}
	utxos, err := h.services[network].UTXOs(r.Context(), address)
	if err != nil {
		httpx.InternalError(w, r, "INTERNAL", "")
		return
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]any{"utxos": utxos})
}

// GetAddressUsed includes coinbase and spent history, unlike display filtering.
func (h *Handlers) GetAddressUsed(w http.ResponseWriter, r *http.Request) {
	network, ok := h.resolve(w, r)
	if !ok {
		return
	}
	address := chi.URLParam(r, "address")
	if ValidateAddress(address, network) != nil {
		httpx.BadRequest(w, r, "INVALID_ADDRESS", "invalid address")
		return
	}
	transactions, err := h.services[network].esplora.GetAddressTxs(r.Context(), address, "")
	if err != nil {
		httpx.WriteProblem(w, r, http.StatusServiceUnavailable, "BTC_DISCOVERY_UNAVAILABLE", "Discovery unavailable", "could not determine address activity")
		return
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]bool{"used": len(transactions) > 0})
}

// GetHistory implements GET /v1/btc/{network}/address/{address}/history.
func (h *Handlers) GetHistory(w http.ResponseWriter, r *http.Request) {
	network, ok := h.resolve(w, r)
	if !ok {
		return
	}
	address := chi.URLParam(r, "address")
	if err := ValidateAddress(address, network); err != nil {
		httpx.BadRequest(w, r, "INVALID_ADDRESS", "address is not a valid address for this network")
		return
	}
	limit := defaultHistoryLimit
	if l := r.URL.Query().Get("limit"); l != "" {
		if n, err := strconv.Atoi(l); err == nil && n > 0 && n <= maxHistoryLimit {
			limit = n
		}
	}
	items, next, err := h.services[network].History(r.Context(), address, r.URL.Query().Get("cursor"), limit)
	if err != nil {
		httpx.InternalError(w, r, "INTERNAL", "")
		return
	}
	resp := map[string]any{"items": items}
	if next != "" {
		resp["nextCursor"] = next
	}
	httpx.WriteJSON(w, http.StatusOK, resp)
}

// GetOutspend returns a candidate spender. Clients must verify its raw input.
func (h *Handlers) GetOutspend(w http.ResponseWriter, r *http.Request) {
	network, ok := h.resolve(w, r)
	if !ok {
		return
	}
	hash := chi.URLParam(r, "hash")
	index := chi.URLParam(r, "vout")
	n, err := strconv.ParseUint(index, 10, 32)
	if !validTxID(hash) || err != nil || strconv.FormatUint(n, 10) != index {
		httpx.BadRequest(w, r, "INVALID_OUTPOINT", "invalid Bitcoin outpoint")
		return
	}
	body, err := h.services[network].esplora.get(r.Context(), "/tx/"+hash+"/outspend/"+index)
	var result struct {
		Spent *bool   `json:"spent"`
		TxID  string  `json:"txid,omitempty"`
		Vin   *uint32 `json:"vin,omitempty"`
	}
	if err != nil || json.Unmarshal(body, &result) != nil || result.Spent == nil ||
		(*result.Spent && (!validTxID(result.TxID) || result.Vin == nil)) ||
		(!*result.Spent && (result.TxID != "" || result.Vin != nil)) {
		httpx.WriteProblem(w, r, http.StatusServiceUnavailable, "BTC_OUTSPEND_UNAVAILABLE", "Spend status unavailable", "cannot establish output status")
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	httpx.WriteJSON(w, http.StatusOK, result)
}

// GetTransaction implements GET /v1/btc/{network}/tx/{hash}.
func (h *Handlers) GetTransaction(w http.ResponseWriter, r *http.Request) {
	network, ok := h.resolve(w, r)
	if !ok {
		return
	}
	hash := strings.TrimSpace(chi.URLParam(r, "hash"))
	if !validTxID(hash) {
		httpx.BadRequest(w, r, "INVALID_TXID", "transaction id must be 64 hex characters")
		return
	}
	detail, err := h.services[network].Transaction(r.Context(), hash)
	if err != nil {
		if errors.Is(err, ErrTxNotFound) {
			httpx.NotFound(w, r, "NOT_FOUND", "")
			return
		}
		httpx.InternalError(w, r, "INTERNAL", "")
		return
	}
	httpx.WriteJSON(w, http.StatusOK, detail)
}

// Broadcast implements POST /v1/btc/{network}/broadcast with body {"raw":"<hex>"}.
func (h *Handlers) GetRawTransaction(w http.ResponseWriter, r *http.Request) {
	network, ok := h.resolve(w, r)
	if !ok {
		return
	}
	hash := chi.URLParam(r, "hash")
	if !validTxID(hash) {
		httpx.BadRequest(w, r, "INVALID_TXID", "invalid transaction id")
		return
	}
	raw, err := h.services[network].esplora.GetRawTransaction(r.Context(), hash)
	if err != nil {
		httpx.WriteProblem(w, r, http.StatusServiceUnavailable, "BTC_PREVOUT_UNAVAILABLE", "Previous transaction unavailable", "could not verify the previous transaction")
		return
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]string{"raw": raw})
}

// Broadcast implements POST /v1/btc/{network}/broadcast with body {"raw":"<hex>"}.
func (h *Handlers) Broadcast(w http.ResponseWriter, r *http.Request) {
	network, ok := h.resolve(w, r)
	if !ok {
		return
	}
	body, err := io.ReadAll(r.Body)
	if err != nil {
		if strings.Contains(err.Error(), "too large") {
			httpx.BadRequest(w, r, "INVALID_TX", "raw transaction is too large")
			return
		}
		httpx.BadRequest(w, r, "INVALID_REQUEST", "could not read request body")
		return
	}
	var payload struct {
		Raw string `json:"raw"`
	}
	if err := json.Unmarshal(body, &payload); err != nil {
		httpx.BadRequest(w, r, "INVALID_REQUEST", "body must be {\"raw\":\"<hex>\"}")
		return
	}
	txid, err := h.services[network].Broadcast(r.Context(), payload.Raw)
	if err != nil {
		if errors.Is(err, ErrInvalidTx) {
			httpx.BadRequest(w, r, "INVALID_TX", "transaction was rejected by the Bitcoin node")
			return
		}
		httpx.InternalError(w, r, "INTERNAL", "")
		return
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]any{"txid": txid})
}

// resolve selects exactly the requested service and checks its upstream.
// A missing network returns 404; unavailable or mismatched identity returns 503.
func (h *Handlers) resolve(w http.ResponseWriter, r *http.Request) (Network, bool) {
	requested := Network(chi.URLParam(r, "network"))
	if !ValidNetwork(requested) {
		httpx.NotFound(w, r, "NOT_FOUND", "")
		return "", false
	}
	svc := h.services[requested]
	if svc == nil {
		httpx.NotFound(w, r, "NOT_FOUND", "")
		return "", false
	}
	fresh := strings.HasSuffix(r.URL.Path, "/identity") || strings.HasSuffix(r.URL.Path, "/broadcast")
	if err := svc.CheckNetwork(r.Context(), fresh); err != nil {
		code, detail := "BTC_UPSTREAM_UNAVAILABLE", "The selected Bitcoin network could not be verified"
		if errors.Is(err, ErrNetworkMismatch) {
			code, detail = "BTC_NETWORK_MISMATCH", "Bitcoin upstream identity does not match the selected network"
		}
		httpx.WriteProblem(w, r, http.StatusServiceUnavailable, code, "Bitcoin network unavailable", detail)
		return "", false
	}
	return requested, true
}

// validTxID reports whether hash looks like a transaction id.
func validTxID(hash string) bool {
	if len(hash) != 64 {
		return false
	}
	for i := 0; i < len(hash); i++ {
		if !isHexDigit(hash[i]) {
			return false
		}
	}
	return true
}
