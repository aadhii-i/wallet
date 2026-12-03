package btc

import (
	"net/http"
	"strings"
	"testing"
)

func TestTransactionDoesNotInventConfirmations(t *testing.T) {
	for _, kind := range []string{"tip-unavailable", "future-height", "missing-height", "wrong-transaction"} {
		t.Run(kind, func(t *testing.T) {
			f := newFakeEsplora(t)
			tx := EsploraTx{TxID: testTxID, Status: EsploraTxStatus{Confirmed: true, BlockHeight: 100}}
			if kind != "tip-unavailable" {
				f.onText("/blocks/tip/height", "101")
			}
			if kind == "future-height" {
				tx.Status.BlockHeight = 102
			}
			if kind == "missing-height" {
				tx.Status.BlockHeight = 0
			}
			if kind == "wrong-transaction" {
				tx.TxID = "11" + testTxID[2:]
			}
			f.onJSON("/tx/"+testTxID, tx)
			response := do(t, newBTCRouter(NewHandlers(f.service(NetworkMainnet, 1, 500))), http.MethodGet, "/v1/btc/mainnet/tx/"+testTxID, "")
			if response.Code == 200 {
				t.Fatal("unverified transaction confirmations were reported")
			}
		})
	}
}

func TestTransactionIdentityAcceptsUppercaseHex(t *testing.T) {
	f := newFakeEsplora(t)
	f.onJSON("/tx/"+strings.ToUpper(testTxID), EsploraTx{TxID: testTxID})
	response := do(t, newBTCRouter(NewHandlers(f.service(NetworkMainnet, 1, 500))), http.MethodGet, "/v1/btc/mainnet/tx/"+strings.ToUpper(testTxID), "")
	if response.Code != 200 {
		t.Fatal("equivalent hexadecimal transaction identity was rejected")
	}
}
