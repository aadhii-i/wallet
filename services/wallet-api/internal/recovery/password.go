package recovery

// Username + password recovery with OPAQUE (RFC 9807), ADR 0025 path B.
//
// The server never sees the password. Registration stores the OPAQUE record
// and a bundle the client encrypted under a key derived from the OPAQUE
// export key (the recovery-phrase entropy). Logging in only yields a one-use
// grant to read that bundle: account access still has to be proven with the
// phrase-derived recovery key afterwards (path A).
//
// Unknown usernames get a fake record, so responses do not reveal whether a
// username exists. Failures are counted per username in the database (not in
// memory, which a restart would reset) and lock the username out with an
// increasing delay.

import (
	"context"
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"time"

	"github.com/bytemare/opaque"
	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	"golang.org/x/crypto/hkdf"

	"github.com/qdwallet/wallet-api/internal/audit"
	"github.com/qdwallet/wallet-api/internal/auth"
	"github.com/qdwallet/wallet-api/internal/platform/httpx"
	"github.com/qdwallet/wallet-api/internal/security"
	"github.com/qdwallet/wallet-api/internal/store"
)

const (
	loginStateTTL = 60 * time.Second
	grantTTL      = 5 * time.Minute
	// FreeFailures before a username is locked out.
	FreeFailures = 5
	firstLockout = 15 * time.Minute
	maxLockout   = 24 * time.Hour
	maxBundle    = 4096
)

var (
	usernamePattern   = regexp.MustCompile(`^[a-z0-9][a-z0-9_.-]{2,31}$`)
	reservedUsernames = map[string]bool{"admin": true, "root": true, "support": true, "qdwallet": true, "qd-wallet": true, "system": true, "security": true}
	b64               = base64.RawURLEncoding
)

// NormalizeUsername lower-cases and validates a recovery username.
func NormalizeUsername(raw string) (string, bool) {
	u := strings.ToLower(strings.TrimSpace(raw))
	if !usernamePattern.MatchString(u) || reservedUsernames[u] {
		return "", false
	}
	return u, true
}

// LockoutFor is how long a username stays locked after `failures` failures.
func LockoutFor(failures int) time.Duration {
	if failures < FreeFailures {
		return 0
	}
	d := firstLockout
	for i := FreeFailures; i < failures && d < maxLockout; i++ {
		d *= 2
	}
	if d > maxLockout {
		d = maxLockout
	}
	return d
}

// opaqueConfig is ristretto255-SHA512 with 3DH and an empty context, the
// configuration proven interoperable with the browser client (ADR 0025 step 0).
func opaqueConfig() *opaque.Configuration { return opaque.DefaultConfiguration() }

// GenerateServerSetup returns new OPAQUE server key material for OPAQUE_SERVER_SETUP.
func GenerateServerSetup() string {
	conf := opaqueConfig()
	sk, pk := conf.KeyGen()
	// The identity is replaced per request (the web origin's host); a placeholder
	// is stored because the library cannot decode an empty identity.
	skm := &opaque.ServerKeyMaterial{PrivateKey: sk, PublicKeyBytes: pk.Encode(), OPRFGlobalSeed: conf.GenerateOPRFSeed(), Identity: []byte("qdwallet")}
	return b64.EncodeToString(skm.Encode())
}

// Password serves password recovery.
type Password struct {
	st       store.Store
	setup    []byte // encoded ServerKeyMaterial
	stateKey []byte // AES-256 key for login states
	origins  []string
	ipHash   func(*http.Request) string
	now      func() time.Time
}

// NewPassword parses the server setup. ipHash may be nil.
func NewPassword(st store.Store, serverSetup string, origins []string, ipHash func(*http.Request) string) (*Password, error) {
	raw, err := b64.DecodeString(strings.TrimSpace(serverSetup))
	if err != nil {
		return nil, errors.New("recovery: OPAQUE_SERVER_SETUP is not base64url")
	}
	if _, err := opaqueConfig().DecodeServerKeyMaterial(raw); err != nil {
		return nil, fmt.Errorf("recovery: OPAQUE_SERVER_SETUP: %w", err)
	}
	key := make([]byte, 32)
	if _, err := io.ReadFull(hkdf.New(sha256.New, raw, []byte("QDWallet"), []byte("QDWallet-OPAQUE-login-state|v1")), key); err != nil {
		return nil, err
	}
	if ipHash == nil {
		ipHash = func(*http.Request) string { return "" }
	}
	return &Password{st: st, setup: raw, stateKey: key, origins: origins, ipHash: ipHash, now: func() time.Time { return time.Now().UTC() }}, nil
}

