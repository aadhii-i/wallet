package postgres

import (
	"context"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/qdwallet/wallet-api/internal/store"
)

// recoveryRepo implements store.Recovery (ADR 0025, migration 00018).
type recoveryRepo struct{ pool *pgxpool.Pool }

func (s *Store) Recovery() store.Recovery { return &recoveryRepo{pool: s.pool} }

const methodCols = `id, user_id, kind, public_key, verified_at, revoked_at, last_used_at, created_at`

func scanMethod(row pgx.Row) (*store.RecoveryMethod, error) {
	var m store.RecoveryMethod
	var kind string
	if err := row.Scan(&m.ID, &m.UserID, &kind, &m.PublicKey, &m.VerifiedAt, &m.RevokedAt, &m.LastUsedAt, &m.CreatedAt); err != nil {
		return nil, mapNotFound(err)
	}
	m.Kind = store.RecoveryKind(kind)
	return &m, nil
}

func (r *recoveryRepo) CreateMethod(ctx context.Context, m *store.RecoveryMethod) error {
	_, err := r.pool.Exec(ctx, `INSERT INTO recovery_methods (`+methodCols+`) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
		m.ID, m.UserID, string(m.Kind), m.PublicKey, m.VerifiedAt, m.RevokedAt, m.LastUsedAt, m.CreatedAt)
	return mapConflict(err)
}

func (r *recoveryRepo) GetLiveSeed(ctx context.Context, publicKey []byte) (*store.RecoveryMethod, error) {
	return scanMethod(r.pool.QueryRow(ctx, `SELECT `+methodCols+` FROM recovery_methods
		WHERE kind='seed' AND public_key=$1 AND revoked_at IS NULL`, publicKey))
}

func (r *recoveryRepo) ListMethods(ctx context.Context, userID uuid.UUID) ([]*store.RecoveryMethod, error) {
	rows, err := r.pool.Query(ctx, `SELECT `+methodCols+` FROM recovery_methods WHERE user_id=$1 ORDER BY created_at`, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []*store.RecoveryMethod
	for rows.Next() {
		m, err := scanMethod(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, m)
	}
	return out, rows.Err()
}

func (r *recoveryRepo) RevokeMethod(ctx context.Context, userID, methodID uuid.UUID, at time.Time) error {
	tag, err := r.pool.Exec(ctx, `UPDATE recovery_methods SET revoked_at=$3
		WHERE id=$1 AND user_id=$2 AND revoked_at IS NULL`, methodID, userID, at)
	if err != nil {
		return err
	}
	return rowsAffectedOrNotFound(tag.RowsAffected())
}

func (r *recoveryRepo) TouchMethod(ctx context.Context, methodID uuid.UUID, at time.Time) error {
	_, err := r.pool.Exec(ctx, `UPDATE recovery_methods SET last_used_at=$2 WHERE id=$1`, methodID, at)
	return err
}

func (r *recoveryRepo) RecoverDevice(ctx context.Context, d *store.Device, revokeOthers bool, at time.Time) ([]uuid.UUID, error) {
	var revoked []uuid.UUID
	err := withTx(ctx, r.pool, func(tx pgx.Tx) error {
		// Serialise recoveries of one user.
		if _, err := tx.Exec(ctx, `SELECT 1 FROM users WHERE id=$1 FOR UPDATE`, d.UserID); err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, `INSERT INTO devices (id, user_id, public_key, platform, label, last_seen_at, created_at)
			VALUES ($1,$2,$3,$4,$5,$6,$7)`,
			d.ID, d.UserID, d.PublicKey, string(d.Platform), d.Label, d.LastSeenAt, d.CreatedAt); err != nil {
			return mapConflict(err)
		}
		if !revokeOthers {
			return nil
		}
		rows, err := tx.Query(ctx, `UPDATE devices SET revoked_at=$3
			WHERE user_id=$1 AND id<>$2 AND revoked_at IS NULL RETURNING id`, d.UserID, d.ID, at)
		if err != nil {
			return err
		}
		for rows.Next() {
			var id uuid.UUID
			if err := rows.Scan(&id); err != nil {
				rows.Close()
				return err
			}
			revoked = append(revoked, id)
		}
		rows.Close()
		if err := rows.Err(); err != nil {
			return err
		}
		_, err = tx.Exec(ctx, `UPDATE sessions SET revoked_at=$3
			WHERE user_id=$1 AND device_id<>$2 AND revoked_at IS NULL`, d.UserID, d.ID, at)
		return err
	})
	if err != nil {
		return nil, err
	}
	return revoked, nil
}

func (r *recoveryRepo) PutShareEscrow(ctx context.Context, e *store.ShareEscrow) error {
	_, err := r.pool.Exec(ctx, `INSERT INTO share_escrows (user_id, wallet_id, keygen_id, party_index, envelope, created_at, updated_at)
		VALUES ($1,$2,$3,$4,$5,$6,$7)
		ON CONFLICT (user_id, keygen_id) DO UPDATE SET envelope=EXCLUDED.envelope, party_index=EXCLUDED.party_index,
			wallet_id=EXCLUDED.wallet_id, updated_at=EXCLUDED.updated_at`,
		e.UserID, e.WalletID, e.KeygenID, e.PartyIndex, e.Envelope, e.CreatedAt, e.UpdatedAt)
	return err
}

func (r *recoveryRepo) ListShareEscrows(ctx context.Context, userID uuid.UUID) ([]*store.ShareEscrow, error) {
	rows, err := r.pool.Query(ctx, `SELECT user_id, wallet_id, keygen_id, party_index, envelope, created_at, updated_at
		FROM share_escrows WHERE user_id=$1 ORDER BY created_at`, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []*store.ShareEscrow
	for rows.Next() {
		var e store.ShareEscrow
		if err := rows.Scan(&e.UserID, &e.WalletID, &e.KeygenID, &e.PartyIndex, &e.Envelope, &e.CreatedAt, &e.UpdatedAt); err != nil {
			return nil, err
		}
		out = append(out, &e)
	}
	return out, rows.Err()
}

func (r *recoveryRepo) PutPolicyEscrow(ctx context.Context, e *store.PolicyEscrow) error {
	_, err := r.pool.Exec(ctx, `INSERT INTO policy_escrows (user_id, chain, policy_id, wallet_id, envelope, updated_at)
		VALUES ($1,$2,$3,$4,$5,$6)
		ON CONFLICT (user_id, chain, policy_id) DO UPDATE SET envelope=EXCLUDED.envelope, wallet_id=EXCLUDED.wallet_id,
			updated_at=EXCLUDED.updated_at`,
		e.UserID, e.Chain, e.PolicyID, e.WalletID, e.Envelope, e.UpdatedAt)
	return err
}

func (r *recoveryRepo) ListPolicyEscrows(ctx context.Context, userID uuid.UUID) ([]*store.PolicyEscrow, error) {
	rows, err := r.pool.Query(ctx, `SELECT user_id, chain, policy_id, wallet_id, envelope, updated_at
		FROM policy_escrows WHERE user_id=$1 ORDER BY chain, policy_id`, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []*store.PolicyEscrow
	for rows.Next() {
		var e store.PolicyEscrow
		if err := rows.Scan(&e.UserID, &e.Chain, &e.PolicyID, &e.WalletID, &e.Envelope, &e.UpdatedAt); err != nil {
			return nil, err
		}
		out = append(out, &e)
	}
	return out, rows.Err()
}

type recoveryWriter interface {
	Exec(context.Context, string, ...any) (pgconn.CommandTag, error)
}

func (r *recoveryRepo) PutOpaqueRecord(ctx context.Context, rec *store.OpaqueRecord) error {
	return putRecord(ctx, r.pool, rec)
}

func putRecord(ctx context.Context, db recoveryWriter, rec *store.OpaqueRecord) error {
	_, err := db.Exec(ctx, `INSERT INTO opaque_records (user_id, username, registration_record, created_at, updated_at)
		VALUES ($1,$2,$3,$4,$5)
		ON CONFLICT (user_id) DO UPDATE SET username=EXCLUDED.username,
			registration_record=EXCLUDED.registration_record, updated_at=EXCLUDED.updated_at`,
		rec.UserID, rec.Username, rec.Record, rec.CreatedAt, rec.UpdatedAt)
	return mapConflict(err)
}

func scanOpaque(row pgx.Row) (*store.OpaqueRecord, error) {
	var o store.OpaqueRecord
	if err := row.Scan(&o.UserID, &o.Username, &o.Record, &o.CreatedAt, &o.UpdatedAt); err != nil {
		return nil, mapNotFound(err)
	}
	return &o, nil
}

func (r *recoveryRepo) GetOpaqueRecordByUsername(ctx context.Context, username string) (*store.OpaqueRecord, error) {
	return scanOpaque(r.pool.QueryRow(ctx, `SELECT user_id, username::text, registration_record, created_at, updated_at
		FROM opaque_records WHERE username=$1`, username))
}

func (r *recoveryRepo) GetOpaqueRecordByUser(ctx context.Context, userID uuid.UUID) (*store.OpaqueRecord, error) {
	return scanOpaque(r.pool.QueryRow(ctx, `SELECT user_id, username::text, registration_record, created_at, updated_at
		FROM opaque_records WHERE user_id=$1`, userID))
}

func (r *recoveryRepo) DeleteOpaqueRecord(ctx context.Context, userID uuid.UUID) error {
	_, err := r.pool.Exec(ctx, `DELETE FROM opaque_records WHERE user_id=$1`, userID)
	return err
}

func (r *recoveryRepo) CreateLoginState(ctx context.Context, s *store.OpaqueLoginState) error {
	_, err := r.pool.Exec(ctx, `INSERT INTO opaque_login_states (id, username, user_id, state, expires_at)
		VALUES ($1,$2,$3,$4,$5)`, s.ID, s.Username, s.UserID, s.State, s.ExpiresAt)
	return err
}

func (r *recoveryRepo) TakeLoginState(ctx context.Context, id uuid.UUID, now time.Time) (*store.OpaqueLoginState, error) {
	var s store.OpaqueLoginState
	err := r.pool.QueryRow(ctx, `DELETE FROM opaque_login_states WHERE id=$1
		RETURNING id, username::text, user_id, state, expires_at`, id).
		Scan(&s.ID, &s.Username, &s.UserID, &s.State, &s.ExpiresAt)
	if err != nil {
		return nil, mapNotFound(err)
	}
	if !now.Before(s.ExpiresAt) {
		return nil, store.ErrNotFound
	}
	return &s, nil
}

func (r *recoveryRepo) GetAttempt(ctx context.Context, username string) (*store.RecoveryAttempt, error) {
	var a store.RecoveryAttempt
	err := r.pool.QueryRow(ctx, `SELECT username::text, failures, locked_until, updated_at
		FROM recovery_attempts WHERE username=$1`, username).Scan(&a.Username, &a.Failures, &a.LockedUntil, &a.UpdatedAt)
	if err != nil {
		return nil, mapNotFound(err)
	}
	return &a, nil
}

func (r *recoveryRepo) AddFailure(ctx context.Context, username string, now time.Time) (int, error) {
	var n int
	err := r.pool.QueryRow(ctx, `INSERT INTO recovery_attempts (username, failures, updated_at) VALUES ($1, 1, $2)
		ON CONFLICT (username) DO UPDATE SET failures = recovery_attempts.failures + 1, updated_at = EXCLUDED.updated_at
		RETURNING failures`, username, now).Scan(&n)
	return n, err
}

func (r *recoveryRepo) SetLock(ctx context.Context, username string, until time.Time) error {
	_, err := r.pool.Exec(ctx, `UPDATE recovery_attempts SET locked_until=$2 WHERE username=$1`, username, until)
	return err
}

func (r *recoveryRepo) ResetAttempts(ctx context.Context, username string) error {
	_, err := r.pool.Exec(ctx, `DELETE FROM recovery_attempts WHERE username=$1`, username)
	return err
}

func (r *recoveryRepo) CreateGrant(ctx context.Context, g *store.RecoveryGrant, expectedRecord []byte) error {
	return withTx(ctx, r.pool, func(tx pgx.Tx) error {
		var id uuid.UUID
		if err := tx.QueryRow(ctx, "SELECT id FROM users WHERE id=$1 FOR UPDATE", g.UserID).Scan(&id); err != nil {
			return mapNotFound(err)
		}
		tag, err := tx.Exec(ctx, `INSERT INTO recovery_grants (id, user_id, token_hash, expires_at) SELECT $1,$2,$3,$4 FROM opaque_records WHERE user_id=$2 AND registration_record=$5`,
			g.ID, g.UserID, g.TokenHash, g.ExpiresAt, expectedRecord)
		if err != nil {
			return mapConflict(err)
		}
		if tag.RowsAffected() != 1 {
			return store.ErrNotFound
		}
		return nil
	})
}

func (r *recoveryRepo) ClaimGrant(ctx context.Context, tokenHash []byte, now time.Time) (*store.RecoveryBundle, error) {
	var g store.RecoveryBundle
	err := r.pool.QueryRow(ctx, `WITH claimed AS (UPDATE recovery_grants SET used_at=$2
		WHERE token_hash=$1 AND used_at IS NULL AND expires_at > $2
		RETURNING user_id) SELECT user_id,version,nonce,ciphertext,updated_at FROM recovery_bundles JOIN claimed USING(user_id)`, tokenHash, now).
		Scan(&g.UserID, &g.Version, &g.Nonce, &g.Ciphertext, &g.UpdatedAt)
	if err != nil {
		return nil, mapNotFound(err)
	}
	return &g, nil
}

func (r *recoveryRepo) PutBundle(ctx context.Context, b *store.RecoveryBundle) error {
	return putBundle(ctx, r.pool, b)
}

func putBundle(ctx context.Context, db recoveryWriter, b *store.RecoveryBundle) error {
	_, err := db.Exec(ctx, `INSERT INTO recovery_bundles (user_id, version, nonce, ciphertext, updated_at)
		VALUES ($1,$2,$3,$4,$5)
		ON CONFLICT (user_id) DO UPDATE SET version=EXCLUDED.version, nonce=EXCLUDED.nonce,
			ciphertext=EXCLUDED.ciphertext, updated_at=EXCLUDED.updated_at`,
		b.UserID, b.Version, b.Nonce, b.Ciphertext, b.UpdatedAt)
	return err
}

func (r *recoveryRepo) GetBundle(ctx context.Context, userID uuid.UUID) (*store.RecoveryBundle, error) {
	var b store.RecoveryBundle
	err := r.pool.QueryRow(ctx, `SELECT user_id, version, nonce, ciphertext, updated_at FROM recovery_bundles WHERE user_id=$1`, userID).
		Scan(&b.UserID, &b.Version, &b.Nonce, &b.Ciphertext, &b.UpdatedAt)
	if err != nil {
		return nil, mapNotFound(err)
	}
	return &b, nil
}

func (r *recoveryRepo) DeleteBundle(ctx context.Context, userID uuid.UUID) error {
	_, err := r.pool.Exec(ctx, `DELETE FROM recovery_bundles WHERE user_id=$1`, userID)
	return err
}

func (r *recoveryRepo) PurgeExpired(ctx context.Context, now time.Time) error {
	if _, err := r.pool.Exec(ctx, `DELETE FROM opaque_login_states WHERE expires_at <= $1`, now); err != nil {
		return err
	}
	_, err := r.pool.Exec(ctx, `DELETE FROM recovery_grants WHERE expires_at <= $1`, now)
	return err
}
