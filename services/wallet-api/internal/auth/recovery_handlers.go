package auth

import (
	"encoding/json"
	"errors"
	"net/http"
	"time"

	"github.com/google/uuid"
	"github.com/qdwallet/wallet-api/internal/platform/httpx"
	"github.com/qdwallet/wallet-api/internal/store"
)

// parseP256SPKI decodes a base64url SPKI P-256 public key to canonical DER.
func parseP256SPKI(b64 string) ([]byte, error) {
	pub, err := ParseSPKIPublicKeyB64URL(b64)
	if err != nil {
		return nil, err
	}
	return SPKIDER(pub)
}

func validPlatform(p string) bool {
	switch store.Platform(p) {
	case store.PlatformWeb, store.PlatformIOS, store.PlatformAndroid:
		return true
	}
	return false
}

type recoverChallengeRequest struct {
	DevicePublicKey   string `json:"devicePublicKey"`
	RecoveryPublicKey string `json:"recoveryPublicKey"`
}

// RecoverChallenge issues a challenge to add a new device to the account that
// owns a recovery-phrase key. POST /v1/auth/recover/challenge.
func (h *Handlers) RecoverChallenge(w http.ResponseWriter, r *http.Request) {
	var req recoverChallengeRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil || req.DevicePublicKey == "" || req.RecoveryPublicKey == "" {
		httpx.BadRequest(w, r, "INVALID_BODY", "devicePublicKey and recoveryPublicKey are required")
		return
	}
	deviceDER, err := parseP256SPKI(req.DevicePublicKey)
	if err != nil {
		httpx.BadRequest(w, r, "INVALID_PUBLIC_KEY", "devicePublicKey: "+err.Error())
		return
	}
	recoveryDER, err := parseP256SPKI(req.RecoveryPublicKey)
	if err != nil {
		httpx.BadRequest(w, r, "INVALID_PUBLIC_KEY", "recoveryPublicKey: "+err.Error())
		return
	}
	if string(deviceDER) == string(recoveryDER) {
		httpx.BadRequest(w, r, "INVALID_PUBLIC_KEY", "the device key must differ from the recovery key")
		return
	}
	origin, clientType, ok := h.resolveOrigin(r)
	if !ok {
		httpx.BadRequest(w, r, "INVALID_ORIGIN", "Origin is missing, not allowed, or X-QD-Client is invalid")
		return
	}
	c, err := h.svc.Challenges().CreateRecover(r.Context(), deviceDER, recoveryDER, origin, clientType)
	if err != nil {
		httpx.InternalError(w, r, "INTERNAL", "")
		return
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]any{
		"challengeId": c.ID.String(),
		"nonce":       c.Nonce,
		"message":     c.Message,
		"expiresAt":   c.ExpiresAt.UTC().Format(time.RFC3339),
	})
}

type recoverRequest struct {
	ChallengeID        string `json:"challengeId"`
	DeviceSignature    string `json:"deviceSignature"`
	RecoverySignature  string `json:"recoverySignature"`
	Platform           string `json:"platform"`
	Label              string `json:"label"`
	RevokeOtherDevices bool   `json:"revokeOtherDevices"`
}