// PublicRoutes mounts the unauthenticated login endpoints (rate-limit them).
func (p *Password) PublicRoutes(r chi.Router) {
	r.Post("/v1/recovery/password/login/start", p.loginStart)
	r.Post("/v1/recovery/password/login/finish", p.loginFinish)
	r.Post("/v1/recovery/password/bundle", p.bundle)
}

// AccountRoutes mounts the authenticated enrolment endpoints.
func (p *Password) AccountRoutes(r chi.Router) {
	r.Post("/v1/recovery/password/register/start", p.registerStart)
	r.Post("/v1/recovery/password/register/finish", p.registerFinish)
	r.Delete("/v1/recovery/password", p.disable)
}

// serverIdentity is the web origin's host (or the mobile origin token), the
// identity the client binds into the OPAQUE handshake.
func (p *Password) serverIdentity(r *http.Request) (string, bool) {
	if r.Header.Get("X-QD-Client") == "mobile" {
		return auth.MobileOrigin, true
	}
	origin := r.Header.Get("Origin")
	if origin == "" || !httpx.IsAllowedOrigin(p.origins, origin) {
		return "", false
	}
	u, err := url.Parse(origin)
	if err != nil || u.Host == "" {
		return "", false
	}
	return u.Host, true
}

// server returns an OPAQUE server bound to this request's identity.
func (p *Password) server(identity string) (*opaque.Server, *opaque.Deserializer, error) {
	conf := opaqueConfig()
	skm, err := conf.DecodeServerKeyMaterial(p.setup)
	if err != nil {
		return nil, nil, err
	}
	skm.Identity = []byte(identity)
	srv, err := conf.Server()
	if err != nil {
		return nil, nil, err
	}
	if err := srv.SetKeyMaterial(skm); err != nil {
		return nil, nil, err
	}
	des, err := conf.Deserializer()
	if err != nil {
		return nil, nil, err
	}
	return srv, des, nil
}

func unb64(s string) ([]byte, error) { return b64.DecodeString(s) }

type registerStartRequest struct {
	Username            string `json:"username"`
	RegistrationRequest string `json:"registrationRequest"`
}

func (p *Password) registerStart(w http.ResponseWriter, r *http.Request) {
	pr := auth.FromContext(r.Context())
	var req registerStartRequest
	if err := decodeLimited(r, 4096, &req); err != nil {
		httpx.BadRequest(w, r, "INVALID_BODY", "invalid body")
		return
	}
	username, ok := NormalizeUsername(req.Username)
	if !ok {
		httpx.BadRequest(w, r, "INVALID_USERNAME", "Use 3–32 lower-case letters, digits, '.', '_' or '-'")
		return
	}
	if !p.hasPhraseKey(r.Context(), pr.UserID) {
		httpx.Conflict(w, r, "NO_RECOVERY_KEY", "Enrol your recovery phrase first")
		return
	}
	if rec, err := p.st.Recovery().GetOpaqueRecordByUsername(r.Context(), username); err == nil && rec.UserID != pr.UserID {
		httpx.Conflict(w, r, "USERNAME_TAKEN", "This username is taken")
		return
	}
	identity, ok := p.serverIdentity(r)
	if !ok {
		httpx.BadRequest(w, r, "INVALID_ORIGIN", "Origin is missing or not allowed")
		return
	}
	srv, des, err := p.server(identity)
	if err != nil {
		httpx.InternalError(w, r, "INTERNAL", "")
		return
	}
	raw, err := unb64(req.RegistrationRequest)
	if err != nil {
		httpx.BadRequest(w, r, "INVALID_BODY", "registrationRequest")
		return
	}
	msg, err := des.RegistrationRequest(raw)
	if err != nil {
		httpx.BadRequest(w, r, "INVALID_BODY", "registrationRequest")
		return
	}
	resp, err := srv.RegistrationResponse(msg, pr.UserID[:], nil)
	if err != nil {
		httpx.BadRequest(w, r, "INVALID_BODY", "registrationRequest")
		return
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]any{"registrationResponse": b64.EncodeToString(resp.Serialize()), "serverIdentity": identity})
}

