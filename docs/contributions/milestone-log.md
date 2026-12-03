# Contribution milestone log

## 26 November 2026 - Simplified shared-wallet experience

**Problem:** The shared page exposed three full blockchain implementations and
cryptographic setup information together, making routine wallet tasks difficult
to find.

**Delivered:** A short group overview, familiar asset names, Receive/Request
actions and separate asset, payment, activity, people and setup views. Optional
technical information is expandable. Safety comparisons, payment review and
recovery remain available. Task changes preserve mounted forms/signing state.

**Contribution boundary:** Our UI work preserves Adhil's authentication,
provisioning, Raccoon and EVM design, and the existing native-chain extensions.
There is no backend or cryptographic package change. Individual wallet pages,
state and send/receive implementations are unchanged.

**Validation:** 233 web unit tests passed with 3 skipped. Web type checking and
the production build passed for all 17 routes. A syntax-aware comparison found
54 signing, approval and account-action calls unchanged. Browser evidence is
recorded in the linked change record: 22 cases passed, including all 16 existing
individual-wallet checks, three responsive task/review cases and the EVM/Bitcoin,
five-participant and simulated Hedera acceptance scenarios. These are local tests.

**Limitations:** Balances and activity remain per asset; no combined valuation,
native post-quantum signature support, Android package or release certification
is introduced.

**Next:** Gather user feedback on routine tasks and continue the separately
documented public-network, recovery, accessibility and security release work.

**References:** [Implementation and evidence](../changes/2026-11-26-shared-wallet-usability.md).

## 26 November 2026 - Equal individual and shared wallet modes

**Problem:** Shared Wallet appeared as a secondary item within the individual
wallet's navigation rather than a distinct, equally visible wallet experience.

**Delivered:** Equal Individual Wallet and Shared Wallet choices; separate
shared navigation, group selection, request/receive entry points and contextual
device settings. Session-only navigation hints preserve the individual account
and network settings. Switching is disabled during an individual send.

**Contribution boundary:** Our presentation and navigation work reuses Adhil's
existing shared-wallet architecture and the native-chain extensions. No key
derivation, password storage, approval, Raccoon or native signing rules changed.

**Validation:** 229 web unit tests passed with 3 skipped. All 16 existing
individual browser cases passed across desktop and mobile; three new viewport
cases verified mode switching and preservation of individual state. The shared
three-profile signing, five-participant provisioning and simulated Hedera
regressions passed, bringing the local browser total to 22 passing cases.
Web type checking and the 17-route static build passed. These are local checks.

**Limitations:** Shared content still uses the existing detailed dashboard.
Navigation memory is session-only. Physical-device accessibility, Android
packaging and public-network verification are outside this milestone.

**Next:** Review the two-mode experience, then refine shared account/request
screens and the responsive visual design without altering signing behaviour.

**References:** [Implementation and evidence](../changes/2026-11-26-wallet-modes.md).

## 26 November 2026 - Native wallet recovery and coordinated group migration

**Problem:** Shared native accounts needed portable recovery and safe roster
changes. Editing application membership cannot revoke Bitcoin/Hedera keys.

**Delivered:** Bitcoin encrypted own-share recovery and saved-byte retry,
versioned fresh signing-session contributions, explicit signer selection and
exhaustion-safe change metadata. Added the approved two-group migration review,
quorum confirmations, native spending guard, nominated Bitcoin sweep evidence,
both-quorum Hedera key updates, persistent partial recovery and revised reviews.

**Contribution boundary:** Our native-chain integration and release hardening
reuse Adhil's authentication, identities, provisioning, Raccoon implementation
and EVM flow. The project owner approved this lifecycle extension. It introduces
no native MPC, DKG or post-quantum Bitcoin/Hedera consensus claim.

**Validation:** 533 default workspace tests passed with 26 skipped; twelve type
checks and the production build passed. Backend race/static checks and disposable
PostgreSQL persistence checks passed. Eight separately enabled Bitcoin Core
regtest tests passed, including migration sweep acceptance. Hedera's three-profile
simulated browser journey and migration-review tampering checks passed.

**Limitations:** No public-chain transaction was performed. A complete two-group
browser migration, archived/lost-device authorization recovery, independent
security review and measured operational performance remain release gates.

**Next:** Finish those release gates, then seek an explicitly authorized public
Testnet verification session before considering mainnet.

**References:** [Detailed implementation and evidence](../changes/2026-11-26-native-wallet-release-hardening.md),
[approved lifecycle](../adr/0024-native-shared-wallet-release-hardening.md).


