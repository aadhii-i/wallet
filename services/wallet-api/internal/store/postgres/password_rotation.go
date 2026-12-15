package postgres

import (
	"context"
	"errors"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/qdwallet/wallet-api/internal/store"
	"time"
)

func (r *recoveryRepo) SetPasswordRecovery(ctx context.Context, user uuid.UUID, rec *store.OpaqueRecord, bundle *store.RecoveryBundle, now time.Time) (bool, error) {
	if (rec == nil) != (bundle == nil) || (rec != nil && (rec.UserID != user || bundle.UserID != user)) {
		return false, errors.New("inconsistent password recovery pair")
	}
	created := false
	err := withTx(ctx, r.pool, func(tx pgx.Tx) error {
		if err := tx.QueryRow(ctx, "SELECT id FROM users WHERE id=$1 FOR UPDATE", user).Scan(&user); err != nil {
			return err
		}
		if rec != nil {
			if err := putRecord(ctx, tx, rec); err != nil {
				return err
			}
			if err := putBundle(ctx, tx, bundle); err != nil {
				return err
			}
			tag, err := tx.Exec(ctx, `INSERT INTO recovery_methods (id,user_id,kind,verified_at,created_at)
 VALUES ($1,$2,'password',$3,$3) ON CONFLICT (user_id,kind) WHERE kind IN ('seed','password') AND revoked_at IS NULL DO NOTHING`, uuid.New(), user, now)
			if err != nil {
				return err
			}
			created = tag.RowsAffected() == 1
		} else {
			if _, err := tx.Exec(ctx, "UPDATE recovery_methods SET revoked_at=$2 WHERE user_id=$1 AND kind='password' AND revoked_at IS NULL", user, now); err != nil {
				return err
			}
			if _, err := tx.Exec(ctx, "DELETE FROM recovery_bundles WHERE user_id=$1", user); err != nil {
				return err
			}
			if _, err := tx.Exec(ctx, "DELETE FROM opaque_records WHERE user_id=$1", user); err != nil {
				return err
			}
		}
		if _, err := tx.Exec(ctx, "DELETE FROM opaque_login_states WHERE user_id=$1", user); err != nil {
			return err
		}
		_, err := tx.Exec(ctx, "DELETE FROM recovery_grants WHERE user_id=$1", user)
		return err
	})
	return created && err == nil, err
}
