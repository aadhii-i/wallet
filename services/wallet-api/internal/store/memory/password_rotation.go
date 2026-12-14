package memory

import (
	"context"
	"errors"
	"github.com/google/uuid"
	"time"

	"github.com/qdwallet/wallet-api/internal/store"
)

func (r *recoveryStore) SetPasswordRecovery(ctx context.Context, user uuid.UUID, rec *store.OpaqueRecord, bundle *store.RecoveryBundle, now time.Time) (bool, error) {
	if (rec == nil) != (bundle == nil) || (rec != nil && (rec.UserID != user || bundle.UserID != user)) {
		return false, errors.New("inconsistent password recovery pair")
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	if err := ctx.Err(); err != nil {
		return false, err
	}
	id := uuid.New()
	if rec != nil {
		if err := r.putRecord(rec); err != nil {
			return false, err
		}
		r.putBundle(bundle)
	} else {
		delete(r.opaque, user)
		delete(r.bundles, user)
	}
	created := rec != nil
	for _, m := range r.methods {
		if m.UserID == user && m.Kind == store.RecoveryPassword && m.RevokedAt == nil {
			created = false
			if rec == nil {
				m.RevokedAt = &now
			}
		}
	}
	if created {
		r.methods[id] = &store.RecoveryMethod{ID: id, UserID: user, Kind: store.RecoveryPassword, VerifiedAt: &now, CreatedAt: now}
	}
	for key, s := range r.states {
		if s.UserID != nil && *s.UserID == user {
			delete(r.states, key)
		}
	}
	for key, g := range r.grants {
		if g.UserID == user {
			delete(r.grants, key)
		}
	}
	return created, nil
}
