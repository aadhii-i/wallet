# Recovery, multi-chain and Chamelo integration

Date: 3 December 2026. Integration branch: `codex/integrate-recovery-and-chamelo-20261203`.

## Sources and contribution boundaries

We combined our Chamelo and multi-chain branch at `18b9c9c` with upstream main at `93e5236`, including Adhil's account-recovery branch at `5391931`. Main is not changed by this integration record. A repository bundle of all existing refs was saved outside the repository before merging.

All fetched remote branch heads were already contained in one of these histories: main, account recovery, share backup and testnet beta, the native Hedera branch, post-merge stabilization, multi-chain integration and our Chamelo branch. Merging main therefore imports the new remote work without repeatedly merging superseded branches.

The older local Hedera reference branches contain seven historically distinct commits through `0b00bba`: transaction history, history hardening, its frontend, signing types, HBAR signing, transaction hardening and wiring. Their 24 feature paths exist in the modern combined implementation. They remain preserved as reference branches; merging their obsolete code directly would risk reverting newer security and ledger work.

Adhil's contribution remains attributed to him: recovery identity, OPAQUE password recovery, encrypted share and native-policy escrow, membership relinking and associated tests. Our contribution retains the multi-chain individual/native shared flows, network isolation, Bitcoin change/UTXO protections, Hedera ledger ownership checks and Chamelo presentation. This merge adds compatibility fixes, migration safety and regression evidence; it does not claim authorship of inherited work.

## Compatibility resolutions

The welcome screen keeps Chamelo, its mascot, accessible motion controls and individual/shared navigation. Password login is added beside create and phrase import. The optional username form and its warning remain: password recovery can restore the phrase and therefore carries comparable custody power. Password recovery remains disabled unless explicitly enabled by the operator.

The API retains both Hedera mainnet ownership verification and the recovery handler's origin checks. Shared wallets remain testnet restricted. Neither the native-chain quorum design nor Adhil's membership/signing protocol is redesigned by this merge.

The first shared-signing browser run reached confirmed payments but exceeded its incoming-history deadline while indexing at the public-provider background rate. The isolated local test node now uses 10 background requests per second, below the pool’s 50-per-second total allowance; production retains its existing limit. An initial overlarge test allowance exhausted local admission quota and was corrected rather than weakening the history assertions. The complete acceptance rerun passed, including incoming history. A separate outdated owner-setup text expectation was corrected without changing application behavior.

A confirmed interaction between the two branches blocked removal of a clean individual wallet: phrase import eagerly created an empty encrypted share store, and our conservative removal guard correctly treated its presence as protected data. Recovery now unlocks/creates shared storage lazily, only when a share or native-policy escrow needs it. Four targeted tests cover empty recovery, share plus policy restoration, policy-only restoration and failed unlocks. The removal guard itself is not weakened.

The gated HTTP test fixtures also needed explicit new-account registration after ADR 0025 removed implicit registration. We updated fixture setup, preserving the production account-resolution rule. The network-selector fixture now includes the already implemented individual Hedera mainnet entry.

The isolated normal-wallet fixture explicitly enables local networks at build time. Its assertions follow the compact header and collapsed technical details, while checking that a recovered network preference survives account changes and reloads.

Browser tests now accept both new-wallet completion and recovered-account completion. Tests that need unrelated accounts use separate fixture identities. Removal remains conservative: restoring membership or finding an encrypted backup does not by itself prove that replacement-device signing works. The original device is retained until recovery is verified.

## Database and design-record numbering

Main's `00018_account_recovery` is retained. Our address-network migration becomes `00019_address_network`. This preserves the meaning of upstream production history. ADR 0025 remains account recovery; Bitcoin readiness moves to ADR 0026, with links updated.

Fresh installs and databases with main's recovery migration 18 proceed to version 19. Tests cover a version-17 upgrade preserving fixture addresses, recovery tables, ledger-specific address uniqueness, a safe down/up cycle, and refusal of a downgrade that would collapse two Hedera ledger identities.