type bundleJSON struct {
	Version    int    `json:"version"`
	Nonce      string `json:"nonce"`
	Ciphertext string `json:"ciphertext"`
}

type registerFinishRequest struct {
	Username           string     `json:"username"`
	RegistrationRecord string     `json:"registrationRecord"`
	Bundle             bundleJSON `json:"bundle"`
}

func (p *Password) registerFinish(w http.ResponseWriter, r *http.Request) {
	pr := auth.FromContext(r.Context())
	var req registerFinishRequest
	if err := decodeLimited(r, 16384, &req); err != nil {
		httpx.BadRequest(w, r, "INVALID_BODY", "invalid body")
		return
	}
	username, ok := NormalizeUsername(req.Username)
	if !ok {
		httpx.BadRequest(w, r, "INVALID_USERNAME", "invalid username")
		return
	}
	if !p.hasPhraseKey(r.Context(), pr.UserID) {
		httpx.Conflict(w, r, "NO_RECOVERY_KEY", "Enrol your recovery phrase first")
		return
	}
	rawRecord, err := unb64(req.RegistrationRecord)
	if err != nil {
		httpx.BadRequest(w, r, "INVALID_BODY", "registrationRecord")
		return
	}
	des, err := opaqueConfig().Deserializer()
	if err != nil {
		httpx.InternalError(w, r, "INTERNAL", "")
		return
	}
	if _, err := des.RegistrationRecord(rawRecord); err != nil {
		httpx.BadRequest(w, r, "INVALID_BODY", "registrationRecord")
		return
	}
	nonce, err1 := unb64(req.Bundle.Nonce)
	ct, err2 := unb64(req.Bundle.Ciphertext)
	if err1 != nil || err2 != nil || len(nonce) != 12 || len(ct) < 17 || len(ct) > maxBundle || req.Bundle.Version < 1 {
		httpx.BadRequest(w, r, "INVALID_BODY", "bundle")
		return
	}
	now := p.now()
	ctx := r.Context()
	if err := p.st.Recovery().PutOpaqueRecord(ctx, &store.OpaqueRecord{UserID: pr.UserID, Username: username, Record: rawRecord, CreatedAt: now, UpdatedAt: now}); err != nil {
		if errors.Is(err, store.ErrConflict) {
			httpx.Conflict(w, r, "USERNAME_TAKEN", "This username is taken")
			return
		}
		httpx.InternalError(w, r, "INTERNAL", "")
		return
	}
	if err := p.st.Recovery().PutBundle(ctx, &store.RecoveryBundle{UserID: pr.UserID, Version: req.Bundle.Version, Nonce: nonce, Ciphertext: ct, UpdatedAt: now}); err != nil {
		httpx.InternalError(w, r, "INTERNAL", "")
		return
	}
	created := false
	if !p.hasMethod(ctx, pr.UserID, store.RecoveryPassword) {
		id := uuid.New()
		if err := p.st.Recovery().CreateMethod(ctx, &store.RecoveryMethod{ID: id, UserID: pr.UserID, Kind: store.RecoveryPassword, VerifiedAt: &now, CreatedAt: now}); err != nil && !errors.Is(err, store.ErrConflict) {
			httpx.InternalError(w, r, "INTERNAL", "")
			return
		}
		created = true
	}
	_ = p.st.Recovery().ResetAttempts(ctx, username)
	_ = security.RecordEvent(ctx, p.st.SecurityEvents(), pr.UserID, &pr.DeviceID, security.EventRecoveryMethodAdded, store.SeverityInfo, p.ipHash(r), map[string]any{"kind": "password", "changed": !created})
	_ = audit.Record(ctx, p.st.AuditLogs(), "user", pr.UserID.String(), "recovery_password_set", "user", pr.UserID.String(), nil)
	httpx.WriteJSON(w, http.StatusOK, map[string]any{"username": username, "enabled": true})
}

