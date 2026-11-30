package hedera

import (
	"encoding/json"
	"github.com/go-chi/chi/v5"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestHederaRoutesAndBalancesStayOnTheirLedger(t *testing.T) {
	testSvc := NewService(mockMirrorResponse(t, 200, `{"account":"0.0.123","balance":{"balance":5}}`))
	mainSvc := NewNetworkService(mockMirrorResponse(t, 200, `{"account":"0.0.123","balance":{"balance":9007199254740993}}`), "mainnet")
	h := NewNetworkHandlers(map[string]*Service{"testnet": testSvc, "mainnet": mainSvc})
	r := chi.NewRouter()
	r.Get("/v1/hedera/{network}/account/{accountId}/balance", h.GetBalance)
	for _, tc := range []struct{ network, want string }{{"testnet", "5"}, {"mainnet", "9007199254740993"}} {
		w := httptest.NewRecorder()
		r.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/v1/hedera/"+tc.network+"/account/0.0.123/balance?exact=true", nil))
		var body map[string]any
		_ = json.Unmarshal(w.Body.Bytes(), &body)
		if w.Code != 200 || body["tinybars"] != tc.want {
			t.Fatal("wrong ledger or rounded balance", w.Code, body)
		}
	}
	only := NewNetworkHandlers(map[string]*Service{"testnet": testSvc})
	r = chi.NewRouter()
	r.Get("/v1/hedera/{network}/account/{accountId}/balance", only.GetBalance)
	w := httptest.NewRecorder()
	r.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/v1/hedera/mainnet/account/0.0.123/balance", nil))
	if w.Code != 404 {
		t.Fatal("mainnet fell back to Testnet")
	}
}
