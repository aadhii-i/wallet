// Local-only inspection of the disposable Chromium qualification database.
package main

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"github.com/jackc/pgx/v5"
	"os"
	"strings"
)

func require(ok bool) {
	if !ok {
		panic("qualification record validation failed")
	}
}
func main() {
	ctx := context.Background()
	pw, err := os.ReadFile(os.Args[1] + "/pw")
	require(err == nil)
	db, err := pgx.Connect(ctx, "postgres://qual:"+strings.TrimSpace(string(pw))+"@127.0.0.1:25432/postgres?sslmode=disable")
	require(err == nil)
	defer db.Close(ctx)
	tx, err := db.BeginTx(ctx, pgx.TxOptions{AccessMode: pgx.ReadOnly})
	require(err == nil)
	defer tx.Rollback(ctx)
	rows, err := tx.Query(ctx, "select kind,body->>'payload',octet_length(body::text) from bitcoin_shared_messages")
	require(err == nil)
	counts := map[string]int{}
	total := 0
	for rows.Next() {
		var kind, s string
		var size int
		require(rows.Scan(&kind, &s, &size) == nil)
		raw, err := base64.RawURLEncoding.DecodeString(s)
		require(err == nil)
		var msg map[string]any
		require(json.Unmarshal(raw, &msg) == nil)
		if kind == "channel" {
			require(len(msg) == 3 && msg["id"] != nil && msg["verify"] != nil && msg["kem"] != nil)
		} else {
			boxes, ok := msg["boxes"].([]any)
			require(ok && len(boxes) == 3 && len(msg) == 6 && msg["v"] == "btc-private-1" && msg["roster"] != nil && msg["iv"] != nil && msg["signature"] != nil && msg["data"] != nil)
		}
		counts[kind]++
		total += size
	}
	require(rows.Err() == nil)
	fmt.Println("relay", counts, "serialized bytes", total)
	var env, participants, history, n int
	require(tx.QueryRow(ctx, "select count(*) from shared_dkg_messages where kind='envelope'").Scan(&env) == nil)
	require(tx.QueryRow(ctx, "select count(*) from shared_key_generation_participants where provisioned_at is not null and envelope_ct is null").Scan(&participants) == nil)
	require(tx.QueryRow(ctx, "select count(*) from shared_wallet_member_device_keys").Scan(&history) == nil)
	require(tx.QueryRow(ctx, "select coalesce(sum(octet_length(payload)),0) from shared_dkg_messages").Scan(&n) == nil)
	fmt.Println("retained DKG payload bytes", n, "private envelopes", env, "provisioned without envelope", participants, "historical device keys", history)
	require(env == 0 && participants >= 3 && counts["proposal"] >= 2)
}
