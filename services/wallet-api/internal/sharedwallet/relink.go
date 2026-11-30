package sharedwallet

// Seat re-link (ADR 0025): after a user recovers their account on a new
// device, every live membership moves to that device. The request must carry
// a signature by the user's recovery-phrase key, so a stolen device session
// alone cannot move seats. Previous device keys go to the member's key history
// (artefacts signed with them stay verifiable). Short-lived work that the new
// device cannot finish (an open key generation it was part of, or a signing
// session where it was a signer) is ended so the others can start again.

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/qdwallet/wallet-api/internal/auth"
	"github.com/qdwallet/wallet-api/internal/security"
	"github.com/qdwallet/wallet-api/internal/store"
)

var (
	// ErrNoRecoveryKey: the account has no recovery-phrase key to authorise a re-link.
	ErrNoRecoveryKey = errors.New("sharedwallet: the account has no recovery phrase key")
	// ErrRelinkSignature: the re-link was not signed by the account's recovery-phrase key.
	ErrRelinkSignature = errors.New("sharedwallet: re-link signature is invalid")
	// ErrRelinkClock: issuedAt is outside the allowed clock skew.
	ErrRelinkClock = errors.New("sharedwallet: re-link timestamp outside the allowed clock skew")
)

// RelinkClockSkew bounds the client timestamp in a re-link request.
const RelinkClockSkew = 5 * time.Minute

// KeygenFailParticipantRelinked ends a key generation whose participant moved device.
const KeygenFailParticipantRelinked = "participant_relinked"

// RelinkMessage is the exact string the recovery-phrase key signs to move the
// user's seats to the device identified by deviceID and its SPKI.
func RelinkMessage(origin string, userID, deviceID uuid.UUID, deviceSPKI []byte, issuedAtUnix int64) string {
	sum := sha256.Sum256(deviceSPKI)
	return fmt.Sprintf("QDWallet-SeatRelink|v1|%s|%s|%s|%s|%d", origin, userID, deviceID, hex.EncodeToString(sum[:]), issuedAtUnix)
}

// RelinkResult lists the memberships that moved.
type RelinkResult struct {
	Members []*store.SharedMember
}

// RelinkSeats moves the caller's live memberships to the caller's device.
func (s *Service) RelinkSeats(ctx context.Context, p *auth.Principal, origin string, issuedAtUnix int64, sigB64, ipHash string) (*RelinkResult, error) {
	now := s.now()
	if d := now.Sub(time.Unix(issuedAtUnix, 0)); d > RelinkClockSkew || d < -RelinkClockSkew {
		return nil, ErrRelinkClock
	}
	device, err := s.store.Devices().Get(ctx, p.UserID, p.DeviceID)
	if err != nil || device.RevokedAt != nil {
		return nil, ErrForbidden
	}
	methods, err := s.store.Recovery().ListMethods(ctx, p.UserID)
	if err != nil {
		return nil, err
	}
	var seed *store.RecoveryMethod
	for _, m := range methods {
		if m.Kind == store.RecoverySeed && m.RevokedAt == nil {
			seed = m
		}
	}
	if seed == nil {
		return nil, ErrNoRecoveryKey
	}
	pub, err := auth.ParseSPKIPublicKeyB64URL(b64.EncodeToString(seed.PublicKey))
	if err != nil {
		return nil, ErrRelinkSignature
	}
	msg := RelinkMessage(origin, p.UserID, device.ID, device.PublicKey, issuedAtUnix)
	if err := auth.VerifyP1363SignatureB64URL(pub, []byte(msg), sigB64); err != nil {
		return nil, ErrRelinkSignature
	}
	changed, err := s.store.SharedWallets().RelinkMemberDevice(ctx, device, now)
	if err != nil {
		return nil, err
	}
	for _, m := range changed {
		if err := s.endWorkOf(ctx, m); err != nil {
			return nil, err
		}
		s.record(ctx, p.UserID, "shared_wallet.member.relinked", "shared_wallet", m.WalletID.String(), map[string]any{
			"participant": m.ID.String(), "device": device.ID.String(),
		})
	}
	if len(changed) > 0 {
		_ = security.RecordEvent(ctx, s.store.SecurityEvents(), p.UserID, &device.ID, security.EventSharedSeatRelinked, store.SeverityWarning, ipHash,
			map[string]any{"wallets": len(changed)})
	}
	return &RelinkResult{Members: changed}, nil
}

// endWorkOf ends short-lived work the re-linked member's new device cannot
// finish: an open key generation it takes part in, and signing sessions in
// which it is a signer.
func (s *Service) endWorkOf(ctx context.Context, m *store.SharedMember) error {
	sw := s.store.SharedWallets()
	kg, parts, err := sw.LatestKeyGeneration(ctx, m.WalletID)
	if err != nil && !errors.Is(err, store.ErrNotFound) {
		return err
	}
	if kg != nil && (kg.Status == store.KeygenCollectingKeys || kg.Status == store.KeygenDealing || kg.Status == store.KeygenAwaitingProvisioning) {
		for _, part := range parts {
			if part.MemberID == m.ID {
				if _, err := sw.FailKeyGeneration(ctx, kg.ID, KeygenFailParticipantRelinked, s.now()); err != nil && !errors.Is(err, store.ErrKeygenClosed) {
					return err
				}
				break
			}
		}
	}
	proposals, err := sw.ListProposals(ctx, m.WalletID)
	if err != nil {
		return err
	}
	for _, prop := range proposals {
		if prop.Status != store.ProposalApproved {
			continue
		}
		ss, _, err := sw.LatestSigningSession(ctx, prop.ID, s.now())
		if errors.Is(err, store.ErrNotFound) {
			continue
		}
		if err != nil {
			return err
		}
		if ss.Status == store.SigningComplete || ss.Status == store.SigningFailed {
			continue
		}
		if _, ok := s.signerSlot(ss, m); !ok {
			continue
		}
		id := m.ID
		if _, err := sw.FailSigningSession(ctx, ss.ID, store.SigningFailParticipantAbort, &id, s.now()); err != nil && !errors.Is(err, store.ErrSigningClosed) {
			return err
		}
	}
	return nil
}

// relinkedAt returns, per member, when its seat last moved to a new device.
func (s *Service) relinkedAt(ctx context.Context, members []*store.SharedMember) map[uuid.UUID]time.Time {
	out := map[uuid.UUID]time.Time{}
	for _, m := range members {
		keys, err := s.store.SharedWallets().ListMemberDeviceKeys(ctx, m.ID)
		if err != nil || len(keys) == 0 {
			continue
		}
		out[m.ID] = keys[len(keys)-1].UnboundAt
	}
	return out
}
