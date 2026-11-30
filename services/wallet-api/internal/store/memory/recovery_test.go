package memory_test

import (
	"context"
	"path/filepath"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/qdwallet/wallet-api/internal/store"

	"github.com/qdwallet/wallet-api/internal/store/memory"
	"github.com/qdwallet/wallet-api/internal/store/storetest"
)

func TestRecoveryContract(t *testing.T) { storetest.Recovery(t, memory.New()) }

func TestRecoverySurvivesSnapshot(t *testing.T) {
	ctx := context.Background()
	st := memory.New()
	user := uuid.New()
	now := time.Now().UTC()
	if err := st.Recovery().CreateMethod(ctx, &store.RecoveryMethod{ID: uuid.New(), UserID: user, Kind: store.RecoverySeed, PublicKey: []byte("k"), CreatedAt: now}); err != nil {
		t.Fatal(err)
	}
	if err := st.Recovery().PutBundle(ctx, &store.RecoveryBundle{UserID: user, Version: 1, Nonce: make([]byte, 12), Ciphertext: []byte("c"), UpdatedAt: now}); err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(t.TempDir(), "snap.json")
	if _, err := st.Save(path, [32]byte{}); err != nil {
		t.Fatal(err)
	}
	loaded := memory.New()
	if ok, err := loaded.Load(path); err != nil || !ok {
		t.Fatalf("load: %v %v", ok, err)
	}
	if m, err := loaded.Recovery().GetLiveSeed(ctx, []byte("k")); err != nil || m.UserID != user {
		t.Fatalf("seed method lost: %v", err)
	}
	if b, err := loaded.Recovery().GetBundle(ctx, user); err != nil || string(b.Ciphertext) != "c" {
		t.Fatalf("bundle lost: %v", err)
	}
}
