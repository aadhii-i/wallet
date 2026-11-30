package postgres_test

import (
	"context"
	"github.com/google/uuid"
	"github.com/qdwallet/wallet-api/internal/store"
	"testing"
	"time"
)

func TestPostgresHederaAccountNumbersAreLedgerScoped(t *testing.T) {
	st := testStore(t)
	ctx := context.Background()
	user := uuid.New()
	wallet := uuid.New()
	account := uuid.New()
	now := time.Now().UTC()
	if err := st.Users().Create(ctx, &store.User{ID: user, Status: store.UserActive, CreatedAt: now}); err != nil {
		t.Fatal(err)
	}
	if err := st.Wallets().Create(ctx, &store.Wallet{ID: wallet, UserID: user, DefaultSigningMode: store.SigningHD, CreatedAt: now}); err != nil {
		t.Fatal(err)
	}
	if err := st.Accounts().Create(ctx, &store.Account{ID: account, WalletID: wallet, UserID: user, SigningMode: store.SigningHD, CreatedAt: now}); err != nil {
		t.Fatal(err)
	}
	for _, network := range []string{"testnet", "mainnet"} {
		if err := st.Addresses().Create(ctx, &store.Address{ID: uuid.New(), AccountID: account, NetworkFamily: store.FamilyHedera, Network: network, Address: "0.0.123", CreatedAt: now}); err != nil {
			t.Fatal(err)
		}
	}
	addresses, err := st.Addresses().ListByAccount(ctx, user, account)
	if err != nil || len(addresses) != 2 || addresses[0].Network == addresses[1].Network {
		t.Fatal("ledger metadata lost", err)
	}
}