## 26 November 2026 - Shared Hedera native custody and Raccoon approval

**Problem:** Hedera worked as a personal native HBAR wallet but lacked shared
native custody, joint policy verification and Raccoon-gated shared payments.

**Delivered:** Independent deterministic participant keys, native majority
threshold accounts, personal-payer account creation, full-key account linking,
shared receive and balances, reviewed HBAR proposals, Raccoon signing with fresh
signer contributions, native signature collection, receipts, history and explorer
links. Added reservations, saved-byte retries and encrypted per-device recovery.

**Contribution boundary:** Our Hedera extension reuses Adhil's authentication,
shared-account identities, provisioning and Raccoon engine. We preserved the
existing EVM and Bitcoin flows and the base membership lifecycle.

**Validation:** Cryptographic and SDK interoperability tests, worker authorization
and recovery tests, relay/device tests and disposable PostgreSQL migration tests.
The browser journey uses simulated Mirror/HAPI responses; public Testnet
consensus execution remains unverified. The completion evidence is in the record
below.

**Limitations:** Native signatures remain conventional. Mainnet, account-key
rotation, complete archived-epoch/device recovery and scheduled signing are
unfinished release work. Membership must remain fixed during funded testing.

**Next:** Review coordinated native key rotation before modifying the base
membership lifecycle, then explicitly authorized Testnet verification and
independent security/performance evaluation.

**References:** [Implementation and evidence](../changes/2026-11-26-shared-hedera.md),
[design and release boundaries](../adr/0023-shared-hedera-native-threshold-and-raccoon.md).

## 24 November 2026 - Shared Bitcoin quorum and Raccoon approval

**Problem:** The personal Bitcoin signing path did not provide shared native
custody or enforce Raccoon approval in the QD-Wallet signer.

**Delivered:** Separate deterministic native keys and majority P2WSH multisignature;
proved enrollment and policy comparison; Bitcoin-specific Raccoon commitments,
networked signing rounds, locally verified approvals, native signatures and
explicit submission. Added device-bound public-message persistence, permanent
session burn records and encrypted retention of pinned-policy shares.

**Contribution boundary:** Our Bitcoin extension reuses Adhil's Raccoon engine,
share provisioning, encrypted storage and shared-account identities. The EVM
protocol is preserved; its session burn storage is tightened atomically across
tabs. We do not attribute inherited cryptographic work to this extension.

**Validation:** Focused cryptographic/native signing tests, Bitcoin Core regtest
payment and restored-change spending, relay and disposable PostgreSQL race tests,
and a three-device browser signing journey. Bitcoin browser network data are
simulated; native consensus is checked separately using local Bitcoin Core.
The existing shared Ethereum browser journey also passed on local Anvil.

**Limitations:** Research preview with mainnet disabled. Bitcoin cannot enforce
Raccoon on-chain. Trusted-dealer provisioning remains. Policy/share recovery,
membership migration, alternate signer selection and proposal recovery need
further work before release. No public-network transaction is claimed.

**Next:** Recovery and adversarial review, explicitly authorized Testnet4 testing,
and performance evaluation.

**References:** [Implementation and evidence](../changes/2026-11-24-shared-bitcoin-raccoon.md),
[approved design and limits](../adr/0022-shared-bitcoin-native-multisig-and-raccoon.md).

## 24 November 2026 - Bitcoin change and UTXO hardening

**Problem:** Reused change addresses and single-address reads prevented a proper
multi-address Bitcoin workflow. Spending required stronger previous-output and
review verification.

**Delivered:** Internal change derivation without changing legacy receive
addresses; discovery, balances/history and signing across owned internal keys;
raw previous-output checks, atomic input reservations and persisted signed
payments, and explicit retry controls.

**Contribution boundary:** Our Bitcoin follow-up. Adhil's shared-wallet design
and Threshold Raccoon implementation are preserved. A separate Bitcoin Raccoon
approval proposal was prepared at this milestone; the later shared Bitcoin
entry above records its separately approved implementation.

**Validation:** New security/discovery tests, real Chromium cross-tab storage
checks, and SegWit/Taproot Bitcoin Core regtest payment/change-spend tests passed.
See the detailed change record for validation scope.

**Limitations:** Provider-dependent chain status, browser-local coordination,
bounded recovery and unfinished release controls remain. No public Testnet4
payment or independent security audit is claimed.

