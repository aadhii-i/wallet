package postgres_test

import (
	"github.com/google/uuid"
	"github.com/qdwallet/wallet-api/internal/store"
	"testing"
	"time"
)

func TestRotationRollbackAfterRecordWrite(t *testing.T) {
	st := testStore(t)
	r := st.Recovery()
	id := uuid.New()
	ctx := t.Context()
	now := time.Now().UTC()
	if err := st.Users().Create(ctx, &store.User{ID: id, Status: store.UserActive, CreatedAt: now}); err != nil {
		t.Fatal(err)
	}
	rec := &store.OpaqueRecord{UserID: id, Username: id.String()[:18], Record: []byte{1}, CreatedAt: now, UpdatedAt: now}
	b := &store.RecoveryBundle{UserID: id, Version: 1, Nonce: make([]byte, 12), Ciphertext: []byte{1}, UpdatedAt: now}
	if _, err := r.SetPasswordRecovery(ctx, id, rec, b, now); err != nil {
		t.Fatal(err)
	}
	rec.Record = []byte{2}
	b.Nonce = []byte{1} // SQL CHECK fails after credential upsert
	b.Ciphertext = []byte{2}
	if _, err := r.SetPasswordRecovery(ctx, id, rec, b, now); err == nil {
		t.Fatal("expected constraint failure")
	}
	old, err := r.GetOpaqueRecordByUser(ctx, id)
	if err != nil || old.Record[0] != 1 {
		t.Fatal("partial credential commit")
	}
	previous, err := r.GetBundle(ctx, id)
	if err != nil || previous.Ciphertext[0] != 1 {
		t.Fatal("partial bundle commit")
	}
}
