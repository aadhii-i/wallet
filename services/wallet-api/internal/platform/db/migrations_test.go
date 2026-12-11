package db

import (
	"context"
	"database/sql"
	"net/url"
	"os"
	"strings"
	"testing"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/pressly/goose/v3"
	"github.com/qdwallet/wallet-api/migrations"
)

// Each scenario gets a private database: extensions are database-scoped.
func migrationFixture(t *testing.T) (*sql.DB, string) {
	t.Helper()
	raw := os.Getenv("TEST_DATABASE_URL")
	if raw == "" {
		t.Skip("TEST_DATABASE_URL not set")
	}
	admin, err := sql.Open("pgx", raw)
	if err != nil {
		t.Fatal(err)
	}
	name := "merge_" + strings.ReplaceAll(uuid.NewString(), "-", "")
	identifier := pgx.Identifier{name}.Sanitize()
	if _, err = admin.Exec("CREATE DATABASE " + identifier); err != nil {
		t.Fatal(err)
	}
	u, err := url.Parse(raw)
	if err != nil {
		t.Fatal(err)
	}
	u.Path = "/" + name
	db, err := sql.Open("pgx", u.String())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close(); _, _ = admin.Exec("DROP DATABASE " + identifier + " WITH (FORCE)"); admin.Close() })
	goose.SetBaseFS(migrations.FS)
	if err = goose.SetDialect("postgres"); err != nil {
		t.Fatal(err)
	}
	return db, u.String()
}

func seedMigrationAddress(t *testing.T, db *sql.DB) {
	t.Helper()
	_, err := db.Exec(`INSERT INTO users(id) VALUES('10000000-0000-0000-0000-000000000001');
	INSERT INTO wallets(id,user_id,label) VALUES('20000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001','merge fixture');
	INSERT INTO accounts(id,wallet_id,user_id,hd_index,name) VALUES('30000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001',0,'fixture');
	INSERT INTO addresses(id,account_id,network_family,address) VALUES('40000000-0000-0000-0000-000000000001','30000000-0000-0000-0000-000000000001','hedera','0.0.123');`)
	if err != nil {
		t.Fatal(err)
	}
}

func assertFullUpgradeIncludingAddressNetworks(t *testing.T, db *sql.DB) {
	t.Helper()
	available, err := goose.CollectMigrations(".", 0, goose.MaxVersion)
	if err != nil {
		t.Fatal(err)
	}
	latest, err := available.Last()
	if err != nil {
		t.Fatal(err)
	}
	var version int64
	var addressNetworksApplied bool
	if err := db.QueryRow(`SELECT max(version_id), coalesce(bool_or(version_id = 19), false)
		FROM goose_db_version WHERE is_applied`).Scan(&version, &addressNetworksApplied); err != nil {
		t.Fatal(err)
	}
	if version != latest.Version {
		t.Fatalf("migration version %d, want %d", version, latest.Version)
	}
	if !addressNetworksApplied {
		t.Fatal("address networks migration 19 was not applied")
	}
}

func TestRecovery18AndAddressNetworks19Coexist(t *testing.T) {
	db, dsn := migrationFixture(t)
	if err := goose.UpTo(db, ".", 17); err != nil {
		t.Fatal(err)
	}
	seedMigrationAddress(t, db)
	if err := Migrate(dsn); err != nil {
		t.Fatal(err)
	}
	assertFullUpgradeIncludingAddressNetworks(t, db)
	var network string
	if err := db.QueryRow(`SELECT network FROM addresses WHERE address='0.0.123'`).Scan(&network); err != nil || network != "testnet" {
		t.Fatalf("backfill %q: %v", network, err)
	}
	var recoveryTable bool
	if err := db.QueryRow(`SELECT to_regclass('share_escrows') IS NOT NULL`).Scan(&recoveryTable); err != nil || !recoveryTable {
		t.Fatalf("missing recovery schema: %v", err)
	}
	if _, err := db.Exec(`INSERT INTO addresses(id,account_id,network_family,address,network) VALUES('40000000-0000-0000-0000-000000000002','30000000-0000-0000-0000-000000000001','hedera','0.0.123','mainnet')`); err != nil {
		t.Fatal(err)
	}
	if err := goose.DownTo(db, ".", 18); err == nil {
		t.Fatal("unsafe downgrade must refuse ledger collision")
	}
	var count int
	if err := db.QueryRow(`SELECT count(*) FROM addresses WHERE address='0.0.123'`).Scan(&count); err != nil || count != 2 {
		t.Fatalf("rollback lost addresses: %d, %v", count, err)
	}
	if _, err := db.Exec(`DELETE FROM addresses WHERE network='mainnet'`); err != nil {
		t.Fatal(err)
	}
	if err := goose.DownTo(db, ".", 18); err != nil {
		t.Fatal(err)
	}
	if err := Migrate(dsn); err != nil {
		t.Fatal(err)
	}
	assertFullUpgradeIncludingAddressNetworks(t, db)
}

func TestLegacyAddressMigration18StopsWithoutAlteringData(t *testing.T) {
	db, dsn := migrationFixture(t)
	if err := goose.UpTo(db, ".", 17); err != nil {
		t.Fatal(err)
	}
	seedMigrationAddress(t, db)
	contents, err := migrations.FS.ReadFile("00019_address_network.sql")
	if err != nil {
		t.Fatal(err)
	}
	up := strings.Split(strings.Split(string(contents), "-- +goose Up")[1], "-- +goose Down")[0]
	if _, err = db.Exec(up); err != nil {
		t.Fatal(err)
	}
	if _, err = db.Exec(`INSERT INTO goose_db_version(version_id,is_applied) VALUES(18,true)`); err != nil {
		t.Fatal(err)
	}
	if err = Migrate(dsn); err == nil || !strings.Contains(err.Error(), "legacy branch migration 18") {
		t.Fatalf("expected migration collision guard, got %v", err)
	}
	var count int
	if err = db.QueryRowContext(context.Background(), `SELECT count(*) FROM addresses WHERE address='0.0.123' AND network='testnet'`).Scan(&count); err != nil || count != 1 {
		t.Fatalf("legacy data changed: %d %v", count, err)
	}
}

// Main's existing recovery schema must not be mistaken for the legacy branch.
func TestUpgradeFromMainRecovery18(t *testing.T) {
	db, dsn := migrationFixture(t)
	if err := goose.UpTo(db, ".", 18); err != nil {
		t.Fatal(err)
	}
	seedMigrationAddress(t, db)
	if err := Migrate(dsn); err != nil {
		t.Fatal(err)
	}
	assertFullUpgradeIncludingAddressNetworks(t, db)
	var count int
	if err := db.QueryRow("SELECT count(*) FROM addresses WHERE address='0.0.123' AND network='testnet'").Scan(&count); err != nil || count != 1 {
		t.Fatalf("address count %d: %v", count, err)
	}
}