// Recover redeems a recover challenge signed by both the new device key and
// the recovery key: the device joins the existing account. POST /v1/auth/recover.
func (h *Handlers) Recover(w http.ResponseWriter, r *http.Request) {
	var req recoverRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil || req.ChallengeID == "" || req.DeviceSignature == "" || req.RecoverySignature == "" || req.Platform == "" {
		httpx.BadRequest(w, r, "INVALID_BODY", "challengeId, deviceSignature, recoverySignature and platform are required")
		return
	}
	if !validPlatform(req.Platform) {
		httpx.BadRequest(w, r, "INVALID_BODY", "invalid platform")
		return
	}
	challengeID, err := uuid.Parse(req.ChallengeID)
	if err != nil {
		httpx.BadRequest(w, r, "INVALID_BODY", "invalid challengeId")
		return
	}
	origin, clientType, ok := h.resolveOrigin(r)
	if !ok {
		httpx.BadRequest(w, r, "INVALID_ORIGIN", "Origin is missing, not allowed, or X-QD-Client is invalid")
		return
	}
	challenge, err := h.svc.store.Challenges().Get(r.Context(), challengeID)
	if err != nil {
		httpx.Unauthorized(w, r, "INVALID_CHALLENGE", "Unknown challenge")
		return
	}
	if challenge.Origin != origin || challenge.ClientType != clientType {
		httpx.Unauthorized(w, r, "INVALID_CHALLENGE", "Challenge origin/client type mismatch")
		return
	}
	if challenge.Purpose != store.ChallengePurposeRecover || len(challenge.RecoveryPublicKey) == 0 {
		httpx.Unauthorized(w, r, "INVALID_CHALLENGE", "Challenge was issued for another purpose")
		return
	}
	devicePub, err := ParseSPKIPublicKeyB64URL(encodeB64(challenge.PublicKey))
	if err != nil {
		httpx.Unauthorized(w, r, "INVALID_CHALLENGE", "corrupt challenge")
		return
	}
	recoveryPub, err := ParseSPKIPublicKeyB64URL(encodeB64(challenge.RecoveryPublicKey))
	if err != nil {
		httpx.Unauthorized(w, r, "INVALID_CHALLENGE", "corrupt challenge")
		return
	}
	if VerifyP1363SignatureB64URL(devicePub, []byte(challenge.Message), req.DeviceSignature) != nil ||
		VerifyP1363SignatureB64URL(recoveryPub, []byte(challenge.Message), req.RecoverySignature) != nil {
		httpx.Unauthorized(w, r, "INVALID_SIGNATURE", "Signature verification failed")
		return
	}
	consumed, err := h.svc.Challenges().Consume(r.Context(), challengeID, challenge.PublicKey)
	if err != nil {
		mapChallengeError(w, r, err)
		return
	}
	res, err := h.svc.Recover(r.Context(), consumed.PublicKey, consumed.RecoveryPublicKey, store.Platform(req.Platform), req.Label, req.RevokeOtherDevices, h.ipHash(r))
	switch {
	case errors.Is(err, ErrNoAccountForPhrase):
		httpx.NotFound(w, r, "NO_ACCOUNT_FOR_PHRASE", "No account uses this recovery phrase")
		return
	case errors.Is(err, ErrDeviceExists):
		httpx.Conflict(w, r, "DEVICE_EXISTS", "This device key is already registered")
		return
	case errors.Is(err, ErrAccountInactive):
		httpx.Unauthorized(w, r, "ACCOUNT_INACTIVE", "This account is locked or deleted")
		return
	case err != nil:
		httpx.InternalError(w, r, "INTERNAL", "")
		return
	}
	revoked := make([]string, 0, len(res.RevokedDevices))
	for _, id := range res.RevokedDevices {
		revoked = append(revoked, id.String())
	}
	h.writeSession(w, r, http.StatusOK, res.Session, map[string]any{"revokedDevices": revoked})
}

type enrolSeedRequest struct {
	RecoveryPublicKey string `json:"recoveryPublicKey"`
	IssuedAt          int64  `json:"issuedAt"`
	Signature         string `json:"signature"`
}

