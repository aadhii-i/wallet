# Visible Hedera account setup

Date: 3 December 2026.

## User-facing change

When the selected individual wallet account has no Hedera account linked on the selected ledger, Home now shows **Set up your Hedera account** with a **Create or link account** button. This opens the existing receiving/setup panel.

The panel presents **Create a new Hedera account** before the existing-account link form. Creation is no longer labelled only as an advanced option. Payer credentials remain hidden until the user opens that option. The account ID link option and public-key guidance remain available.

The prompt uses the selected HD account and ledger's existing address lookup. Linking a Mainnet account therefore does not mark Testnet as set up. Once a link exists for the selected account and ledger, the Home prompt disappears. Existing ownership/readiness checks still control receiving details.

## Security and contribution boundary

This is a discoverability change to our individual Hedera UI. It does not alter Adhil's shared-wallet design, cryptography, account derivation, ownership verification or transaction submission. Opening setup creates nothing on-chain. The existing funded-payer requirement, network-specific fee review, explicit approval checkbox and confirmation remain in force. No payer key is shown on Home.

## Validation

The production export/type check passed. All four targeted browser cases passed: the usability journey on desktop and phone, and the individual-network/ownership journey on desktop and phone. They verify opening setup from Home, keeping payer credentials collapsed until requested, hiding the Home prompt after linking, and showing setup for the other unlinked ledger. The same network journey verifies existing EVM receiving and rejects mismatched Hedera ownership. Fixtures intercept network responses; no public Hedera account creation or HBAR spending is part of this change.
