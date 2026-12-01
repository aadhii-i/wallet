package recovery

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	"github.com/qdwallet/wallet-api/internal/auth"
	"github.com/qdwallet/wallet-api/internal/store"
	"github.com/qdwallet/wallet-api/internal/store/memory"
)

type escrowEnv struct {
	st       store.Store
	router   chi.Router
	walletID uuid.UUID
	keygenID uuid.UUID
	owner    *auth.Principal
	outsider *auth.Principal
}

func newEscrowEnv(t *testing.T) *escrowEnv {
	t.Helper()
	ctx := context.Background()
	st := memory.New()
	now := time.Now().UTC()
	mk := func() *auth.Principal {
		u := &store.User{ID: uuid.New(), Status: store.UserActive, CreatedAt: now}
		d := &store.Device{ID: uuid.New(), UserID: u.ID, PublicKey: []byte(uuid.NewString()), Platform: store.PlatformWeb, LastSeenAt: now, CreatedAt: now}
		if err := st.Users().Create(ctx, u); err != nil {
			t.Fatal(err)
		}
		if err := st.Devices().Create(ctx, d); err != nil {
			t.Fatal(err)
		}
		return &auth.Principal{UserID: u.ID, DeviceID: d.ID, SessionID: uuid.New()}
	}
	e := &escrowEnv{st: st, owner: mk(), outsider: mk()}
	w := &store.SharedWallet{ID: uuid.New(), Name: "w", CreatedBy: e.owner.UserID, PolicyVersion: 1, PolicyNumerator: 1, PolicyDenominator: 2,
		PolicyRounding: "ceil", MembershipVersion: 1, KeyStatus: store.KeyNone, CreatedAt: now}
	m := &store.SharedMember{ID: uuid.New(), WalletID: w.ID, UserID: e.owner.UserID, DeviceID: e.owner.DeviceID, DevicePublicKey: []byte("k"),
		Role: store.RoleOwner, Status: store.MemberActive, JoinedAt: now}
	if err := st.SharedWallets().CreateWallet(ctx, w, m); err != nil {
		t.Fatal(err)
	}
	kg := &store.KeyGeneration{ID: uuid.New(), WalletID: w.ID, MembershipVersion: 1, Threshold: 1, Parties: 1, DealerMemberID: m.ID,
		Status: store.KeygenCollectingKeys, CreatedAt: now, ExpiresAt: now.Add(time.Hour)}
	if err := st.SharedWallets().CreateKeyGeneration(ctx, kg, []*store.KeygenParticipant{{KeygenID: kg.ID, MemberID: m.ID, PartyIndex: 1}}); err != nil {
		t.Fatal(err)
	}
	e.walletID, e.keygenID = w.ID, kg.ID
	r := chi.NewRouter()
	NewHandlers(st).EscrowRoutes(r)
	e.router = r
	return e
}

func (e *escrowEnv) do(t *testing.T, as *auth.Principal, method, path string, body any) (int, map[string]any) {
	t.Helper()
	var buf bytes.Buffer
	if body != nil {
		_ = json.NewEncoder(&buf).Encode(body)
	}
	req := httptest.NewRequest(method, path, &buf).WithContext(auth.WithPrincipal(context.Background(), as))
	rec := httptest.NewRecorder()
	e.router.ServeHTTP(rec, req)
	var out map[string]any
	_ = json.Unmarshal(rec.Body.Bytes(), &out)
	return rec.Code, out
}

func TestShareEscrowOnlyForYourOwnSlot(t *testing.T) {
	e := newEscrowEnv(t)
	path := "/v1/recovery/share-escrows/" + e.keygenID.String()
	ok := map[string]any{"walletId": e.walletID.String(), "partyIndex": 1, "envelope": `{"format":"qd-wallet-share-escrow"}`}

	if code, _ := e.do(t, e.owner, http.MethodPut, path, ok); code != http.StatusNoContent {
		t.Fatalf("owner put: %d", code)
	}
	if code, _ := e.do(t, e.owner, http.MethodPut, path, map[string]any{"walletId": e.walletID.String(), "partyIndex": 2, "envelope": "x"}); code != http.StatusForbidden {
		t.Fatalf("someone else's party slot: %d", code)
	}
	if code, _ := e.do(t, e.outsider, http.MethodPut, path, ok); code != http.StatusNotFound {
		t.Fatalf("non-member put: %d", code)
	}
	if code, _ := e.do(t, e.owner, http.MethodPut, "/v1/recovery/share-escrows/"+uuid.NewString(), ok); code != http.StatusNotFound {
		t.Fatalf("unknown key generation: %d", code)
	}
	big := map[string]any{"walletId": e.walletID.String(), "partyIndex": 1, "envelope": strings.Repeat("a", MaxShareEscrowBytes+1)}
	if code, _ := e.do(t, e.owner, http.MethodPut, path, big); code != http.StatusBadRequest {
		t.Fatalf("oversized escrow: %d", code)
	}

	code, body := e.do(t, e.owner, http.MethodGet, "/v1/recovery/share-escrows", nil)
	list, _ := body["escrows"].([]any)
	if code != http.StatusOK || len(list) != 1 || list[0].(map[string]any)["envelope"] != ok["envelope"] {
		t.Fatalf("owner list: %d %v", code, body)
	}
	code, body = e.do(t, e.outsider, http.MethodGet, "/v1/recovery/share-escrows", nil)
	if list, _ := body["escrows"].([]any); code != http.StatusOK || len(list) != 0 {
		t.Fatalf("another user's escrows are visible: %v", body)
	}
}

func TestPolicyEscrowRules(t *testing.T) {
	e := newEscrowEnv(t)
	wid := e.walletID.String()
	if code, _ := e.do(t, e.owner, http.MethodPut, "/v1/recovery/policy-escrows/bitcoin/p-1", map[string]any{"walletId": wid, "envelope": "c"}); code != http.StatusNoContent {
		t.Fatalf("put: %d", code)
	}
	if code, _ := e.do(t, e.owner, http.MethodPut, "/v1/recovery/policy-escrows/hedera/p-2", map[string]any{"envelope": "c"}); code != http.StatusNoContent {
		t.Fatalf("put without wallet: %d", code)
	}
	if code, _ := e.do(t, e.owner, http.MethodPut, "/v1/recovery/policy-escrows/evm/p-1", map[string]any{"envelope": "c"}); code != http.StatusNotFound {
		t.Fatalf("unknown chain: %d", code)
	}
	if code, _ := e.do(t, e.owner, http.MethodPut, "/v1/recovery/policy-escrows/bitcoin/bad%20id", map[string]any{"envelope": "c"}); code != http.StatusNotFound {
		t.Fatalf("bad policy id: %d", code)
	}
	if code, _ := e.do(t, e.outsider, http.MethodPut, "/v1/recovery/policy-escrows/bitcoin/p-9", map[string]any{"walletId": wid, "envelope": "c"}); code != http.StatusNotFound {
		t.Fatalf("policy escrow for someone else's wallet: %d", code)
	}
	code, body := e.do(t, e.owner, http.MethodGet, "/v1/recovery/policy-escrows", nil)
	if list, _ := body["escrows"].([]any); code != http.StatusOK || len(list) != 2 {
		t.Fatalf("list: %d %v", code, body)
	}
}