// EnrolSeed registers the signed-in user's recovery-phrase key.
// POST /v1/recovery/seed (authenticated).
func (h *Handlers) EnrolSeed(w http.ResponseWriter, r *http.Request) {
	p := FromContext(r.Context())
	var req enrolSeedRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil || req.RecoveryPublicKey == "" || req.Signature == "" || req.IssuedAt == 0 {
		httpx.BadRequest(w, r, "INVALID_BODY", "recoveryPublicKey, issuedAt and signature are required")
		return
	}
	issued := time.Unix(req.IssuedAt, 0)
	if d := time.Since(issued); d > EnrolClockSkew || d < -EnrolClockSkew {
		httpx.BadRequest(w, r, "CLOCK_SKEW", ErrEnrolClock.Error())
		return
	}
	recoveryPub, err := ParseSPKIPublicKeyB64URL(req.RecoveryPublicKey)
	if err != nil {
		httpx.BadRequest(w, r, "INVALID_PUBLIC_KEY", err.Error())
		return
	}
	recoveryDER, err := SPKIDER(recoveryPub)
	if err != nil {
		httpx.BadRequest(w, r, "INVALID_PUBLIC_KEY", err.Error())
		return
	}
	device, err := h.svc.store.Devices().GetByID(r.Context(), p.DeviceID)
	if err != nil {
		httpx.Unauthorized(w, r, "UNAUTHENTICATED", "")
		return
	}
	if string(device.PublicKey) == string(recoveryDER) {
		httpx.BadRequest(w, r, "INVALID_PUBLIC_KEY", "the recovery key must differ from the device key")
		return
	}
	origin, _, ok := h.resolveOrigin(r)
	if !ok {
		httpx.BadRequest(w, r, "INVALID_ORIGIN", "Origin is missing, not allowed, or X-QD-Client is invalid")
		return
	}
	msg := EnrolMessage(origin, p.UserID, p.DeviceID, recoveryDER, req.IssuedAt)
	if err := VerifyP1363SignatureB64URL(recoveryPub, []byte(msg), req.Signature); err != nil {
		httpx.Unauthorized(w, r, "INVALID_SIGNATURE", "Signature verification failed")
		return
	}
	created, err := h.svc.EnrolSeed(r.Context(), p, recoveryDER, h.ipHash(r))
	switch {
	case errors.Is(err, ErrRecoveryKeyInUse):
		httpx.Conflict(w, r, "RECOVERY_KEY_IN_USE", "This recovery phrase already has an account; recover it instead")
		return
	case errors.Is(err, ErrSeedAlreadyEnrolled):
		httpx.Conflict(w, r, "SEED_ALREADY_ENROLLED", "A different recovery phrase is already enrolled for this account")
		return
	case err != nil:
		httpx.InternalError(w, r, "INTERNAL", "")
		return
	}
	status := http.StatusOK
	if created {
		status = http.StatusCreated
	}
	httpx.WriteJSON(w, status, map[string]any{"kind": "seed", "enrolled": true})
}

// RecoveryStatus lists the signed-in user's recovery methods.
// GET /v1/recovery (authenticated).
func (h *Handlers) RecoveryStatus(w http.ResponseWriter, r *http.Request) {
	p := FromContext(r.Context())
	methods, err := h.svc.store.Recovery().ListMethods(r.Context(), p.UserID)
	if err != nil {
		httpx.InternalError(w, r, "INTERNAL", "")
		return
	}
	out := map[string]any{
		"seed":     map[string]any{"enrolled": false},
		"password": map[string]any{"enabled": false},
	}
	for _, m := range methods {
		if m.RevokedAt != nil {
			continue
		}
		entry := map[string]any{"enrolled": true, "enabled": true, "createdAt": m.CreatedAt.UTC().Format(time.RFC3339)}
		if m.LastUsedAt != nil {
			entry["lastUsedAt"] = m.LastUsedAt.UTC().Format(time.RFC3339)
		}
		switch m.Kind {
		case store.RecoverySeed:
			delete(entry, "enabled")
			out["seed"] = entry
		case store.RecoveryPassword:
			delete(entry, "enrolled")
			if rec, err := h.svc.store.Recovery().GetOpaqueRecordByUser(r.Context(), p.UserID); err == nil {
				entry["username"] = rec.Username
			}
			out["password"] = entry
		}
	}
	httpx.WriteJSON(w, http.StatusOK, out)
}
