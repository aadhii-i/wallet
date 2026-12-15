package memory

import (
	"bytes"
	"context"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/google/uuid"
	"github.com/qdwallet/wallet-api/internal/store"
)

// recoveryStore implements store.Recovery (ADR 0025) with the same uniqueness
// rules as migration 00018. RecoverDevice takes the device and session locks
// (in that order, after its own) so it is atomic with respect to them.
type recoveryStore struct {
	mu       sync.Mutex
	devices  *deviceStore
	sessions *sessionStore

	methods  map[uuid.UUID]*store.RecoveryMethod
	shares   map[[2]uuid.UUID]*store.ShareEscrow // (user, keygen)
	policies map[string]*store.PolicyEscrow      // user/chain/policy
	opaque   map[uuid.UUID]*store.OpaqueRecord   // by user
	states   map[uuid.UUID]*store.OpaqueLoginState
	attempts map[string]*store.RecoveryAttempt // by lower-case username
	grants   map[uuid.UUID]*store.RecoveryGrant
	bundles  map[uuid.UUID]*store.RecoveryBundle
}

func newRecoveryStore(devices *deviceStore, sessions *sessionStore) *recoveryStore {
	return &recoveryStore{
		devices: devices, sessions: sessions,
		methods: map[uuid.UUID]*store.RecoveryMethod{}, shares: map[[2]uuid.UUID]*store.ShareEscrow{},
		policies: map[string]*store.PolicyEscrow{}, opaque: map[uuid.UUID]*store.OpaqueRecord{},
		states: map[uuid.UUID]*store.OpaqueLoginState{}, attempts: map[string]*store.RecoveryAttempt{},
		grants: map[uuid.UUID]*store.RecoveryGrant{}, bundles: map[uuid.UUID]*store.RecoveryBundle{},
	}
}

func (s *Store) Recovery() store.Recovery { return s.recovery }

func cloneBytes(b []byte) []byte {
	if b == nil {
		return nil
	}
	return append([]byte(nil), b...)
}

func (r *recoveryStore) CreateMethod(ctx context.Context, m *store.RecoveryMethod) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	for _, e := range r.methods {
		if e.RevokedAt != nil {
			continue
		}
		if m.Kind == store.RecoverySeed && e.Kind == store.RecoverySeed && bytes.Equal(e.PublicKey, m.PublicKey) {
			return store.ErrConflict
		}
		if e.UserID == m.UserID && e.Kind == m.Kind && (m.Kind == store.RecoverySeed || m.Kind == store.RecoveryPassword) {
			return store.ErrConflict
		}
	}
	cp := *m
	cp.PublicKey = cloneBytes(m.PublicKey)
	r.methods[m.ID] = &cp
	return nil
}

func (r *recoveryStore) GetLiveSeed(ctx context.Context, publicKey []byte) (*store.RecoveryMethod, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	for _, e := range r.methods {
		if e.Kind == store.RecoverySeed && e.RevokedAt == nil && bytes.Equal(e.PublicKey, publicKey) {
			cp := *e
			return &cp, nil
		}
	}
	return nil, store.ErrNotFound
}

func (r *recoveryStore) ListMethods(ctx context.Context, userID uuid.UUID) ([]*store.RecoveryMethod, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	var out []*store.RecoveryMethod
	for _, e := range r.methods {
		if e.UserID == userID {
			cp := *e
			out = append(out, &cp)
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].CreatedAt.Before(out[j].CreatedAt) })
	return out, nil
}

func (r *recoveryStore) RevokeMethod(ctx context.Context, userID, methodID uuid.UUID, at time.Time) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	e, ok := r.methods[methodID]
	if !ok || e.UserID != userID || e.RevokedAt != nil {
		return store.ErrNotFound
	}
	e.RevokedAt = &at
	return nil
}

func (r *recoveryStore) TouchMethod(ctx context.Context, methodID uuid.UUID, at time.Time) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	if e, ok := r.methods[methodID]; ok {
		e.LastUsedAt = &at
	}
	return nil
}

