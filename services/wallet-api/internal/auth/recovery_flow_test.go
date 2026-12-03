package auth_test

import (
	"encoding/base64"
	"errors"
	"net/http"
	"net/http/cookiejar"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/qdwallet/wallet-api/internal/auth"
	"github.com/qdwallet/wallet-api/internal/store"
)

var webHeaders = map[string]string{"X-QD-Client": "web", "Origin": testOrigin}

func withCSRF(token string) map[string]string {
	return map[string]string{"X-QD-Client": "web", "Origin": testOrigin, "X-CSRF-Token": token}
}

type webAccount struct {
	client   *http.Client
	device   *testDevice
	userID   uuid.UUID
	deviceID uuid.UUID
	csrf     string
}

func registerWeb(t *testing.T, env *testEnv) *webAccount {
	t.Helper()
	jar, _ := cookiejar.New(nil)
	client := &http.Client{Jar: jar}
	device := newTestDevice(t)
	id, sig := challengeAndSign(t, client, env.server.URL, device)
	resp, body := doJSON(t, client, http.MethodPost, env.server.URL+"/v1/auth/register",
		map[string]any{"challengeId": id, "signature": sig, "platform": "web"}, webHeaders)
	if resp.StatusCode != http.StatusCreated {
		t.Fatalf("register: %d %v", resp.StatusCode, body)
	}
	return &webAccount{client: client, device: device, userID: mustParseUUID(t, body["userId"].(string)),
		deviceID: mustParseUUID(t, body["deviceId"].(string)), csrf: body["csrfToken"].(string)}
}

func der(t *testing.T, d *testDevice) []byte {
	t.Helper()
	b, err := base64.RawURLEncoding.DecodeString(d.pub)
	if err != nil {
		t.Fatal(err)
	}
	return b
}

func enrol(t *testing.T, env *testEnv, a *webAccount, recovery *testDevice, issuedAt int64) (*http.Response, map[string]any) {
	t.Helper()
	msg := auth.EnrolMessage(testOrigin, a.userID, a.deviceID, der(t, recovery), issuedAt)
	return doJSON(t, a.client, http.MethodPost, env.server.URL+"/v1/recovery/seed",
		map[string]any{"recoveryPublicKey": recovery.pub, "issuedAt": issuedAt, "signature": recovery.sign(t, msg)}, withCSRF(a.csrf))
}

// recoverWith asks for a recover challenge for (device, recovery) and redeems
// it, signing with deviceSigner and recoverySigner.
func recoverWith(t *testing.T, env *testEnv, client *http.Client, device, recovery, deviceSigner, recoverySigner *testDevice, revoke bool) (*http.Response, map[string]any) {
	t.Helper()
	resp, body := doJSON(t, client, http.MethodPost, env.server.URL+"/v1/auth/recover/challenge",
		map[string]any{"devicePublicKey": device.pub, "recoveryPublicKey": recovery.pub}, webHeaders)
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("recover challenge: %d %v", resp.StatusCode, body)
	}
	msg := body["message"].(string)
	return doJSON(t, client, http.MethodPost, env.server.URL+"/v1/auth/recover", map[string]any{
		"challengeId": body["challengeId"], "deviceSignature": deviceSigner.sign(t, msg), "recoverySignature": recoverySigner.sign(t, msg),
		"platform": "web", "label": "New browser", "revokeOtherDevices": revoke,
	}, webHeaders)
}