### Existing databases from the older address-network branch

A database where migration 18 means address networks but recovery tables are missing cannot be treated as upstream version 18. Startup now detects that state and stops before applying migrations. It does not alter migration history automatically.

Before deployment, back up the database and prove restoration on a separate database. Inspect its actual schema and applied-history records. On a disposable restored copy, reconcile the old address-network migration history with version 19 and apply the genuine recovery migration 18; verify all address records, recovery tables, constraints and application queries before an operator repeats a reviewed procedure on the deployment database. Do not run an unconditional history rewrite or skip recovery migration 18. This merge does not execute that production repair.

A database inherited from the much older shared-wallet build can also have an unrelated migration-2 collision; the original `INTEGRATION.md` remains historical evidence and is not a substitute for this upgrade check.

## Verification

All services below use disposable local stores/databases and synthetic fixture identities. Anvil is a local EVM. Bitcoin/Hedera browser fixtures simulate network responses; Bitcoin Core consensus tests run offline regtest. No public-network transaction was submitted.

| Check | Result and scope |
| --- | --- |
| Workspace unit suites | 740 passed across the final workspace/frontend runs, with 26 default environment/generation skips. The final frontend suite passed 285 cases; separate local runs below enable 23 of the default skipped cases. |
| Workspace types | All 12 tasks passed after dependency patches. |
| Production export | 20 routes passed after the recovery storage fix, with security headers retained. |
| Go tests | All packages passed with the race detector, a disposable PostgreSQL instance and OPAQUE/browser-library interoperability enabled. Go vet and Go vulnerability scan passed. |
| Migration regression | Genuine main recovery-18 upgrade, 17-to-19 upgrade, legacy-18 refusal, address preservation and safe downgrade/re-upgrade passed against private fixture databases. |
| Smart contracts | Eight on-chain verifier/account cases passed on disposable Anvil, including altered signatures, replay and reverted calls. |
| Bitcoin consensus | Ten cases passed across shared-quorum and Core regtest suites; this includes actual locally mined/spent SegWit/Taproot change. |
| EVM adapter | All 41 cases passed with local Anvil integration enabled. |
| HTTP shared-wallet integration | All eight shared-wallet cases passed after fixture registration updates: invitation/voting, key generation/rekey, networked signing, dropout/retry, execution and histories on local Anvil. A ninth read-only gas-service case passed against a separate local node (empty history). |
| Account recovery browser | Both cases passed again after the lazy-storage fix: password and phrase recovery join the same account, revoke old access as requested and enforce password lockout. |
| Shared-wallet browser | Three viewport mode-preservation cases and the five-participant backup/restore ceremony passed. Complete EVM acceptance passed again after dependency patches; it also exercises real native Bitcoin signing with simulated Bitcoin network data. |
| Shared Hedera browser | Creation, native quorum, Raccoon approval, transfer and migration review passed with a simulated Hedera network and real browser cryptography. |
| Individual Bitcoin browser | All 14 desktop/phone cases passed: SegWit/Taproot, both configured networks, interrupted submission, phrase-based change discovery and spending, and fail-closed receiving safeguards. Network responses are simulated. |
| Atomic Bitcoin browser storage | A separate real-browser case passed: two tabs cannot reserve the same fixture input, and a failed signing/storage callback rolls back. |
| Landing motion browser | All nine cases passed: reduced motion, mobile/data-saving fallbacks, WebGL failure, visibility pause/resume, cleanup, responsive layout and controls. |
| Recovered signer browser | Passed after the lazy-storage fix and corrected test pacing: the original device was closed, a new profile recovered the same group seat and Raccoon share, and participated in native Bitcoin signing and confirmed EVM execution, history and receipts. Bitcoin policy was created after recovery; this is not proof of recovery of an already active native policy. |
| Individual usability and network selection | All ten desktop/phone usability cases and both individual-network cases passed. These cover clean removal/restoration, protected shared/offline removal, payment review, network-specific receiving and Hedera account ownership isolation. |
| Normal wallet browser | All 16 distinct desktop/phone cases passed: 14 in the full run, then the two account-derivation/preference cases in targeted reruns after adapting to the simplified UI and recovery semantics. The final targeted run also repeated both create/send cases successfully. |
| Secrets and dependencies | Source snapshot and integration-history secret scans passed without findings. Production dependency audit: no critical/high/moderate findings; one existing low elliptic advisory remains documented below. |