func (r *recoveryStore) RecoverDevice(ctx context.Context, d *store.Device, revokeOthers bool, at time.Time) ([]uuid.UUID, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.devices.mu.Lock()
	defer r.devices.mu.Unlock()
	for _, existing := range r.devices.data {
		if bytes.Equal(existing.PublicKey, d.PublicKey) {
			return nil, store.ErrConflict
		}
	}
	cp := *d
	r.devices.data[d.ID.String()] = &cp
	if !revokeOthers {
		return nil, nil
	}
	var revoked []uuid.UUID
	for _, dev := range r.devices.data {
		if dev.UserID == d.UserID && dev.ID != d.ID && dev.RevokedAt == nil {
			t := at
			dev.RevokedAt = &t
			revoked = append(revoked, dev.ID)
		}
	}
	r.sessions.mu.Lock()
	defer r.sessions.mu.Unlock()
	for _, sess := range r.sessions.data {
		if sess.UserID == d.UserID && sess.DeviceID != d.ID && sess.RevokedAt == nil {
			t := at
			sess.RevokedAt = &t
		}
	}
	sort.Slice(revoked, func(i, j int) bool { return revoked[i].String() < revoked[j].String() })
	return revoked, nil
}

func (r *recoveryStore) PutShareEscrow(ctx context.Context, e *store.ShareEscrow) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	k := [2]uuid.UUID{e.UserID, e.KeygenID}
	cp := *e
	cp.Envelope = cloneBytes(e.Envelope)
	if old, ok := r.shares[k]; ok {
		cp.CreatedAt = old.CreatedAt
	}
	r.shares[k] = &cp
	return nil
}

func (r *recoveryStore) ListShareEscrows(ctx context.Context, userID uuid.UUID) ([]*store.ShareEscrow, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	var out []*store.ShareEscrow
	for _, e := range r.shares {
		if e.UserID == userID {
			cp := *e
			out = append(out, &cp)
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].CreatedAt.Before(out[j].CreatedAt) })
	return out, nil
}

func policyKey(user uuid.UUID, chain, policyID string) string {
	return user.String() + "/" + chain + "/" + policyID
}

func (r *recoveryStore) PutPolicyEscrow(ctx context.Context, e *store.PolicyEscrow) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	cp := *e
	cp.Envelope = cloneBytes(e.Envelope)
	r.policies[policyKey(e.UserID, e.Chain, e.PolicyID)] = &cp
	return nil
}

func (r *recoveryStore) ListPolicyEscrows(ctx context.Context, userID uuid.UUID) ([]*store.PolicyEscrow, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	var out []*store.PolicyEscrow
	for _, e := range r.policies {
		if e.UserID == userID {
			cp := *e
			out = append(out, &cp)
		}
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].Chain != out[j].Chain {
			return out[i].Chain < out[j].Chain
		}
		return out[i].PolicyID < out[j].PolicyID
	})
	return out, nil
}

func (r *recoveryStore) PutOpaqueRecord(ctx context.Context, rec *store.OpaqueRecord) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.putRecord(rec)
}

func (r *recoveryStore) putRecord(rec *store.OpaqueRecord) error {
	for uid, e := range r.opaque {
		if uid != rec.UserID && strings.EqualFold(e.Username, rec.Username) {
			return store.ErrConflict
		}
	}
	cp := *rec
	cp.Record = cloneBytes(rec.Record)
	if old, ok := r.opaque[rec.UserID]; ok {
		cp.CreatedAt = old.CreatedAt
	}
	r.opaque[rec.UserID] = &cp
	return nil
}

func (r *recoveryStore) GetOpaqueRecordByUsername(ctx context.Context, username string) (*store.OpaqueRecord, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	for _, e := range r.opaque {
		if strings.EqualFold(e.Username, username) {
			cp := *e
			return &cp, nil
		}
	}
	return nil, store.ErrNotFound
}

func (r *recoveryStore) GetOpaqueRecordByUser(ctx context.Context, userID uuid.UUID) (*store.OpaqueRecord, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	e, ok := r.opaque[userID]
	if !ok {
		return nil, store.ErrNotFound
	}
	cp := *e
	return &cp, nil
}

func (r *recoveryStore) DeleteOpaqueRecord(ctx context.Context, userID uuid.UUID) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	delete(r.opaque, userID)
	return nil
}

func (r *recoveryStore) CreateLoginState(ctx context.Context, s *store.OpaqueLoginState) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	cp := *s
	cp.State = cloneBytes(s.State)
	r.states[s.ID] = &cp
	return nil
}

func (r *recoveryStore) TakeLoginState(ctx context.Context, id uuid.UUID, now time.Time) (*store.OpaqueLoginState, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	s, ok := r.states[id]
	if !ok {
		return nil, store.ErrNotFound
	}
	delete(r.states, id)
	if !now.Before(s.ExpiresAt) {
		return nil, store.ErrNotFound
	}
	return s, nil
}

func (r *recoveryStore) GetAttempt(ctx context.Context, username string) (*store.RecoveryAttempt, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	a, ok := r.attempts[strings.ToLower(username)]
	if !ok {
		return nil, store.ErrNotFound
	}
	cp := *a
	return &cp, nil
}

