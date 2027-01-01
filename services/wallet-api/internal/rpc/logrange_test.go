package rpc_test

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/qdwallet/wallet-api/internal/rpc"
)

// capped behaves like Alchemy's free tier: eth_getLogs over more than 10
// blocks is refused with HTTP 400 and a JSON-RPC error naming the limit.
func capped(t *testing.T, calls *atomic.Int32) *httptest.Server {
	t.Helper()
	return httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		var req struct {
			Method string `json:"method"`
			Params []struct {
				FromBlock string `json:"fromBlock"`
				ToBlock   string `json:"toBlock"`
			} `json:"params"`
		}
		_ = json.NewDecoder(r.Body).Decode(&req)
		from, _ := strconv.ParseUint(strings.TrimPrefix(req.Params[0].FromBlock, "0x"), 16, 64)
		to, _ := strconv.ParseUint(strings.TrimPrefix(req.Params[0].ToBlock, "0x"), 16, 64)
		if to-from+1 > 10 {
			w.WriteHeader(http.StatusBadRequest)
			_, _ = io.WriteString(w, `{"jsonrpc":"2.0","id":1,"error":{"code":-32600,"message":"Under the Free tier plan, you can make eth_getLogs requests with up to a 10 block range. Upgrade to PAYG for expanded block range."}}`)
			return
		}
		_, _ = io.WriteString(w, `{"jsonrpc":"2.0","id":1,"result":[{"capped":true}]}`)
	}))
}

func uncapped(calls *atomic.Int32) *httptest.Server {
	return httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		_, _ = io.WriteString(w, `{"jsonrpc":"2.0","id":1,"result":[{"fallback":true}]}`)
	}))
}

func logsParams(from, to uint64) []any {
	return []any{map[string]any{"fromBlock": "0x" + strconv.FormatUint(from, 16), "toBlock": "0x" + strconv.FormatUint(to, 16)}}
}

func TestLogRangeCapIsLearnedAndWideRangesSkipTheCappedProvider(t *testing.T) {
	var a, b atomic.Int32
	alchemy, fallback := capped(t, &a), uncapped(&b)
	defer alchemy.Close()
	defer fallback.Close()
	var logs bytes.Buffer
	pool := rpc.NewPool(11155111, []rpc.Upstream{{Name: "alchemy", URL: alchemy.URL + "/v2/SECRETKEY"}, {Name: "publicnode", URL: fallback.URL}},
		slog.New(slog.NewTextHandler(&logs, nil)))
	ctx := context.Background()

	// First wide request: Alchemy refuses (once), the fallback serves it.
	out, err := pool.Call(ctx, "eth_getLogs", logsParams(100, 2099))
	if err != nil || !strings.Contains(string(out), "fallback") {
		t.Fatalf("first wide call: %s, %v", out, err)
	}
	if a.Load() != 1 || b.Load() != 1 {
		t.Fatalf("calls alchemy=%d fallback=%d", a.Load(), b.Load())
	}
	// Later wide requests go straight to the fallback: no doomed call to Alchemy.
	for i := uint64(0); i < 5; i++ {
		if _, err := pool.Call(ctx, "eth_getLogs", logsParams(3000+i*2000, 4999+i*2000)); err != nil {
			t.Fatal(err)
		}
	}
	if a.Load() != 1 || b.Load() != 6 {
		t.Fatalf("after learning: alchemy=%d fallback=%d", a.Load(), b.Load())
	}
	// Ranges within the cap still use Alchemy first.
	out, err = pool.Call(ctx, "eth_getLogs", logsParams(500, 509))
	if err != nil || !strings.Contains(string(out), "capped") || a.Load() != 2 {
		t.Fatalf("narrow call: %s, %v, alchemy=%d", out, err, a.Load())
	}
	// A plan limit is not an outage: Alchemy still serves other methods first,
	// nothing was logged as an upstream error, and the key never appears.
	if strings.Contains(logs.String(), "non-2xx") || strings.Contains(logs.String(), "SECRETKEY") {
		t.Fatalf("logs: %s", logs.String())
	}
	if !strings.Contains(logs.String(), "max_blocks=10") {
		t.Fatalf("expected one warning naming the limit, got: %s", logs.String())
	}
}

func TestLogRangeErrorReachesACallerWithNoOtherProvider(t *testing.T) {
	var a atomic.Int32
	alchemy := capped(t, &a)
	defer alchemy.Close()
	pool := rpc.NewPool(11155111, []rpc.Upstream{{Name: "alchemy", URL: alchemy.URL}}, slog.New(slog.NewTextHandler(io.Discard, nil)))
	// The only provider is still asked (there is nowhere else to go), and the
	// caller gets the stated limit so it can shrink its range (the indexer does).
	for i := 0; i < 2; i++ {
		_, err := pool.Call(context.Background(), "eth_getLogs", logsParams(uint64(100+i*5000), uint64(2099+i*5000)))
		var lr *rpc.LogRangeError
		if !errors.As(err, &lr) || lr.Cap != 10 || !strings.Contains(err.Error(), "10 block range") {
			t.Fatalf("call %d: %v", i, err)
		}
	}
	if a.Load() != 2 {
		t.Fatalf("alchemy calls = %d", a.Load())
	}
}