**Next:** Review the Raccoon custody proposal and complete public-network and
release security evaluation.

**References:** [Change record](../changes/2026-11-24-bitcoin-change-security.md),
[approved address design](../adr/0021-bitcoin-change-recovery-and-utxo-validation.md),
[Raccoon proposal](../architecture/bitcoin-raccoon-approval-proposal.md).

## 24 November 2026 - Main integration and reliability

**Problem:** Our older multi-chain workspace and the newer shared-wallet baseline
needed to be reconciled without dropping either contribution.

**Delivered:** Combined the existing work, retained the newer stabilization and
security changes, preserved both histories, corrected RPC read handling, and
added chain-specific shared-wallet funding estimates and native currency labels.

**Contribution boundary:** Our integration and fixes build on Adhil's existing
shared-wallet protocol, provisioning, signing, contracts, and stabilization.
No redesign of that architecture was introduced.

**Validation:** Type checking, production build, backend static analysis, and
automated tests passed. The pre-push TypeScript run passed 481 tests with 20
skipped; the backend race-detector run passed.
The separately enabled smart-account suite passed nine tests, with only its
vector-generation utility skipped. Earlier local browser and
database results are identified separately in the evidence record.

**Limitations:** Public-chain transfers were not performed for this milestone.
Trusted-dealer provisioning remains. This is not a security audit or a production
release certification.

**Next:** Public-testnet journeys, threshold failure handling, cryptographic
review, and performance evaluation.

**References:** [Evidence record](evidence-2026-11-24.md),
[integration checkpoint](../changes/2026-11-24-main-integration.md).

## 27 November 2026 - Bitcoin network readiness

**Problem:** Mainnet selection could expose a receiving address without a
configured mainnet service. Missing live fees and shallow confirmation handling
also prevented a reliable readiness assessment.

**Delivered:** Separate mainnet/Testnet4 upstreams, genesis checks, blocked
receiving for unavailable setups, current fee enforcement and network-specific
confirmation tracking. Recovery browser coverage now includes both address
types, an empty profile, interrupted submission and spending recovered change.

**Contribution boundary:** Our follow-up to the individual Bitcoin integration.
Adhil's shared-wallet custody and Raccoon design remain unchanged. Shared Bitcoin
continues to require Testnet4.

**Validation:** 555 workspace tests passed with 26 skipped using bounded
concurrency and a twenty-second test budget; forty Bitcoin tests passed with
Bitcoin Core regtest enabled; fourteen Bitcoin browser cases, type checks,
four shared-wallet regression cases, production build and backend checks passed.
Public network checks were read-only.

**Limitations:** Public-chain payment evidence, independent security review,
advanced recovery, conflict/reorganization handling and fee replacement remain
pending. Native Bitcoin signatures are not post-quantum secure.

**Next:** An explicitly approved funded Testnet4 receive/send/change/restore
journey before considering real-fund use.

**References:** [Change record](../changes/2026-11-27-bitcoin-readiness.md),
[design decision](../adr/0026-bitcoin-network-readiness.md).

## 30 November 2026 - Integration of Adhil's share backup and testnet beta work

**Problem:** Adhil's new branch needed to be combined with our uncommitted
Bitcoin readiness work without losing either contribution.

**Delivered:** Integrated all five incoming commits through `da263dc` from
`feat/share-backup-and-testnet-beta`. These add encrypted participant-share
keyfiles, testnet-only production relayer configuration, single-origin web/API
serving, explicit history-provider failures and test tooling improvements.
Resolved the overlapping configuration block by retaining both web serving
and our separate Bitcoin network upstreams. Preserved the local Bitcoin work.

**Contribution boundary:** Adhil implemented the incoming features. Our work at
this checkpoint is integration, conflict resolution and combined validation;
it does not reattribute his backup or deployment implementation to us.

**Validation:** 570 workspace tests passed with 26 skipped, using bounded
concurrency and a twenty-second test budget. All twelve type-check tasks, the
seventeen-route production build, backend tests, race checks and static analysis
passed. Browser checks passed for three-device shared Bitcoin signing and
five-participant provisioning with automatic backup, separate-password export,
wrong-password rejection and share restoration after deleting the share store.
Bitcoin chain responses were simulated; no public funds were used.

**Limitations:** Share-file recovery currently requires the participant's
registered device identity to remain available. It does not replace native
Bitcoin/Hedera policy-and-transaction backups or complete device-loss recovery.
No hosted deployment, public transaction, new commit or push was performed.

