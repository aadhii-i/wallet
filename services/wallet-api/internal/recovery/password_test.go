package recovery

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/bytemare/opaque"
	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	"github.com/qdwallet/wallet-api/internal/auth"
	"github.com/qdwallet/wallet-api/internal/store"
	"github.com/qdwallet/wallet-api/internal/store/memory"
)

const pwOrigin = "https://qd.example"

type pwEnv struct {
	t      *testing.T
	st     store.Store
	pw     *Password
	router chi.Router
	clock  time.Time
}

func newPwEnv(t *testing.T) *pwEnv {
	t.Helper()
	st := memory.New()
	pw, err := NewPassword(st, GenerateServerSetup(), []string{pwOrigin}, nil)
	if err != nil {
		t.Fatal(err)
	}
	e := &pwEnv{t: t, st: st, pw: pw, clock: time.Now().UTC()}
	pw.now = func() time.Time { return e.clock }
	r := chi.NewRouter()
	pw.PublicRoutes(r)
	pw.AccountRoutes(r)
	e.router = r
	return e
}

// user creates an account, optionally with a phrase key enrolled.
func (e *pwEnv) user(withPhrase bool) *auth.Principal {
	e.t.Helper()
	ctx := context.Background()
	u := &store.User{ID: uuid.New(), Status: store.UserActive, CreatedAt: e.clock}
	d := &store.Device{ID: uuid.New(), UserID: u.ID, PublicKey: []byte(uuid.NewString()), Platform: store.PlatformWeb, LastSeenAt: e.clock, CreatedAt: e.clock}
	if err := e.st.Users().Create(ctx, u); err != nil {
		e.t.Fatal(err)
	}
	if err := e.st.Devices().Create(ctx, d); err != nil {
		e.t.Fatal(err)
	}
	if withPhrase {
		if err := e.st.Recovery().CreateMethod(ctx, &store.RecoveryMethod{ID: uuid.New(), UserID: u.ID, Kind: store.RecoverySeed, PublicKey: []byte(uuid.NewString()), CreatedAt: e.clock}); err != nil {
			e.t.Fatal(err)
		}
	}
	return &auth.Principal{UserID: u.ID, DeviceID: d.ID, SessionID: uuid.New()}
}

func (e *pwEnv) do(as *auth.Principal, method, path string, body any) (int, map[string]any) {
	e.t.Helper()
	var buf bytes.Buffer
	_ = json.NewEncoder(&buf).Encode(body)
	req := httptest.NewRequest(method, path, &buf)
	req.Header.Set("Origin", pwOrigin)
	req.Header.Set("X-QD-Client", "web")
	if as != nil {
		req = req.WithContext(auth.WithPrincipal(req.Context(), as))
	}
	rec := httptest.NewRecorder()
	e.router.ServeHTTP(rec, req)
	var out map[string]any
	_ = json.Unmarshal(rec.Body.Bytes(), &out)
	return rec.Code, out
}

// register enrols username + password for p the way the browser does.
func (e *pwEnv) register(p *auth.Principal, username, password string) (int, map[string]any) {
	return e.registerBundle(p, username, password, 1, 48)
}

func TestInvalidBundlePreservesLogin(t *testing.T) {
	e := newPwEnv(t)
	p := e.user(true)
	if status, _ := e.register(p, "rotation_test", "original fixture 42!"); status != http.StatusOK {
		t.Fatal(status)
	}
	for _, bad := range [][2]int{{2, 48}, {1, 31}, {1, 33}, {1, 52}} {
		if status, _ := e.registerBundle(p, "rotation_test", "changed fixture 43!", bad[0], bad[1]); status != http.StatusBadRequest {
			t.Fatal(status)
		}
	}
	if status, _ := e.login("rotation_test", "original fixture 42!"); status != http.StatusOK {
		t.Fatal(status)
	}
}