func (r *recoveryStore) AddFailure(ctx context.Context, username string, now time.Time) (int, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	k := strings.ToLower(username)
	a, ok := r.attempts[k]
	if !ok {
		a = &store.RecoveryAttempt{Username: username}
		r.attempts[k] = a
	}
	a.Failures++
	a.UpdatedAt = now
	return a.Failures, nil
}

func (r *recoveryStore) SetLock(ctx context.Context, username string, until time.Time) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	if a, ok := r.attempts[strings.ToLower(username)]; ok {
		a.LockedUntil = &until
	}
	return nil
}

func (r *recoveryStore) ResetAttempts(ctx context.Context, username string) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	delete(r.attempts, strings.ToLower(username))
	return nil
}

func (r *recoveryStore) CreateGrant(ctx context.Context, g *store.RecoveryGrant, expectedRecord []byte) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	if rec := r.opaque[g.UserID]; rec == nil || !bytes.Equal(rec.Record, expectedRecord) {
		return store.ErrNotFound
	}
	for _, e := range r.grants {
		if bytes.Equal(e.TokenHash, g.TokenHash) {
			return store.ErrConflict
		}
	}
	cp := *g
	cp.TokenHash = cloneBytes(g.TokenHash)
	r.grants[g.ID] = &cp
	return nil
}

func (r *recoveryStore) ClaimGrant(ctx context.Context, tokenHash []byte, now time.Time) (*store.RecoveryBundle, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	for _, g := range r.grants {
		if bytes.Equal(g.TokenHash, tokenHash) {
			if g.UsedAt != nil || !now.Before(g.ExpiresAt) {
				return nil, store.ErrNotFound
			}
			t := now
			g.UsedAt = &t
			b := r.bundles[g.UserID]
			if b == nil {
				return nil, store.ErrNotFound
			}
			cp := *b
			cp.Nonce, cp.Ciphertext = cloneBytes(b.Nonce), cloneBytes(b.Ciphertext)
			return &cp, nil
		}
	}
	return nil, store.ErrNotFound
}

func (r *recoveryStore) PutBundle(ctx context.Context, b *store.RecoveryBundle) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.putBundle(b)
	return nil
}

func (r *recoveryStore) putBundle(b *store.RecoveryBundle) {
	cp := *b
	cp.Nonce, cp.Ciphertext = cloneBytes(b.Nonce), cloneBytes(b.Ciphertext)
	r.bundles[b.UserID] = &cp
}

func (r *recoveryStore) GetBundle(ctx context.Context, userID uuid.UUID) (*store.RecoveryBundle, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	b, ok := r.bundles[userID]
	if !ok {
		return nil, store.ErrNotFound
	}
	cp := *b
	return &cp, nil
}

func (r *recoveryStore) DeleteBundle(ctx context.Context, userID uuid.UUID) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	delete(r.bundles, userID)
	return nil
}

func (r *recoveryStore) PurgeExpired(ctx context.Context, now time.Time) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	for id, s := range r.states {
		if !now.Before(s.ExpiresAt) {
			delete(r.states, id)
		}
	}
	for id, g := range r.grants {
		if !now.Before(g.ExpiresAt) {
			delete(r.grants, id)
		}
	}
	return nil
}

// recoverySnapshot is the persisted form for STORE_SNAPSHOT (development only).
type recoverySnapshot struct {
	Methods  map[uuid.UUID]*store.RecoveryMethod
	Shares   []*store.ShareEscrow
	Policies map[string]*store.PolicyEscrow
	Opaque   map[uuid.UUID]*store.OpaqueRecord
	Attempts map[string]*store.RecoveryAttempt
	Bundles  map[uuid.UUID]*store.RecoveryBundle
}

func (r *recoveryStore) snapshot() recoverySnapshot {
	shares := make([]*store.ShareEscrow, 0, len(r.shares))
	for _, e := range r.shares {
		shares = append(shares, e)
	}
	return recoverySnapshot{Methods: r.methods, Shares: shares, Policies: r.policies, Opaque: r.opaque, Attempts: r.attempts, Bundles: r.bundles}
}

func (r *recoveryStore) restore(s recoverySnapshot) {
	if s.Methods != nil {
		r.methods = s.Methods
	}
	for _, e := range s.Shares {
		r.shares[[2]uuid.UUID{e.UserID, e.KeygenID}] = e
	}
	if s.Policies != nil {
		r.policies = s.Policies
	}
	if s.Opaque != nil {
		r.opaque = s.Opaque
	}
	if s.Attempts != nil {
		r.attempts = s.Attempts
	}
	if s.Bundles != nil {
		r.bundles = s.Bundles
	}
}