**Next:** Complete authorized public Testnet verification and remaining device
authorization recovery, security review and operational release gates.

## 30 November 2026 — Individual mainnet support

**Problem:** Individual mainnet availability depended on missing operator settings,
and Hedera's personal flows assumed Testnet, including account-link storage.

**Delivered:** Added the approved individual mainnet provider profile for Ethereum,
Base, Arbitrum One, Polygon PoS, Bitcoin and Hedera. Added ledger-scoped Hedera
registration and recovery metadata, mainnet read/send/create routing, exact tinybar
reads, worker transaction validation and network-bound confirmation. Kept shared
mainnet restrictions in place. Added the
[implementation record](../changes/2026-11-30-individual-mainnet-support.md) and
[current release checklist](../operations/wallet-release-checklist.md).

**Contribution boundary:** The EVM and Bitcoin network descriptors and adapters,
Adhil's shared-wallet architecture and existing Raccoon work were inherited.
This milestone extends individual-network availability and the missing personal
Hedera mainnet path; it does not change shared custody or claim native post-quantum
transactions.

**Validation:** Workspace tests, type checks and production build; backend tests,
race checks and static analysis; disposable PostgreSQL migration through version
18 and cross-ledger registrations; simulated desktop/mobile network selection and
Hedera link isolation. Read-only public providers returned the expected EVM chain
IDs and live data; Hedera mirror and both Bitcoin network readiness probes replied.
Public transaction execution was not performed.

**Limitations:** Public provider availability is not a guarantee. EVM history needs
its own configured provider. Shared wallets stay testnet-only; funded transaction
verification, full device-loss recovery, independent security review and deployment
validation remain release gates. Native individual signatures remain classical.

**Next:** Complete approved funded testnet workflows and the documented recovery,
security and operational release checks before mainnet transaction verification.

## 30 November 2026 — Wallet usability and recovery safeguards

**Problem:** Customer review found covered phone confirmation controls, unsafe
recovery wording before removal, confusing asset/payment navigation and technical
setup controls exposed as ordinary tasks.

**Delivered:** Focused payment screens, a wider desktop home, network-scoped
balance labels, asset details/search, guided Hedera linking with an advanced
reviewed creation path, clearer shared payment labels and a setup checklist.
Added membership and local-record checks before removal, plus an independent
worker refusal to erase protected signing evidence. See the
[implementation and limitations](../changes/2026-11-30-wallet-usability-and-recovery-guards.md).

**Contribution boundary:** This extends the existing individual and shared UI.
It preserves Adhil's membership, Raccoon provisioning and signing architecture,
and the native chain custody and testnet guards. It does not claim to solve
complete device-loss authorization or provide a new external-payer custody model.

**Validation:** 603 workspace tests passed with 26 skipped; all twelve type-check
tasks and the seventeen-route build passed. Browser verification passed across
32 scenarios, including phone/laptop removal and restoration, Bitcoin recovery,
mainnet selection, three screen sizes for wallet-mode state preservation, and
shared Bitcoin, Hedera and EVM signing. Chain responses were simulated for the
native chains; EVM execution used isolated local Anvil. A changed-file secret scan
passed. Blockchain regression evidence is recorded with the implementation.
No public transaction was submitted.

**Limitations:** Shared or retained Bitcoin signing records conservatively block
removal. The advanced Hedera separate-payer creation path still accepts an external
payer key. Independent security review, public testnet journeys and Android device
validation remain separate release work.

**Next:** Complete the remaining recovery and release verification gates, then
validate the simplified journeys with representative users on real devices.

### 2026-11-30 — Chamelo identity and responsive welcome

**Problem:** We needed a more recognisable introduction based on the owner's
chameleon-themed reference, with a calmer palette than its vivid neon colours.

**Delivered:** Chamelo display branding, an original chameleon mark, muted jade
and lavender styling, laptop/phone illustrations, responsive navigation and
working links into the existing create and recovery flows. Existing users can
preview the introduction from unlock without deleting or unlocking their vault.

**Contribution boundary:** Presentation and branding build on the team's existing
wallet flows. Account derivation, storage formats and Adhil's shared-signing and
membership design remain unchanged.

**Validation:** 267 frontend tests passed, 3 existing skips; all 13 receipt tests
passed after branding updates. Type checking, the 18-route build and browser
checks at five widths passed, including locked-wallet return and onboarding
links. No public transaction was submitted.