func (e *pwEnv) registerBundle(p *auth.Principal, username, password string, version, size int) (int, map[string]any) {
	e.t.Helper()
	client, _ := opaqueConfig().Client()
	req, err := client.RegistrationInit([]byte(password))
	if err != nil {
		e.t.Fatal(err)
	}
	code, body := e.do(p, http.MethodPost, "/v1/recovery/password/register/start", map[string]any{"username": username, "registrationRequest": b64.EncodeToString(req.Serialize())})
	if code != http.StatusOK {
		return code, body
	}
	des, _ := opaqueConfig().Deserializer()
	raw, _ := b64.DecodeString(body["registrationResponse"].(string))
	resp, err := des.RegistrationResponse(raw)
	if err != nil {
		e.t.Fatal(err)
	}
	// The client binds the normalised (lower-case) username, as the server does.
	record, _, err := client.RegistrationFinalize(resp, []byte(clientName(username)), []byte("qd.example"))
	if err != nil {
		e.t.Fatal(err)
	}
	return e.do(p, http.MethodPost, "/v1/recovery/password/register/finish", map[string]any{
		"username": username, "registrationRecord": b64.EncodeToString(record.Serialize()),
		"bundle": map[string]any{"version": version, "nonce": b64.EncodeToString(make([]byte, 12)), "ciphertext": b64.EncodeToString(bytes.Repeat([]byte{7}, size))},
	})
}

// login runs the OPAQUE login and returns the HTTP status of the finish step and its body.
func (e *pwEnv) login(username, password string) (int, map[string]any) {
	e.t.Helper()
	client, _ := opaqueConfig().Client()
	ke1, err := client.GenerateKE1([]byte(password))
	if err != nil {
		e.t.Fatal(err)
	}
	code, body := e.do(nil, http.MethodPost, "/v1/recovery/password/login/start", map[string]any{"username": username, "startLoginRequest": b64.EncodeToString(ke1.Serialize())})
	if code != http.StatusOK {
		return code, body
	}
	des, _ := opaqueConfig().Deserializer()
	raw, _ := b64.DecodeString(body["loginResponse"].(string))
	ke2, err := des.KE2(raw)
	if err != nil {
		e.t.Fatal(err)
	}
	ke3, _, _, err := client.GenerateKE3(ke2, []byte(clientName(username)), []byte("qd.example"))
	finish := ""
	if err == nil {
		finish = b64.EncodeToString(ke3.Serialize())
	} else {
		finish = b64.EncodeToString(bytes.Repeat([]byte{1}, 64)) // the client could not authenticate the server: any KE3 fails
	}
	return e.do(nil, http.MethodPost, "/v1/recovery/password/login/finish", map[string]any{"loginId": body["loginId"], "finishLoginRequest": finish})
}

func TestPasswordRecoveryGrantsTheBundleOnce(t *testing.T) {
	e := newPwEnv(t)
	p := e.user(true)
	if code, body := e.register(p, "Alice_Wallet", "correct horse battery 9!"); code != http.StatusOK || body["username"] != "alice_wallet" {
		t.Fatalf("register: %d %v", code, body)
	}
	code, body := e.login("ALICE_wallet", "correct horse battery 9!")
	if code != http.StatusOK || body["grant"] == nil {
		t.Fatalf("login: %d %v", code, body)
	}
	grant := body["grant"]
	code, bundle := e.do(nil, http.MethodPost, "/v1/recovery/password/bundle", map[string]any{"grant": grant})
	if code != http.StatusOK || bundle["version"] != float64(1) {
		t.Fatalf("bundle: %d %v", code, bundle)
	}
	if code, _ := e.do(nil, http.MethodPost, "/v1/recovery/password/bundle", map[string]any{"grant": grant}); code != http.StatusUnauthorized {
		t.Fatalf("grant reused: %d", code)
	}
	e.clock = e.clock.Add(grantTTL + time.Second)
	if code, body := e.login("alice_wallet", "correct horse battery 9!"); code != http.StatusOK {
		t.Fatalf("second login: %d %v", code, body)
	} else {
		e.clock = e.clock.Add(grantTTL + time.Second)
		if code, _ := e.do(nil, http.MethodPost, "/v1/recovery/password/bundle", map[string]any{"grant": body["grant"]}); code != http.StatusUnauthorized {
			t.Fatalf("expired grant accepted: %d", code)
		}
	}
}