func (p *Password) disable(w http.ResponseWriter, r *http.Request) {
	pr := auth.FromContext(r.Context())
	ctx := r.Context()
	methods, err := p.st.Recovery().ListMethods(ctx, pr.UserID)
	if err != nil {
		httpx.InternalError(w, r, "INTERNAL", "")
		return
	}
	for _, m := range methods {
		if m.Kind == store.RecoveryPassword && m.RevokedAt == nil {
			_ = p.st.Recovery().RevokeMethod(ctx, pr.UserID, m.ID, p.now())
		}
	}
	_ = p.st.Recovery().DeleteOpaqueRecord(ctx, pr.UserID)
	_ = p.st.Recovery().DeleteBundle(ctx, pr.UserID)
	_ = security.RecordEvent(ctx, p.st.SecurityEvents(), pr.UserID, &pr.DeviceID, security.EventRecoveryMethodRemoved, store.SeverityWarning, p.ipHash(r), map[string]any{"kind": "password"})
	w.WriteHeader(http.StatusNoContent)
}

func (p *Password) hasMethod(ctx context.Context, user uuid.UUID, kind store.RecoveryKind) bool {
	methods, err := p.st.Recovery().ListMethods(ctx, user)
	if err != nil {
		return false
	}
	for _, m := range methods {
		if m.Kind == kind && m.RevokedAt == nil {
			return true
		}
	}
	return false
}

func (p *Password) hasPhraseKey(ctx context.Context, user uuid.UUID) bool {
	return p.hasMethod(ctx, user, store.RecoverySeed)
}

type loginStartRequest struct {
	Username          string `json:"username"`
	StartLoginRequest string `json:"startLoginRequest"`
}

func (p *Password) lockedUntil(ctx context.Context, username string) *time.Time {
	a, err := p.st.Recovery().GetAttempt(ctx, username)
	if err != nil || a.LockedUntil == nil || !a.LockedUntil.After(p.now()) {
		return nil
	}
	return a.LockedUntil
}

func writeLocked(w http.ResponseWriter, r *http.Request, until time.Time) {
	w.Header().Set("Retry-After", fmt.Sprint(int(time.Until(until).Seconds())+1))
	httpx.WriteJSON(w, http.StatusTooManyRequests, map[string]any{
		"title": "Too many attempts", "status": http.StatusTooManyRequests, "code": "LOCKED",
		"detail":      "Too many wrong passwords for this username. Try again later, or use your recovery phrase.",
		"lockedUntil": until.UTC().Format(time.RFC3339),
	})
}