func TestPhraseRecoveryJoinsTheSameAccount(t *testing.T) {
	env := newTestEnv(t)
	a := registerWeb(t, env)
	recovery := newTestDevice(t)
	now := time.Now().Unix()

	if resp, body := enrol(t, env, a, recovery, now); resp.StatusCode != http.StatusCreated {
		t.Fatalf("enrol: %d %v", resp.StatusCode, body)
	}
	if resp, body := enrol(t, env, a, recovery, now); resp.StatusCode != http.StatusOK {
		t.Fatalf("re-enrol must be idempotent: %d %v", resp.StatusCode, body)
	}
	resp, status := doJSON(t, a.client, http.MethodGet, env.server.URL+"/v1/recovery", nil, nil)
	if resp.StatusCode != http.StatusOK || status["seed"].(map[string]any)["enrolled"] != true {
		t.Fatalf("status: %d %v", resp.StatusCode, status)
	}

	// A new browser recovers with the phrase key and signs out the old one.
	jar, _ := cookiejar.New(nil)
	b := &http.Client{Jar: jar}
	newDevice := newTestDevice(t)
	resp, body := recoverWith(t, env, b, newDevice, recovery, newDevice, recovery, true)
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("recover: %d %v", resp.StatusCode, body)
	}
	if body["userId"] != a.userID.String() {
		t.Fatalf("recovered into user %v, want the same user %s", body["userId"], a.userID)
	}
	if body["csrfToken"] == "" {
		t.Fatal("no csrf token")
	}
	revoked, _ := body["revokedDevices"].([]any)
	if len(revoked) != 1 || revoked[0] != a.deviceID.String() {
		t.Fatalf("revokedDevices %v", revoked)
	}
	if resp, _ := doJSON(t, a.client, http.MethodGet, env.server.URL+"/v1/me", nil, nil); resp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("old device still signed in: %d", resp.StatusCode)
	}
	resp, me := doJSON(t, b, http.MethodGet, env.server.URL+"/v1/me", nil, nil)
	if resp.StatusCode != http.StatusOK || me["userId"] != a.userID.String() {
		t.Fatalf("new device me: %d %v", resp.StatusCode, me)
	}
	resp, _ = doJSON(t, b, http.MethodGet, env.server.URL+"/v1/recovery", nil, nil)
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("status from recovered device: %d", resp.StatusCode)
	}
	if m, err := env.st.Recovery().GetLiveSeed(newCtx(), der(t, recovery)); err != nil || m.LastUsedAt == nil {
		t.Fatalf("last used not recorded: %v", err)
	}

	// Without revoking, a second recovery keeps the other device signed in.
	jar2, _ := cookiejar.New(nil)
	c := &http.Client{Jar: jar2}
	third := newTestDevice(t)
	if resp, body := recoverWith(t, env, c, third, recovery, third, recovery, false); resp.StatusCode != http.StatusOK || len(body["revokedDevices"].([]any)) != 0 {
		t.Fatalf("recover without revoke: %d %v", resp.StatusCode, body)
	}
	if resp, _ := doJSON(t, b, http.MethodGet, env.server.URL+"/v1/me", nil, nil); resp.StatusCode != http.StatusOK {
		t.Fatal("revokeOtherDevices=false signed out another device")
	}
}

func TestPhraseRecoveryUnknownPhraseCreatesNothing(t *testing.T) {
	env := newTestEnv(t)
	jar, _ := cookiejar.New(nil)
	client := &http.Client{Jar: jar}
	device, recovery := newTestDevice(t), newTestDevice(t)
	resp, body := recoverWith(t, env, client, device, recovery, device, recovery, true)
	if resp.StatusCode != http.StatusNotFound || body["code"] != "NO_ACCOUNT_FOR_PHRASE" {
		t.Fatalf("unknown phrase: %d %v", resp.StatusCode, body)
	}
	if _, err := env.st.Devices().GetByPublicKey(newCtx(), der(t, device)); !errors.Is(err, store.ErrNotFound) {
		t.Fatalf("a device was created for an unknown phrase: %v", err)
	}
}

func TestPhraseRecoveryNeedsBothSignatures(t *testing.T) {
	env := newTestEnv(t)
	a := registerWeb(t, env)
	recovery, impostor := newTestDevice(t), newTestDevice(t)
	if resp, body := enrol(t, env, a, recovery, time.Now().Unix()); resp.StatusCode != http.StatusCreated {
		t.Fatalf("enrol: %d %v", resp.StatusCode, body)
	}
	jar, _ := cookiejar.New(nil)
	client := &http.Client{Jar: jar}
	device := newTestDevice(t)
	if resp, _ := recoverWith(t, env, client, device, recovery, device, impostor, true); resp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("wrong recovery signature accepted: %d", resp.StatusCode)
	}
	if resp, _ := recoverWith(t, env, client, device, recovery, impostor, recovery, true); resp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("wrong device signature accepted: %d", resp.StatusCode)
	}
	if resp, _ := doJSON(t, a.client, http.MethodGet, env.server.URL+"/v1/me", nil, nil); resp.StatusCode != http.StatusOK {
		t.Fatal("a failed recovery signed out the real device")
	}
}

