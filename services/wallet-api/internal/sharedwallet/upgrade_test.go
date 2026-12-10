package sharedwallet

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/qdwallet/wallet-api/internal/store"
)

type fakeFunds struct {
	funded []string
	err    error
	calls  int
}

func (f *fakeFunds) FundedAddresses(_ context.Context, addrs []string) ([]string, error) {
	f.calls++
	return f.funded, f.err
}

// ADR 0027: replacing an active dealer-made key with a DKG key.
func TestUpgradeDealerKeyToDKG(t *testing.T) {
	e := newEnv(t)
	wid, users := e.wallet(2)
	owner := users[0]
	active, fp := e.fullCeremony(wid, users)
	if e.keyStatus(owner, wid) != "initialized" {
		t.Fatal("dealer key not active")
	}

	// Only a DKG ceremony may replace an active key, and only where DKG is enabled.
	wantErr(t, errOf(e.svc.StartKeyGenerationMode(ctx, owner.p, wid, store.KeygenModeDealer)), ErrAlreadyInitialized)
	wantErr(t, errOf(e.svc.StartKeyGenerationMode(ctx, owner.p, wid, store.KeygenModeDKG)), ErrDkgDisabled)
	e.svc.WithDKG(true)
	wantErr(t, errOf(e.svc.StartKeyGenerationMode(ctx, users[1].p, wid, store.KeygenModeDKG)), ErrForbidden)

	// An account with an address under the active key: its balance must be checkable and zero.
	acct := e.account(wid, owner, "Treasury")
	const addr = "0x00000000000000000000000000000000000000aa"
	if _, err := e.st.SharedWallets().PutAccountKey(ctx, &store.AccountKey{AccountID: acct.ID, WalletID: wid, KeygenID: active.KG.ID,
		DerivationIndex: acct.DerivationIndex, PublicKey: fakePublicKey(t), PublicKeyHash: make([]byte, 32), Address: addr, CreatedAt: time.Now()},
		store.AccountKeyAttestation{MemberID: e.me(owner, wid).ID, Signature: []byte("test attestation"), At: time.Now()}); err != nil {
		t.Fatal(err)
	}
	wantErr(t, errOf(e.svc.StartKeyGenerationMode(ctx, owner.p, wid, store.KeygenModeDKG)), ErrUpgradeFundsCheck)
	funds := &fakeFunds{funded: []string{addr}}
	e.svc.WithAccountFunds(funds)
	wantErr(t, errOf(e.svc.StartKeyGenerationMode(ctx, owner.p, wid, store.KeygenModeDKG)), ErrUpgradeFunded)
	funds.funded, funds.err = nil, errors.New("rpc down")
	wantErr(t, errOf(e.svc.StartKeyGenerationMode(ctx, owner.p, wid, store.KeygenModeDKG)), ErrUpgradeFundsCheck)
	funds.err = nil

	// An open payment request blocks it too.
	prop := e.propose(wid, owner, acct.ID)
	wantErr(t, errOf(e.svc.StartKeyGenerationMode(ctx, owner.p, wid, store.KeygenModeDKG)), ErrUpgradeOpenWork)
	e.ok(e.vote(owner, prop, store.VoteReject))
	e.ok(e.vote(users[1], prop, store.VoteReject))

	up, err := e.svc.StartKeyGenerationMode(ctx, owner.p, wid, store.KeygenModeDKG)
	if err != nil {
		t.Fatal(err)
	}
	if up.KG.ReplacesKeygenID == nil || *up.KG.ReplacesKeygenID != active.KG.ID || up.KG.Mode != store.KeygenModeDKG {
		t.Fatalf("upgrade ceremony %+v", up.KG)
	}
	// The old key stays active and usable while the new one is made.
	v := must(e.svc.GetWallet(ctx, owner.p, wid))
	if v.Wallet.KeyStatus != store.KeyActive || *v.Wallet.KeyGenerationID != active.KG.ID || v.ActiveKeyMode != store.KeygenModeDealer {
		t.Fatalf("wallet during upgrade: %+v mode %s", v.Wallet, v.ActiveKeyMode)
	}
	j := keyJSON(v)
	if j["upgrading"] != true || j["activeKeyMode"] != "dealer" || j["status"] != "initialized" {
		t.Fatalf("key json %+v", j)
	}
	wantErr(t, errOf(e.svc.StartKeyGenerationMode(ctx, owner.p, wid, store.KeygenModeDKG)), ErrKeygenInProgress)
	_ = fp
}
