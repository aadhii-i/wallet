package auth

// Account recovery with the recovery phrase (ADR 0025, path A).
//
// The client derives a P-256 "recovery key" from its BIP-39 seed. It enrols
// the public key once, signed by that key; later, a new device proves
// possession of the same key to be added to the SAME user, instead of
// registering a new one. The server only ever sees public keys.

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/qdwallet/wallet-api/internal/audit"
	"github.com/qdwallet/wallet-api/internal/security"
	"github.com/qdwallet/wallet-api/internal/store"
)

var (
	// ErrRecoveryKeyInUse: the phrase key is enrolled by another user, so this
	// phrase already has an account (recover it instead).
	ErrRecoveryKeyInUse = errors.New("auth: recovery key belongs to another account")
	// ErrSeedAlreadyEnrolled: the user already has a different phrase key.
	ErrSeedAlreadyEnrolled = errors.New("auth: a different recovery phrase is already enrolled")
	// ErrNoAccountForPhrase: no live account has this phrase key.
	ErrNoAccountForPhrase = errors.New("auth: no account for this recovery phrase")
	// ErrAccountInactive: the account exists but is locked or deleted.
	ErrAccountInactive = errors.New("auth: account is not active")
	// ErrEnrolClock: the enrolment signature's timestamp is outside the allowed skew.
	ErrEnrolClock = errors.New("auth: enrolment timestamp outside the allowed clock skew")
)

// EnrolClockSkew bounds the client timestamp in a phrase-key enrolment.
const EnrolClockSkew = 5 * time.Minute

func spkiHash(der []byte) string {
	sum := sha256.Sum256(der)
	return hex.EncodeToString(sum[:])
}

// RecoverMessage is the exact string both the new device key and the recovery
// key sign to redeem a recover challenge. It binds the origin, the challenge
// and both public keys, so a signature cannot be replayed on another site,
// for another challenge or for another device.
func RecoverMessage(origin, challengeID, nonce, issuedAt string, deviceDER, recoveryDER []byte) string {
	return fmt.Sprintf("QDWallet-Recover|v1|%s|%s|%s|%s|%s|%s", origin, challengeID, nonce, issuedAt, spkiHash(deviceDER), spkiHash(recoveryDER))
}

// EnrolMessage is the exact string the recovery key signs to enrol itself for
// the signed-in user and device.
func EnrolMessage(origin string, userID, deviceID uuid.UUID, recoveryDER []byte, issuedAtUnix int64) string {
	return fmt.Sprintf("QDWallet-RecoveryEnroll|v1|%s|%s|%s|%s|%d", origin, userID, deviceID, spkiHash(recoveryDER), issuedAtUnix)
}

// CreateRecover issues a single-use recover challenge bound to the new device
// key, the recovery key and the origin.
func (s *ChallengeService) CreateRecover(ctx context.Context, deviceDER, recoveryDER []byte, origin, clientType string) (*store.Challenge, error) {
	nonce, err := randomNonce()
	if err != nil {
		return nil, err
	}
	id, err := uuid.NewV7()
	if err != nil {
		id = uuid.New()
	}
	now := time.Now().UTC()
	c := &store.Challenge{
		ID: id, PublicKey: deviceDER, RecoveryPublicKey: recoveryDER, Purpose: store.ChallengePurposeRecover,
		Nonce: nonce, Message: RecoverMessage(origin, id.String(), nonce, now.Format(time.RFC3339), deviceDER, recoveryDER),
		Origin: origin, ClientType: clientType, ExpiresAt: now.Add(ChallengeTTL), CreatedAt: now,
	}
	if err := s.challenges.Create(ctx, c); err != nil {
		return nil, err
	}
	return c, nil
}

