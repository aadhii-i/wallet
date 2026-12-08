package sharedwallet

import (
	"context"
	"errors"
	"fmt"

	"github.com/qdwallet/wallet-api/internal/store"
)

// Upgrading an active dealer-made key to a DKG key (ADR 0027).
//
// QdAccount addresses are derived from the key and the contract cannot change
// its key, so a new key means new account addresses, and each device replaces
// its old share with the new one. Funds left at the old addresses would be
// stranded. The upgrade is therefore refused unless:
//   - the active key was made by a trusted dealer (a DKG key needs no upgrade);
//   - no native Bitcoin/Hedera custody depends on the key;
//   - no payment request is open (it would be superseded by the new key);
//   - every account address of the active key holds no ETH on any chain this
//     server can read. The check runs again just before the new key is handed
//     to the participants, so funds sent meanwhile also stop the upgrade.
// The old key stays the wallet's key until the new one completes, but a
// member who already stored the new share can no longer sign with the old
// one, and open payment requests are superseded at completion.

var (
	ErrUpgradeNotNeeded  = errors.New("sharedwallet: the active key was already made by distributed key generation")
	ErrUpgradeOpenWork   = errors.New("sharedwallet: finish or reject the open payment requests before replacing the key")
	ErrUpgradeFunded     = errors.New("sharedwallet: move all funds out of the shared accounts before replacing the key")
	ErrUpgradeFundsCheck = errors.New("sharedwallet: this server cannot check the shared accounts' balances, so it cannot replace the key safely")
)

// AccountFunds reports which addresses hold a nonzero balance on any chain the
// server can read (implemented by Relayer). An error means it could not tell.
type AccountFunds interface {
	FundedAddresses(ctx context.Context, addresses []string) ([]string, error)
}

// WithAccountFunds sets the balance checker used before replacing a key.
func (s *Service) WithAccountFunds(f AccountFunds) *Service {
	s.funds = f
	return s
}

// activeAccountAddresses lists the QdAccount addresses registered under the wallet's active key.
func (s *Service) activeAccountAddresses(ctx context.Context, w *store.SharedWallet) ([]string, error) {
	accounts, err := s.store.SharedWallets().ListAccounts(ctx, w.ID)
	if err != nil {
		return nil, err
	}
	var out []string
	for _, k := range s.accountKeys(ctx, w, accounts) {
		out = append(out, k.Address)
	}
	return out, nil
}

func (s *Service) checkAccountsEmpty(ctx context.Context, w *store.SharedWallet) error {
	addrs, err := s.activeAccountAddresses(ctx, w)
	if err != nil {
		return err
	}
	if len(addrs) == 0 {
		return nil // no account address exists yet: nothing can be stranded
	}
	if s.funds == nil {
		return ErrUpgradeFundsCheck
	}
	funded, err := s.funds.FundedAddresses(ctx, addrs)
	if err != nil {
		return fmt.Errorf("%w: %v", ErrUpgradeFundsCheck, err)
	}
	if len(funded) > 0 {
		return fmt.Errorf("%w (%d account(s) still hold ETH)", ErrUpgradeFunded, len(funded))
	}
	return nil
}

// checkUpgrade decides whether the wallet's active key may be replaced by a DKG key.
func (s *Service) checkUpgrade(ctx context.Context, w *store.SharedWallet) error {
	if w.KeyStatus != store.KeyActive || w.KeyGenerationID == nil {
		return ErrAlreadyInitialized
	}
	active, _, err := s.store.SharedWallets().GetKeyGeneration(ctx, *w.KeyGenerationID)
	if err != nil {
		return err
	}
	if active.Mode == store.KeygenModeDKG {
		return ErrUpgradeNotNeeded
	}
	if w.NativeCustodyLocked {
		return store.ErrNativeMigrationRequired
	}
	proposals, err := s.store.SharedWallets().ListProposals(ctx, w.ID)
	if err != nil {
		return err
	}
	for _, p := range proposals {
		if p.Status == store.ProposalPending || p.Status == store.ProposalApproved {
			return ErrUpgradeOpenWork
		}
	}
	return s.checkAccountsEmpty(ctx, w)
}