**Browser total:** 60 distinct scenarios passed across the suites above and targeted reruns. Failed intermediate runs are described with their compatibility fixes; this total does not count repeated passes as new scenarios.

The default unit skip count is not a claim that those cases passed. Separate contract, Core regtest, EVM, HTTP and browser-storage runs enable 23 cases, for 763 distinct TypeScript unit/integration cases passed. Two live Hedera cases require separately authorized credentials/funding and were not run. The remaining skip is a Go-vector generation utility, not a completed verification. Public-provider history/connectivity journeys and optional visual-capture scripts are not new public-testnet evidence.

## Dependency review

The initial production dependency audit reported four advisories: critical cross-spawn, high ws, moderate Terser and low elliptic. Compatible overrides install cross-spawn 7.1.0, ws 8.23.0 and Terser 5.51.3. The repeated production audit reports zero critical, high or moderate findings and one low finding.

The Hedera SDK's ethers dependency still brings elliptic 6.6.1. [Its advisory](https://github.com/advisories/GHSA-848j-6mx2-7j84) lists no patched version. The advisory concerns ECDSA nonce handling. The repository already has a documented OSV exception expiring on 21 February 2027: ethers is used for ABI encoding, while wallet signing uses noble curves. We checked the installed SDK's ECDSA implementation and our EVM/native shared Hedera signing paths; they call noble curves. This is source-path evidence, not an independent audit. We retain the existing exception unchanged, add no new suppression, and keep the low finding visible in this record. Reassess on dependency changes or exception expiry.

Patch sources: [cross-spawn](https://github.com/advisories/GHSA-ghv9-86vm-4v8m), [ws](https://github.com/advisories/GHSA-37g9-w4hg-h9qr), [Terser](https://github.com/advisories/GHSA-6jpm-p5cq-9q44).

## Release limits

Automated regression evidence is not an independent security audit, a funded public-testnet demonstration or approval for real funds. OPAQUE implementation/wrapper review and the server-compromise password-guessing trade-off remain release gates. Recovery depends on enrolled identity and available, valid encrypted backups; a phrase does not mathematically regenerate independently generated Raccoon shares. Native Bitcoin and Hedera still enforce their native signatures, with Raccoon approvals off-chain. Shared EVM uses the existing contract verifier on supported testnets.

Physical-device UX/performance evaluation, deployment upgrade rehearsal, interrupted recovery/migration exercises and recovery of an already active native policy followed by signing remain important acceptance work. Older profiles that already contain empty shared-store metadata remain protected by the conservative removal guard; this merge does not silently delete existing records. Saved individual Bitcoin signed transaction bytes and pending-payment records need separate recovery/reconciliation; phrase discovery alone cannot recreate those records.

## Reproducing local checks

Use the frozen dependency lockfile. Browser tests use a production export with the test API origin and shared/local-network flags enabled. The shared configuration starts its own Sepolia-ID Anvil; the individual integration configuration starts a separate local-chain Anvil. Both refuse reuse of an existing test server. The recovered-signer case is selected with `QD_RECOVER_SIGNER=1`; reset that flag for ordinary signing acceptance.

Migration tests require a dedicated test PostgreSQL role with database-creation permission. Each scenario creates and removes its own UUID-named database. Never point this fixture at a production database service. The disposable local PostgreSQL instance was stopped after verification.

Public-provider connectivity/history tests and optional screenshot-generation scripts were not treated as successful funded journeys. They require their own environment and review.

## Main-branch decision

Keep this integration on its own branch until verification results and remaining release gates are reviewed. No main merge or public transaction is part of this work.