func (p *Password) loginStart(w http.ResponseWriter, r *http.Request) {
	var req loginStartRequest
	if err := decodeLimited(r, 4096, &req); err != nil {
		httpx.BadRequest(w, r, "INVALID_BODY", "invalid body")
		return
	}
	username, ok := NormalizeUsername(req.Username)
	if !ok {
		// Not a username anyone can have: answer like a wrong password, later.
		username = strings.ToLower(strings.TrimSpace(req.Username))
		if len(username) == 0 || len(username) > 64 {
			httpx.BadRequest(w, r, "INVALID_USERNAME", "invalid username")
			return
		}
	}
	ctx := r.Context()
	if until := p.lockedUntil(ctx, username); until != nil {
		writeLocked(w, r, *until)
		return
	}
	// Count every attempt when it STARTS. A client learns from KE2 alone
	// whether its password was right, so failures counted only at KE3 could
	// be skipped by never sending KE3. A successful login resets the count.
	if n, err := p.st.Recovery().AddFailure(ctx, username, p.now()); err == nil {
		if d := LockoutFor(n); d > 0 {
			_ = p.st.Recovery().SetLock(ctx, username, p.now().Add(d))
		}
	}
	identity, okID := p.serverIdentity(r)
	if !okID {
		httpx.BadRequest(w, r, "INVALID_ORIGIN", "Origin is missing or not allowed")
		return
	}
	srv, des, err := p.server(identity)
	if err != nil {
		httpx.InternalError(w, r, "INTERNAL", "")
		return
	}
	raw, err := unb64(req.StartLoginRequest)
	if err != nil {
		httpx.BadRequest(w, r, "INVALID_BODY", "startLoginRequest")
		return
	}
	ke1, err := des.KE1(raw)
	if err != nil {
		httpx.BadRequest(w, r, "INVALID_BODY", "startLoginRequest")
		return
	}
	var record *opaque.ClientRecord
	var userID *uuid.UUID
	if rec, err := p.st.Recovery().GetOpaqueRecordByUsername(ctx, username); err == nil && ok {
		reg, err := des.RegistrationRecord(rec.Record)
		if err != nil {
			httpx.InternalError(w, r, "INTERNAL", "")
			return
		}
		id := rec.UserID
		userID = &id
		record = &opaque.ClientRecord{RegistrationRecord: reg, CredentialIdentifier: rec.UserID[:], ClientIdentity: []byte(username)}
	} else {
		fake, err := opaqueConfig().GetFakeRecord([]byte("fake|" + username))
		if err != nil {
			httpx.InternalError(w, r, "INTERNAL", "")
			return
		}
		fake.ClientIdentity = []byte(username)
		record = fake
	}
	ke2, out, err := srv.GenerateKE2(ke1, record)
	if err != nil {
		httpx.BadRequest(w, r, "INVALID_BODY", "startLoginRequest")
		return
	}
	loginID := uuid.New()
	sealed, err := p.seal(loginID, username, out.ClientMAC)
	if err != nil {
		httpx.InternalError(w, r, "INTERNAL", "")
		return
	}
	if err := p.st.Recovery().CreateLoginState(ctx, &store.OpaqueLoginState{ID: loginID, Username: username, UserID: userID, State: sealed, ExpiresAt: p.now().Add(loginStateTTL)}); err != nil {
		httpx.InternalError(w, r, "INTERNAL", "")
		return
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]any{"loginId": loginID.String(), "loginResponse": b64.EncodeToString(ke2.Serialize()), "serverIdentity": identity})
}

type loginFinishRequest struct {
	LoginID            string `json:"loginId"`
	FinishLoginRequest string `json:"finishLoginRequest"`
}

func (p *Password) loginFinish(w http.ResponseWriter, r *http.Request) {
	var req loginFinishRequest
	if err := decodeLimited(r, 4096, &req); err != nil {
		httpx.BadRequest(w, r, "INVALID_BODY", "invalid body")
		return
	}
	loginID, err := uuid.Parse(req.LoginID)
	if err != nil {
		httpx.BadRequest(w, r, "INVALID_BODY", "loginId")
		return
	}
	ctx := r.Context()
	state, err := p.st.Recovery().TakeLoginState(ctx, loginID, p.now())
	if err != nil {
		httpx.Unauthorized(w, r, "LOGIN_EXPIRED", "Start the login again")
		return
	}
	clientMAC, err := p.open(loginID, state.Username, state.State)
	ok := err == nil
	if ok {
		srv, des, serr := p.server("")
		raw, berr := unb64(req.FinishLoginRequest)
		if serr != nil || berr != nil {
			ok = false
		} else if ke3, kerr := des.KE3(raw); kerr != nil {
			ok = false
		} else {
			ok = srv.LoginFinish(ke3, clientMAC) == nil
		}
	}
	if !ok || state.UserID == nil {
		p.failure(r, state)
		httpx.Unauthorized(w, r, "INVALID_CREDENTIALS", "Wrong username or password")
		return
	}
	userID := *state.UserID
	_ = p.st.Recovery().ResetAttempts(ctx, state.Username)
	token := make([]byte, 32)
	if _, err := rand.Read(token); err != nil {
		httpx.InternalError(w, r, "INTERNAL", "")
		return
	}
	hash := sha256.Sum256(token)
	if err := p.st.Recovery().CreateGrant(ctx, &store.RecoveryGrant{ID: uuid.New(), UserID: userID, TokenHash: hash[:], ExpiresAt: p.now().Add(grantTTL)}); err != nil {
		httpx.InternalError(w, r, "INTERNAL", "")
		return
	}
	if methods, err := p.st.Recovery().ListMethods(ctx, userID); err == nil {
		for _, m := range methods {
			if m.Kind == store.RecoveryPassword && m.RevokedAt == nil {
				_ = p.st.Recovery().TouchMethod(ctx, m.ID, p.now())
			}
		}
	}
	_ = security.RecordEvent(ctx, p.st.SecurityEvents(), userID, nil, security.EventPasswordRecoverySuccess, store.SeverityWarning, p.ipHash(r), nil)
	httpx.WriteJSON(w, http.StatusOK, map[string]any{"grant": b64.EncodeToString(token)})
}

