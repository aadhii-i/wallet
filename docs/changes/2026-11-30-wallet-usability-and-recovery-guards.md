# Wallet usability and recovery safeguards — 30 November 2026

## Purpose and scope

We addressed the problems found while reviewing the wallet as a new customer on
laptop and phone layouts. This milestone changes presentation, navigation and
removal safeguards. It preserves the existing account derivation, transaction
signing, native custody, Raccoon ceremonies, membership migration and shared
testnet restrictions. No public transaction was requested for this work.

## Interface improvements

Payment pages now hide the normal navigation, so the phone navigation cannot
cover confirmation controls. The EVM review actions have a sticky footer with
space for the device safe area. Switching wallet type remains disabled during a
send. Recipient, amount, network, fee, risk acknowledgements and signing checks
retain their existing meaning.

The laptop home page uses separate balance, asset-preview and recent-activity
panels. Phone screens retain a single column. Balances are explicitly labelled
with the selected network, and the block height is no longer part of the main
balance display. Missing Hedera account activation is shown as setup needed.

Selecting an asset now opens its balance and activity details. Sending requires
a separate Send action. The Assets page provides search and an option to show
zero balances, while Home provides a shorter overview. Unavailable Swap, Bridge
and Web3 actions no longer occupy the main navigation. Security is directly
available in individual-wallet mobile navigation and from Settings in either
wallet mode.

The welcome screen describes the six supported blockchain networks.
Settings groups custom EVM connections under an advanced section; Bitcoin and
Hedera have informational managed-connection rows rather than nonfunctional
custom-RPC buttons. Provider configuration instructions are no longer shown to
ordinary wallet users. Shared EVM fee-service information appears in shared mode.
History failures are distinguished from an empty transaction history.

## Hedera receiving and activation

Linking a matching Hedera account is the default guided path. The account ID field
is labelled, the ownership requirement is explained, and public-key creation
instructions are available on demand. No private key is needed to link an account.

The existing separate-payer creation path remains available under an explicit
advanced disclosure. It explains what the payer key authorizes, masks that key,
requires review of the network, payer, fee cap and initial funding, and requires
an acknowledgement before creation. Closing the sheet or the advanced disclosure
clears the entered payer key. Both ledgers use the dedicated reviewed HBAR send
flow after account creation.

This is a UI improvement to the existing creation mechanism. It does not replace
the separate payer with a new custody service or claim that JavaScript can erase
all temporary key copies. A design that signs with an already linked payer
without accepting an external payer key remains a separate future improvement.

## Shared-wallet guidance

“Send with approvals” and “Propose payment” describe payments leaving the shared
wallet. A setup checklist links to group membership, signing security, spending
accounts and per-network receiving activation. It reports the current EVM approval
policy and does not change any quorum. Key-generation explanations remain
available under signing-security details. Panels stay mounted when navigating,
preserving pending reviews and signing work.

## Removal safeguards and deliberate limits

Removing this browser's wallet deletes more than a recovery phrase-derived key.
The warning now explicitly covers saved transactions and device identity, and
explains that shared signing needs additional recovery material.

Both the unlocked removal screen and locked-wallet phrase-restoration screen
use the same safeguards. Before allowing removal, the UI checks server membership
and local recovery records. It repeats those checks immediately before deletion. A failed check is
not treated as an empty wallet. The checks read only non-secret record metadata
and can run while the wallet is locked; they do not reveal a recovery phrase or a signing key. The signing worker
independently refuses to clear protected local records, and device identity is not revoked before that worker
check succeeds. A clean individual wallet still requires the recovery
acknowledgement and the typed removal confirmation.

Shared membership, retained shared records and saved Bitcoin payment records
block the normal removal action. This is intentionally conservative: current
device-loss authorization recovery and portable personal Bitcoin transaction
recovery are incomplete. Even a confirmed Bitcoin payment may leave retained
records, and the guard does not assume that those records can safely be deleted.
It does not offer a bypass or claim that a share backup alone solves device loss.
It cannot prevent a user from clearing browser storage outside the application.

## Validation

The workspace suite passed 603 tests, with 26 skipped. All twelve type-check
tasks and the seventeen-route production build passed. Sixteen focused removal
safety tests cover known and unknown stored record shapes and unavailable checks.

Browser results passed across 32 scenarios: ten usability/removal/restoration
checks, two individual mainnet-selection checks, fourteen Bitcoin payment/change
and recovery checks, three wallet-mode/state-preservation checks (including a
320-pixel phone layout), and three independent shared-signing journeys. The latter
cover Bitcoin native signatures plus Raccoon approvals, Hedera creation and native
HBAR signing, and EVM Raccoon contract execution and history on an isolated Anvil
chain. Bitcoin and Hedera chain responses are simulated. A changed-file secret
scan also passed.

The verification record distinguishes automated fixtures from public transactions.
Checks cover phone confirmation hit targets, asset inspection before sending,
Hedera advanced-form visibility, shared setup, blocked removal after membership
or a storage/provider failure, direct worker refusal to erase protected records,
and successful removal of a clean disposable individual wallet. Existing shared
and individual blockchain tests are retained, with selectors updated for the new
visible labels. Tests use isolated stores and public development fixtures.

No public-network payments, real-user credentials, public deployment, commit or
push are part of this milestone. These usability checks are not an independent
security audit or a real Android-device validation.