**Limitations:** Responsive browser verification does not establish native Android
support or production security. Shared recovery and live-network release gates
remain open. See the [implementation record](../changes/2026-11-30-chamelo-welcome.md).

**Next:** Review the presentation on real devices and continue the separate
recovery and security release work.

### 2026-11-30 — Optional 3D and scroll presentation

**Problem:** We wanted a more expressive introduction while keeping phones,
reduced-motion users and wallet approvals usable without an animation runtime.

**Delivered:** A lazy procedural Three.js scene, orbiting chain marks, reusable
tilt cards, once-only reveals, scroll parallax, a pinned signing explanation,
and an interactive sample dashboard. Public landing exits use a short fade,
scale and blur; application screens stay outside that presence tree.

**Contribution boundary:** This presentation extends the team's existing wallet
and signing flows. It introduces no custody, key-derivation or membership changes.
Sample dashboard values are synthetic. No chameleon GLB model is supplied.

**Validation:** 276 frontend tests passed, with 3 existing skips; all 8 isolated
motion browser scenarios, type checking and the 18-route production export passed.
An existing-vault regression at five widths also passed. Checks cover static
fallbacks, WebGL recovery, render-loop
pausing, pin cleanup, tab interaction and live preference changes. Exact results
and the cryptographic-test timeout rerun are in the
[implementation record](../changes/2026-11-30-chamelo-motion.md).

**Limitations:** Device hints cannot detect every low-power setting. Native
Android, physical-device battery/thermal evaluation and independent security
review remain separate work. No public transaction was submitted.

**Next:** Review the motion on representative physical devices and add a reviewed
local chameleon model only when the asset is available.

### 2026-12-01 — Compact motion and scene layout correction

**Problem:** The orbit crowded the hero mascot, and the original viewport rule
disabled all animation in the owner's 504px desktop panel.

**Delivered:** A separate, bounded Security scene; lightweight preview motion and
entrances in compact views; and an accessible page-level play/pause control.
Reduced-motion and data-saving preferences continue to take priority.

**Contribution boundary:** Presentation only; no signing, account or membership
protocol change. The approved mascot/logo and wallet flows are retained.

**Validation:** 281 frontend tests passed, with 3 existing skips; all 9 motion
browser scenarios and the production/type checks passed. Six viewport widths
had no document overflow. The actual browser panel showed changing preview
position with motion enabled. The 504px regression also checks pause/resume and
the separate scene placement.

**Limitations:** Heavy WebGL remains a supported-desktop enhancement. No native
chameleon model or live transaction evidence is added by this correction.

**Next:** Gather feedback on the corrected composition and motion in real use.

### 2026-12-03 — Recovery and Chamelo integration candidate

**Problem:** Adhil's account recovery and our multi-chain/Chamelo work had developed on separate histories, including a migration-number collision.

**Delivered:** An isolated integration branch combining both histories, preserved recovery/login flows and presentation, distinct recovery/address migrations, and a fail-closed check for the incompatible older database layout.

**Contribution boundary:** Adhil's recovery/signing work and our native-chain/UI contributions retain their existing attribution. The merge resolves compatibility; it does not replace the approved custody design.

**Validation:** See the [integration record](../changes/2026-12-03-recovery-chamelo-integration.md) for completed suites and their exact scope. Local/simulated chain evidence is distinguished from public testnet evidence.

**Limitations:** Independent security review, deployment migration rehearsal and funded acceptance remain release gates. Main is unchanged during this verification.

**Next:** Review this integration candidate and its evidence before authorizing a main merge.

### 2026-12-03 — Visible Hedera setup for unlinked individual accounts

**Problem:** Account creation was difficult to discover inside an advanced section of Receive.

**Delivered:** A conditional Home setup prompt and a first-position account-creation option, alongside existing-account linking.

**Contribution boundary:** Individual wallet presentation only; existing signing, payer approval, ownership and shared-wallet protocols are unchanged.

**Validation:** See the [Hedera setup change record](../changes/2026-12-03-hedera-setup-entry.md) for build and phone/desktop checks.

**Limitations:** Creating an account still needs an external funded payer and explicit approval. Automated UI fixtures do not establish live account-creation results.

**Next:** Review the new setup entry on the local preview before any explicitly authorized live creation test.

## Entry format for subsequent milestones

Use a dated heading and the same six fields: Problem, Delivered, Contribution
boundary, Validation, Limitations, and Next. Include references to evidence.
Distinguish implementation completion from local simulation and public-network
verification. Do not attribute inherited work solely to the person who merged it.