// failure reports a failed login (already counted when it started).
func (p *Password) failure(r *http.Request, state *store.OpaqueLoginState) {
	ctx := r.Context()
	a, err := p.st.Recovery().GetAttempt(ctx, state.Username)
	if err != nil {
		return
	}
	n := a.Failures
	if LockoutFor(n) > 0 {
		if state.UserID != nil {
			_ = security.RecordEvent(ctx, p.st.SecurityEvents(), *state.UserID, nil, security.EventPasswordRecoveryLocked, store.SeverityCritical, p.ipHash(r), map[string]any{"failures": n})
		}
		return
	}
	if state.UserID != nil {
		_ = security.RecordEvent(ctx, p.st.SecurityEvents(), *state.UserID, nil, security.EventPasswordRecoveryFailed, store.SeverityWarning, p.ipHash(r), map[string]any{"failures": n})
	}
}

type bundleRequest struct {
	Grant string `json:"grant"`
}

// bundle trades a one-use grant for the encrypted recovery bundle.
func (p *Password) bundle(w http.ResponseWriter, r *http.Request) {
	var req bundleRequest
	if err := decodeLimited(r, 1024, &req); err != nil {
		httpx.BadRequest(w, r, "INVALID_BODY", "invalid body")
		return
	}
	token, err := unb64(req.Grant)
	if err != nil || len(token) != 32 {
		httpx.Unauthorized(w, r, "INVALID_GRANT", "")
		return
	}
	hash := sha256.Sum256(token)
	g, err := p.st.Recovery().ClaimGrant(r.Context(), hash[:], p.now())
	if err != nil {
		httpx.Unauthorized(w, r, "INVALID_GRANT", "")
		return
	}
	b, err := p.st.Recovery().GetBundle(r.Context(), g.UserID)
	if err != nil {
		httpx.NotFound(w, r, "NO_BUNDLE", "")
		return
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]any{"version": b.Version, "nonce": b64.EncodeToString(b.Nonce), "ciphertext": b64.EncodeToString(b.Ciphertext)})
}

// seal encrypts the expected client MAC for the KE3 step.
func (p *Password) seal(id uuid.UUID, username string, plain []byte) ([]byte, error) {
	block, err := aes.NewCipher(p.stateKey)
	if err != nil {
		return nil, err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return nil, err
	}
	nonce := make([]byte, gcm.NonceSize())
	if _, err := rand.Read(nonce); err != nil {
		return nil, err
	}
	return append(nonce, gcm.Seal(nil, nonce, plain, stateAAD(id, username))...), nil
}

func (p *Password) open(id uuid.UUID, username string, sealed []byte) ([]byte, error) {
	block, err := aes.NewCipher(p.stateKey)
	if err != nil {
		return nil, err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return nil, err
	}
	if len(sealed) < gcm.NonceSize() {
		return nil, errors.New("recovery: short login state")
	}
	return gcm.Open(nil, sealed[:gcm.NonceSize()], sealed[gcm.NonceSize():], stateAAD(id, username))
}

func stateAAD(id uuid.UUID, username string) []byte {
	return []byte("QDWallet-OPAQUE-login-state|v1|" + id.String() + "|" + username)
}
