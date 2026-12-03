package postgres

import (
	"context"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/qdwallet/wallet-api/internal/store"
)

// RelinkMemberDevice implements store.SharedWallets (ADR 0025). Like every
// membership change it takes the affected wallet rows FOR UPDATE first, so no
// vote or proposal observes a half-applied re-link.
func (r *sharedRepo) RelinkMemberDevice(ctx context.Context, d *store.Device, at time.Time) ([]*store.SharedMember, error) {
	var changed []*store.SharedMember
	err := withTx(ctx, r.pool, func(tx pgx.Tx) error {
		if _, err := tx.Exec(ctx, `SELECT w.id FROM shared_wallets w
			WHERE w.id IN (SELECT wallet_id FROM shared_wallet_members WHERE user_id=$1 AND status<>'revoked')
			ORDER BY w.id FOR UPDATE`, d.UserID); err != nil {
			return err
		}
		rows, err := tx.Query(ctx, `SELECT `+memberCols+` FROM shared_wallet_members
			WHERE user_id=$1 AND status<>'revoked' AND device_id<>$2 ORDER BY wallet_id FOR UPDATE`, d.UserID, d.ID)
		if err != nil {
			return err
		}
		var members []*store.SharedMember
		for rows.Next() {
			m, err := scanMember(rows)
			if err != nil {
				rows.Close()
				return err
			}
			members = append(members, m)
		}
		rows.Close()
		if err := rows.Err(); err != nil {
			return err
		}
		for _, m := range members {
			// The previous binding started when the member joined or at its
			// last re-link, whichever is later.
			var since time.Time
			if err := tx.QueryRow(ctx, `SELECT COALESCE(MAX(unbound_at), $2) FROM shared_wallet_member_device_keys WHERE member_id=$1`,
				m.ID, m.JoinedAt).Scan(&since); err != nil {
				return err
			}
			if _, err := tx.Exec(ctx, `INSERT INTO shared_wallet_member_device_keys (member_id, device_id, public_key, bound_at, unbound_at)
				VALUES ($1,$2,$3,$4,$5)`, m.ID, m.DeviceID, m.DevicePublicKey, since, at); err != nil {
				return mapConflict(err)
			}
			if _, err := tx.Exec(ctx, `UPDATE shared_wallet_members SET device_id=$2, device_public_key=$3 WHERE id=$1`,
				m.ID, d.ID, d.PublicKey); err != nil {
				return err
			}
			m.DeviceID, m.DevicePublicKey = d.ID, append([]byte(nil), d.PublicKey...)
			changed = append(changed, m)
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	return changed, nil
}

func (r *sharedRepo) ListMemberDeviceKeys(ctx context.Context, memberID uuid.UUID) ([]*store.MemberDeviceKey, error) {
	rows, err := r.pool.Query(ctx, `SELECT member_id, device_id, public_key, bound_at, unbound_at
		FROM shared_wallet_member_device_keys WHERE member_id=$1 ORDER BY bound_at`, memberID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []*store.MemberDeviceKey
	for rows.Next() {
		var k store.MemberDeviceKey
		if err := rows.Scan(&k.MemberID, &k.DeviceID, &k.PublicKey, &k.BoundAt, &k.UnboundAt); err != nil {
			return nil, err
		}
		out = append(out, &k)
	}
	return out, rows.Err()
}
