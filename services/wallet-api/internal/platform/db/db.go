// Package db wraps pgx pool creation and goose migrations for the Postgres
// store.
package db

import (
	"context"
	"database/sql"
	"fmt"

	"github.com/jackc/pgx/v5/pgxpool"
	_ "github.com/jackc/pgx/v5/stdlib"
	"github.com/pressly/goose/v3"

	"github.com/qdwallet/wallet-api/migrations"
)

// NewPool opens a pgx connection pool for databaseURL.
func NewPool(ctx context.Context, databaseURL string) (*pgxpool.Pool, error) {
	cfg, err := pgxpool.ParseConfig(databaseURL)
	if err != nil {
		return nil, fmt.Errorf("db: parse DATABASE_URL: %w", err)
	}
	pool, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		return nil, fmt.Errorf("db: connect: %w", err)
	}
	if err := pool.Ping(ctx); err != nil {
		pool.Close()
		return nil, fmt.Errorf("db: ping: %w", err)
	}
	return pool, nil
}

// Migrate runs every embedded goose migration against databaseURL using
// database/sql (goose's native interface), independent of the pgx pool used
// for normal queries.
func Migrate(databaseURL string) error {
	sqlDB, err := sql.Open("pgx", databaseURL)
	if err != nil {
		return fmt.Errorf("db: open for migration: %w", err)
	}
	defer sqlDB.Close()
	if err := checkLegacyMigration18(sqlDB); err != nil {
		return err
	}

	goose.SetBaseFS(migrations.FS)
	if err := goose.SetDialect("postgres"); err != nil {
		return err
	}
	if err := goose.Up(sqlDB, "."); err != nil {
		return fmt.Errorf("db: migrate: %w", err)
	}
	return nil
}

// The earlier mainnet-support branch used 18 for address networks; main uses 18
// for account recovery. Never silently treat the two schemas as equivalent.
// This check only reads metadata. Reconciliation of a legacy database is an
// operator action after a backup, not an automatic migration-history rewrite.
func checkLegacyMigration18(sqlDB *sql.DB) error {
	var historyExists bool
	if err := sqlDB.QueryRow(`SELECT to_regclass('goose_db_version') IS NOT NULL`).Scan(&historyExists); err != nil {
		return fmt.Errorf("db: check migration history: %w", err)
	}
	if !historyExists {
		return nil
	}
	var legacy bool
	if err := sqlDB.QueryRow(`SELECT
		COALESCE((SELECT is_applied FROM goose_db_version WHERE version_id=18 ORDER BY id DESC LIMIT 1), false)
		AND to_regclass('share_escrows') IS NULL
		AND EXISTS(SELECT 1 FROM information_schema.columns
			WHERE table_schema=current_schema() AND table_name='addresses' AND column_name='network')`).Scan(&legacy); err != nil {
		return fmt.Errorf("db: check migration 18 schema: %w", err)
	}
	if legacy {
		return fmt.Errorf("db: legacy branch migration 18 detected; account-recovery tables are missing. Back up and reconcile migration history using the recovery integration upgrade guide before retrying")
	}
	return nil
}
