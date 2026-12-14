package store

import (
	"context"
	"time"

	"github.com/google/uuid"
)

// Account and shared-wallet recovery (ADR 0025). Everything here is public
// key material, an OPAQUE registration record, or ciphertext the server cannot
// open. No field holds a phrase, entropy, share, password or private key.

type RecoveryKind string

const (
	// RecoverySeed is the P-256 key derived from the recovery phrase.
	RecoverySeed RecoveryKind = "seed"
	// RecoveryPassword is username + password (OPAQUE).
	RecoveryPassword RecoveryKind = "password"
)

type RecoveryMethod struct {
	ID         uuid.UUID
	UserID     uuid.UUID
	Kind       RecoveryKind
	PublicKey  []byte // SPKI DER, RecoverySeed only
	VerifiedAt *time.Time
	RevokedAt  *time.Time
	LastUsedAt *time.Time
	CreatedAt  time.Time
}

// ShareEscrow is a participant's own Raccoon share, encrypted on the client
// under a key derived from their recovery phrase.
type ShareEscrow struct {
	UserID     uuid.UUID
	WalletID   uuid.UUID
	KeygenID   uuid.UUID
	PartyIndex int
	Envelope   []byte // encrypted-envelope
	CreatedAt  time.Time
	UpdatedAt  time.Time
}

// PolicyEscrow is a pinned native Bitcoin or Hedera policy with its local
// state, encrypted the same way.
type PolicyEscrow struct {
	UserID    uuid.UUID
	Chain     string // "bitcoin" | "hedera"
	PolicyID  string
	WalletID  *uuid.UUID
	Envelope  []byte // encrypted-envelope
	UpdatedAt time.Time
}

// OpaqueRecord is a user's OPAQUE (RFC 9807) registration record.
type OpaqueRecord struct {
	UserID    uuid.UUID
	Username  string
	Record    []byte
	CreatedAt time.Time
	UpdatedAt time.Time
}

// OpaqueLoginState is the server's encrypted AKE state between KE2 and KE3.
type OpaqueLoginState struct {
	ID        uuid.UUID
	Username  string
	UserID    *uuid.UUID // nil for an unknown username (fake record)
	State     []byte     // encrypted-envelope
	ExpiresAt time.Time
}

// RecoveryAttempt counts failed password logins for a username.
type RecoveryAttempt struct {
	Username    string
	Failures    int
	LockedUntil *time.Time
	UpdatedAt   time.Time
}

// RecoveryGrant is a one-use permission to read the recovery bundle,
// identified by the SHA-256 of a random token.
type RecoveryGrant struct {
	ID        uuid.UUID
	UserID    uuid.UUID
	TokenHash []byte
	ExpiresAt time.Time
	UsedAt    *time.Time
}

// RecoveryBundle is the recovery-phrase entropy, encrypted on the client under
// a key derived from the OPAQUE export key.
type RecoveryBundle struct {
	UserID     uuid.UUID
	Version    int
	Nonce      []byte
	Ciphertext []byte // encrypted-envelope
	UpdatedAt  time.Time
}

// MemberDeviceKey is a device key a shared-wallet member was bound to before a
// seat re-link. The current binding is on SharedMember.
type MemberDeviceKey struct {
	MemberID  uuid.UUID
	DeviceID  uuid.UUID
	PublicKey []byte
	BoundAt   time.Time
	UnboundAt time.Time
}

type Recovery interface {
	// CreateMethod stores a live method. ErrConflict when the phrase key is
	// already live for any user, or the user already has a live method of
	// that kind.
	CreateMethod(ctx context.Context, m *RecoveryMethod) error
	// GetLiveSeed returns the live RecoverySeed method for a phrase key.
	GetLiveSeed(ctx context.Context, publicKey []byte) (*RecoveryMethod, error)
	ListMethods(ctx context.Context, userID uuid.UUID) ([]*RecoveryMethod, error)
	RevokeMethod(ctx context.Context, userID, methodID uuid.UUID, at time.Time) error
	TouchMethod(ctx context.Context, methodID uuid.UUID, at time.Time) error

	// RecoverDevice adds d to its (existing) user and, when revokeOthers is
	// set, revokes every other live device of that user and their sessions,
	// atomically. It returns the revoked device ids.
	RecoverDevice(ctx context.Context, d *Device, revokeOthers bool, at time.Time) ([]uuid.UUID, error)

	PutShareEscrow(ctx context.Context, e *ShareEscrow) error
	ListShareEscrows(ctx context.Context, userID uuid.UUID) ([]*ShareEscrow, error)
	PutPolicyEscrow(ctx context.Context, e *PolicyEscrow) error
	ListPolicyEscrows(ctx context.Context, userID uuid.UUID) ([]*PolicyEscrow, error)

	// SetPasswordRecovery commits the record, bundle, method and invalidations together.
	// A nil pair disables password recovery. The boolean reports a new method.
	SetPasswordRecovery(context.Context, uuid.UUID, *OpaqueRecord, *RecoveryBundle, time.Time) (bool, error)

	// PutOpaqueRecord creates or replaces the user's record. ErrConflict when
	// the username belongs to another user.
	PutOpaqueRecord(ctx context.Context, r *OpaqueRecord) error
	GetOpaqueRecordByUsername(ctx context.Context, username string) (*OpaqueRecord, error)
	GetOpaqueRecordByUser(ctx context.Context, userID uuid.UUID) (*OpaqueRecord, error)
	DeleteOpaqueRecord(ctx context.Context, userID uuid.UUID) error

	CreateLoginState(ctx context.Context, s *OpaqueLoginState) error
	// TakeLoginState deletes and returns an unexpired state (single use).
	TakeLoginState(ctx context.Context, id uuid.UUID, now time.Time) (*OpaqueLoginState, error)

	GetAttempt(ctx context.Context, username string) (*RecoveryAttempt, error)
	// AddFailure atomically increments the failure count and returns it.
	AddFailure(ctx context.Context, username string, now time.Time) (int, error)
	SetLock(ctx context.Context, username string, until time.Time) error
	ResetAttempts(ctx context.Context, username string) error

	CreateGrant(ctx context.Context, g *RecoveryGrant, expectedRecord []byte) error
	// ClaimGrant marks an unused, unexpired grant used and returns its bundle in the same snapshot.
	ClaimGrant(ctx context.Context, tokenHash []byte, now time.Time) (*RecoveryBundle, error)

	PutBundle(ctx context.Context, b *RecoveryBundle) error
	GetBundle(ctx context.Context, userID uuid.UUID) (*RecoveryBundle, error)
	DeleteBundle(ctx context.Context, userID uuid.UUID) error

	// PurgeExpired deletes expired login states and grants.
	PurgeExpired(ctx context.Context, now time.Time) error
}