// EnrolSeed registers the caller's phrase key. Enrolling the key the user
// already has is a no-op (created=false).
func (s *Service) EnrolSeed(ctx context.Context, p *Principal, recoveryDER []byte, ipHash string) (created bool, err error) {
	if existing, err := s.store.Recovery().GetLiveSeed(ctx, recoveryDER); err == nil {
		if existing.UserID == p.UserID {
			return false, nil
		}
		return false, ErrRecoveryKeyInUse
	} else if !errors.Is(err, store.ErrNotFound) {
		return false, err
	}
	now := time.Now().UTC()
	id, err := uuid.NewV7()
	if err != nil {
		id = uuid.New()
	}
	m := &store.RecoveryMethod{ID: id, UserID: p.UserID, Kind: store.RecoverySeed, PublicKey: recoveryDER, VerifiedAt: &now, CreatedAt: now}
	if err := s.store.Recovery().CreateMethod(ctx, m); err != nil {
		if errors.Is(err, store.ErrConflict) {
			// Either another user won a race for this key, or this user
			// already has a different phrase key.
			if again, gerr := s.store.Recovery().GetLiveSeed(ctx, recoveryDER); gerr == nil && again.UserID != p.UserID {
				return false, ErrRecoveryKeyInUse
			}
			return false, ErrSeedAlreadyEnrolled
		}
		return false, err
	}
	_ = security.RecordEvent(ctx, s.store.SecurityEvents(), p.UserID, &p.DeviceID, security.EventRecoveryMethodAdded, store.SeverityInfo, ipHash, map[string]any{"kind": "seed"})
	_ = audit.Record(ctx, s.store.AuditLogs(), "user", p.UserID.String(), "recovery_method_added", "recovery_method", id.String(), map[string]any{"kind": "seed"})
	return true, nil
}

// RecoverResult is a new session on the recovered account.
type RecoverResult struct {
	Session        *SessionResult
	RevokedDevices []uuid.UUID
}

// Recover adds deviceDER to the account that owns recoveryDER and opens a
// session. Both keys' signatures over the consumed challenge must already
// have been verified by the caller.
func (s *Service) Recover(ctx context.Context, deviceDER, recoveryDER []byte, platform store.Platform, label string, revokeOthers bool, ipHash string) (*RecoverResult, error) {
	method, err := s.store.Recovery().GetLiveSeed(ctx, recoveryDER)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			return nil, ErrNoAccountForPhrase
		}
		return nil, err
	}
	user, err := s.store.Users().Get(ctx, method.UserID)
	if err != nil {
		return nil, err
	}
	if user.Status != store.UserActive {
		return nil, ErrAccountInactive
	}
	now := time.Now().UTC()
	deviceID, err := uuid.NewV7()
	if err != nil {
		deviceID = uuid.New()
	}
	device := &store.Device{ID: deviceID, UserID: user.ID, PublicKey: deviceDER, Platform: platform, Label: label, LastSeenAt: now, CreatedAt: now}
	revoked, err := s.store.Recovery().RecoverDevice(ctx, device, revokeOthers, now)
	if err != nil {
		if errors.Is(err, store.ErrConflict) {
			return nil, ErrDeviceExists
		}
		return nil, err
	}
	_ = s.store.Recovery().TouchMethod(ctx, method.ID, now)
	session, err := s.createSession(ctx, user.ID, deviceID, ipHash)
	if err != nil {
		return nil, err
	}
	meta := map[string]any{"method": "seed", "platform": string(platform), "revokedDevices": len(revoked)}
	_ = security.RecordEvent(ctx, s.store.SecurityEvents(), user.ID, &deviceID, security.EventAccountRecovered, store.SeverityWarning, ipHash, meta)
	for _, id := range revoked {
		rid := id
		_ = security.RecordEvent(ctx, s.store.SecurityEvents(), user.ID, &rid, security.EventDeviceRevoked, store.SeverityWarning, ipHash, map[string]any{"reason": "account_recovered"})
	}
	_ = audit.Record(ctx, s.store.AuditLogs(), "user", user.ID.String(), "account_recovered", "device", deviceID.String(), meta)
	return &RecoverResult{Session: session, RevokedDevices: revoked}, nil
}