func TestPasswordRecoveryWrongPasswordLocksOut(t *testing.T) {
	e := newPwEnv(t)
	p := e.user(true)
	if code, body := e.register(p, "bob", "correct horse battery 9!"); code != http.StatusOK {
		t.Fatalf("register: %d %v", code, body)
	}
	for i := 1; i < FreeFailures; i++ {
		if code, _ := e.login("bob", "wrong password!!"); code != http.StatusUnauthorized {
			t.Fatalf("wrong password %d: %d", i, code)
		}
	}
	if code, _ := e.login("bob", "wrong password!!"); code != http.StatusUnauthorized {
		t.Fatal("fifth wrong password not refused")
	}
	// Locked: even the right password is refused until the lock expires.
	if code, _ := e.login("bob", "correct horse battery 9!"); code != http.StatusTooManyRequests {
		t.Fatalf("locked username accepted a login: %d", code)
	}
	e.clock = e.clock.Add(firstLockout + time.Second)
	if code, _ := e.login("bob", "correct horse battery 9!"); code != http.StatusOK {
		t.Fatalf("after the lock: %d", code)
	}
	if _, err := e.st.Recovery().GetAttempt(context.Background(), "bob"); err == nil {
		t.Fatal("success did not reset the failure count")
	}
}

// A client that abandons logins after KE2 (testing guesses locally) is still counted.
func TestPasswordRecoveryCountsAbandonedLogins(t *testing.T) {
	e := newPwEnv(t)
	p := e.user(true)
	if code, body := e.register(p, "erin", "correct horse battery 9!"); code != http.StatusOK {
		t.Fatalf("register: %d %v", code, body)
	}
	for i := 0; i < FreeFailures; i++ {
		client, _ := opaqueConfig().Client()
		ke1, _ := client.GenerateKE1([]byte("a guess"))
		if code, _ := e.do(nil, http.MethodPost, "/v1/recovery/password/login/start", map[string]any{"username": "erin", "startLoginRequest": b64.EncodeToString(ke1.Serialize())}); code != http.StatusOK {
			t.Fatalf("start %d: %d", i, code)
		}
	}
	if code, _ := e.login("erin", "correct horse battery 9!"); code != http.StatusTooManyRequests {
		t.Fatalf("abandoned logins were not counted: %d", code)
	}
}

func TestPasswordRecoveryUnknownUsernameLooksLikeAWrongPassword(t *testing.T) {
	e := newPwEnv(t)
	code, body := e.login("nobody_here", "whatever password 1!")
	if code != http.StatusUnauthorized || body["code"] != "INVALID_CREDENTIALS" {
		t.Fatalf("unknown username: %d %v", code, body)
	}
}

func TestPasswordEnrolmentRules(t *testing.T) {
	e := newPwEnv(t)
	noPhrase := e.user(false)
	if code, body := e.register(noPhrase, "carol", "correct horse battery 9!"); code != http.StatusConflict || body["code"] != "NO_RECOVERY_KEY" {
		t.Fatalf("enrolment without a phrase key: %d %v", code, body)
	}
	a, b := e.user(true), e.user(true)
	if code, _ := e.register(a, "dave", "correct horse battery 9!"); code != http.StatusOK {
		t.Fatal(code)
	}
	if code, body := e.register(b, "Dave", "another password 22!"); code != http.StatusConflict || body["code"] != "USERNAME_TAKEN" {
		t.Fatalf("username taken: %d %v", code, body)
	}
	for _, bad := range []string{"ab", "admin", "has space", "Ünicode", "x234567890123456789012345678901234"} {
		if code, _ := e.register(b, bad, "another password 22!"); code != http.StatusBadRequest {
			t.Fatalf("username %q accepted: %d", bad, code)
		}
	}
	// Changing the password: the same user re-registers the same username.
	if code, _ := e.register(a, "dave", "a new password 333!"); code != http.StatusOK {
		t.Fatal("re-registration failed")
	}
	if code, _ := e.login("dave", "correct horse battery 9!"); code != http.StatusUnauthorized {
		t.Fatal("old password still works")
	}
	if code, _ := e.login("dave", "a new password 333!"); code != http.StatusOK {
		t.Fatal("new password does not work")
	}
	// Disabling removes record and bundle.
	if code, _ := e.do(a, http.MethodDelete, "/v1/recovery/password", nil); code != http.StatusNoContent {
		t.Fatal(code)
	}
	if code, _ := e.login("dave", "a new password 333!"); code != http.StatusUnauthorized {
		t.Fatal("disabled password recovery still logs in")
	}
}

func TestLockoutGrows(t *testing.T) {
	if LockoutFor(FreeFailures-1) != 0 || LockoutFor(FreeFailures) != firstLockout || LockoutFor(FreeFailures+1) != 2*firstLockout || LockoutFor(100) != maxLockout {
		t.Fatal("unexpected lockout schedule")
	}
	_ = opaque.DefaultConfiguration
}

func clientName(raw string) string {
	if u, ok := NormalizeUsername(raw); ok {
		return u
	}
	return raw
}
