# QD-Wallet remaining work — 30 November 2026

This is a release checklist, not a claim of production certification. Individual
mainnet support is implemented; shared wallets remain on their approved testnets.
The [mainnet milestone](../changes/2026-11-30-individual-mainnet-support.md) separates
implementation, simulations and read-only public checks.

## 1. Verify funded blockchain journeys

Complete explicitly approved testnet sends through the frontend on each network.
Record transaction receipts and explorer evidence separately from automated tests.
For Bitcoin, verify receipt, fresh change, recovery in a second profile and
spending recovered change. For Hedera, verify creation/linking, funding, transfer
and indexed receipt recovery. EVM Sepolia success must not be used as proof that
Base, Arbitrum or Polygon work. Mainnet transfers require separate approval and
should follow successful testnet verification and security review.

Verify EVM history-provider configuration on every deployed network, L2 fee
quotes, stale quotes, provider limits and failure behavior. Verify Hedera fee caps
against current network fees. Public-read availability alone cannot satisfy this
milestone.

## 2. Complete shared-wallet release and recovery validation

Keep shared mainnet signing disabled. Exercise the approved two-group membership
migration through the complete browser journey, including partial confirmation,
participant interruption, old-epoch recovery and late Bitcoin deposits. Existing
worker and coordinator tests cover components but do not replace full public
testnet evidence.

Complete recovery after loss of a registered device identity. The encrypted
Raccoon share-file backup restores a share when its required device authorization
remains available; it does not yet solve complete device-loss authorization.
Retain native policy, transaction evidence and each required participant's backup.

## 3. Finish cryptographic research and independent review

Review trusted-dealer provisioning and plan distributed key generation where the
threat model requires it. Measure threshold signing across real devices, networks,
participant counts and interruptions. Independently review cryptographic code,
browser signing boundaries, password protection, backups and dependencies.

Document the enforcement boundary clearly: Bitcoin and Hedera enforce their native
classical signatures. The application additionally checks Raccoon approvals, but
a colluding native quorum can bypass that application gate. The EVM shared smart
account verifies Raccoon through its contract path; classical device authentication
and other deployment assumptions remain. Adding individual mainnets does not make
native Bitcoin, Hedera or EVM individual accounts post-quantum secure.

## 4. Harden operations and remaining Bitcoin recovery cases

Verify the deployed database connection and migration state, backups, restoration,
monitoring and secret configuration. The local launcher uses memory plus a local
snapshot; a hosted Render connection has not been verified here. Establish reliable
providers and history indexers before relying on public endpoints for a release.

Bitcoin follow-ups include unusual high-index/internal-only discovery, portable
recovery of unbroadcast signed personal payments, complete conflict/reorganization
handling, storage growth controls, coin selection controls and fee replacement or
child-pays-for-parent workflows. These require explicit designs and verification.

## 5. Complete product work

Run accessibility and usability checks on real phones and laptops, including slow
devices, offline behavior and interrupted signing. Prepare the Android packaging,
secure storage and application lifecycle design; responsive web screens alone are
not an Android release. Finish Monero's missing integration before advertising it
as a usable blockchain. Keep supervisor-facing contribution records tied to
implemented features and evidence, with credit for the existing shared-wallet work.

## Customer-review follow-up

The [30 November usability milestone](../changes/2026-11-30-wallet-usability-and-recovery-guards.md)
implements the phone payment-layout fixes, desktop overview, asset inspection,
guided activation, shared setup guidance and guarded removal/restoration.
These do not complete real-device accessibility/keyboard testing, Android release,
full device-loss recovery or independent security review. A safer external-payer
Hedera creation design remains separate from the advanced creation form.