func TestChallengesCannotCrossPurposes(t *testing.T) {
	env := newTestEnv(t)
	jar, _ := cookiejar.New(nil)
	client := &http.Client{Jar: jar}
	device, recovery := newTestDevice(t), newTestDevice(t)

	// A recover challenge cannot be redeemed at register or login.
	resp, body := doJSON(t, client, http.MethodPost, env.server.URL+"/v1/auth/recover/challenge",
		map[string]any{"devicePublicKey": device.pub, "recoveryPublicKey": recovery.pub}, webHeaders)
	if resp.StatusCode != http.StatusOK {
		t.Fatal(resp.StatusCode)
	}
	sig := device.sign(t, body["message"].(string))
	for _, path := range []string{"/v1/auth/register", "/v1/auth/login"} {
		r, b := doJSON(t, client, http.MethodPost, env.server.URL+path,
			map[string]any{"challengeId": body["challengeId"], "signature": sig, "platform": "web"}, webHeaders)
		if r.StatusCode != http.StatusUnauthorized {
			t.Fatalf("%s accepted a recover challenge: %d %v", path, r.StatusCode, b)
		}
	}
	// An auth challenge cannot be redeemed at recover.
	id, authSig := challengeAndSign(t, client, env.server.URL, device)
	r, b := doJSON(t, client, http.MethodPost, env.server.URL+"/v1/auth/recover", map[string]any{
		"challengeId": id, "deviceSignature": authSig, "recoverySignature": authSig, "platform": "web",
	}, webHeaders)
	if r.StatusCode != http.StatusUnauthorized {
		t.Fatalf("recover accepted an auth challenge: %d %v", r.StatusCode, b)
	}
}

func TestEnrolmentRules(t *testing.T) {
	env := newTestEnv(t)
	a, other := registerWeb(t, env), registerWeb(t, env)
	recovery := newTestDevice(t)
	now := time.Now().Unix()

	if resp, _ := enrol(t, env, a, recovery, now-int64(auth.EnrolClockSkew/time.Second)-60); resp.StatusCode != http.StatusBadRequest {
		t.Fatalf("stale enrolment accepted: %d", resp.StatusCode)
	}
	msg := auth.EnrolMessage(testOrigin, a.userID, a.deviceID, der(t, recovery), now)
	resp, _ := doJSON(t, a.client, http.MethodPost, env.server.URL+"/v1/recovery/seed",
		map[string]any{"recoveryPublicKey": recovery.pub, "issuedAt": now, "signature": newTestDevice(t).sign(t, msg)}, withCSRF(a.csrf))
	if resp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("enrolment signed by another key accepted: %d", resp.StatusCode)
	}
	resp, _ = doJSON(t, a.client, http.MethodPost, env.server.URL+"/v1/recovery/seed",
		map[string]any{"recoveryPublicKey": recovery.pub, "issuedAt": now, "signature": recovery.sign(t, msg)}, webHeaders)
	if resp.StatusCode != http.StatusForbidden && resp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("enrolment without CSRF token accepted: %d", resp.StatusCode)
	}
	if resp, body := enrol(t, env, a, recovery, now); resp.StatusCode != http.StatusCreated {
		t.Fatalf("enrol: %d %v", resp.StatusCode, body)
	}
	resp, body := enrol(t, env, other, recovery, now)
	if resp.StatusCode != http.StatusConflict || body["code"] != "RECOVERY_KEY_IN_USE" {
		t.Fatalf("second account for the same phrase: %d %v", resp.StatusCode, body)
	}
	resp, body = enrol(t, env, a, newTestDevice(t), now)
	if resp.StatusCode != http.StatusConflict || body["code"] != "SEED_ALREADY_ENROLLED" {
		t.Fatalf("second phrase for one account: %d %v", resp.StatusCode, body)
	}
}
