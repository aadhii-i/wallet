package btc

import (
	"net/http"
	"testing"
)

func TestSeparateUpstreamsDoNotCrossNetworks(t *testing.T) {
	main, testnet := newFakeEsplora(t), newFakeEsplora(t)
	main.onText("/blocks/tip/height", "900000")
	testnet.onText("/blocks/tip/height", "1000")
	main.onJSON("/fee-estimates", map[string]float64{"1": 30, "6": 20, "1008": 10})
	testnet.onJSON("/fee-estimates", map[string]float64{"1": 3, "6": 2, "1008": 1})
	router := newBTCRouter(NewNetworkHandlers(map[Network]*Service{NetworkMainnet: main.service(NetworkMainnet, 1, 500), NetworkTestnet4: testnet.service(NetworkTestnet4, 1, 500)}))
	for _, tc := range []struct {
		network string
		market  float64
	}{{"mainnet", 20}, {"testnet4", 2}} {
		r := do(t, router, http.MethodGet, "/v1/btc/"+tc.network+"/fees", "")
		if r.Code != 200 {
			t.Fatalf("network %s returned %d", tc.network, r.Code)
		}
		if decodeJSON(t, r)["fees"].(map[string]any)["market"] != tc.market {
			t.Fatal("fee response crossed networks")
		}
	}
	if main.called("/fee-estimates") != 1 || testnet.called("/fee-estimates") != 1 {
		t.Fatal("unexpected cross-network traffic")
	}
}

func TestWrongGenesisBlocksAllBitcoinOperations(t *testing.T) {
	for _, endpoint := range []struct{ method, path, body string }{
		{http.MethodGet, "fees", ""}, {http.MethodGet, "identity", ""},
		{http.MethodGet, "address/" + testMainnetAddr + "/utxos", ""},
		{http.MethodGet, "address/" + testMainnetAddr + "/used", ""},
		{http.MethodGet, "address/" + testMainnetAddr + "/history", ""},
		{http.MethodGet, "tx/" + testTxID, ""}, {http.MethodGet, "tx/" + testTxID + "/raw", ""},
		{http.MethodPost, "broadcast", `{"raw":"0100"}`},
	} {
		t.Run(endpoint.path, func(t *testing.T) {
			f := newFakeEsplora(t)
			svc := f.service(NetworkMainnet, 1, 500)
			f.onText("/block-height/0", Genesis(NetworkTestnet4))
			r := do(t, newBTCRouter(NewHandlers(svc)), endpoint.method, "/v1/btc/mainnet/"+endpoint.path, endpoint.body)
			if r.Code != 503 || decodeJSON(t, r)["code"] != "BTC_NETWORK_MISMATCH" {
				t.Fatalf("wrong network accepted: %d", r.Code)
			}
			if f.called("/tx") != 0 {
				t.Fatal("broadcast reached the wrong network")
			}
		})
	}
}

func TestBroadcastRechecksIdentityAndRevokesCachedSuccess(t *testing.T) {
	f := newFakeEsplora(t)
	svc := f.service(NetworkMainnet, 1, 500)
	router := newBTCRouter(NewHandlers(svc))
	if r := do(t, router, http.MethodGet, "/v1/btc/mainnet/identity", ""); r.Code != 200 {
		t.Fatal("initial identity failed")
	}
	f.onText("/block-height/0", Genesis(NetworkTestnet4))
	if r := do(t, router, http.MethodPost, "/v1/btc/mainnet/broadcast", `{"raw":"0100"}`); r.Code != 503 {
		t.Fatal("broadcast used stale identity")
	}
	if r := do(t, router, http.MethodGet, "/v1/btc/mainnet/fees", ""); r.Code != 503 {
		t.Fatal("failed identity retained a cached success")
	}
	if f.called("/tx") != 0 || f.called("/fee-estimates") != 0 {
		t.Fatal("unverified upstream used")
	}
}

func TestUnconfiguredAndMisboundNetworksHaveNoFallback(t *testing.T) {
	f := newFakeEsplora(t)
	for _, services := range []map[Network]*Service{
		{NetworkTestnet4: f.service(NetworkTestnet4, 1, 500)},
		{NetworkTestnet4: f.service(NetworkMainnet, 1, 500)},
	} {
		r := do(t, newBTCRouter(NewNetworkHandlers(services)), http.MethodGet, "/v1/btc/mainnet/identity", "")
		if r.Code != 404 {
			t.Fatalf("missing network unexpectedly served: %d", r.Code)
		}
	}
}
