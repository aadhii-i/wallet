# Adhil's DKG integrated with the preserved wallet baseline

Date: 8 December 2026.

## Scope and attribution

The project owner selected Adhil's implementation for continued integration.
We combined `feat/dkg-raccoon` at
`dab01260bb3db7ba30cbbe04264dca44156a619c` with our isolated
`codex/pq-release-20261207` worktree, based on checkpoint
`26a8208eeda2f93f6d5897c79651c24cb7da8442`.

Adhil Rahiman M authored the eight incoming commits: cryptographic DKG rounds,
encrypted participant state and delivery, backend/store/migration support,
client orchestration, browser-worker/UI integration and their tests. His commits
and protocol decisions are retained. A three-way local merge applied without
conflicts; we did not replace our tree with his branch snapshot. No commit,
push, deployment or remote infrastructure change was performed for integration.
The merge remains uncommitted for review.

## Preserved work

Our exact BigInt signature-norm predicate, pinned integer bound, TypeScript/Go
boundary fixtures and regression tests remain present. The on-chain test file
contains both our exact-bound assertion and his new DKG-signature check.
Signing algorithms, existing deterministic derivation, deployed contract
artifacts, native Bitcoin/Hedera custody policies and individual-wallet logic
were not redesigned for this integration. Dependency manifests and the pnpm
lockfile are unchanged.

The 12 Phase 2 specification documents remain the unchanged assessment of the
pre-DKG checkpoint. Their statement that no provider had been selected is
historical: the owner has now selected Adhil's provider for local/testnet
integration, without resolving its research/release blockers. This record and
the later release-plan progress entry distinguish that decision from proof or
production approval. The baseline-preservation record and restoration tag remain
untouched.

## Behavior now available

With `ENABLE_DKG=true` on a local development API, the shared-wallet setup UI
defaults to "Each member creates part of the key". Each participant contributes
on its own device. The API coordinates commitments, reveals, encrypted
envelopes, participant result agreement and trial signatures. After successful
trials, every participant stores its share and acknowledges provisioning before
the group key activates. The existing trusted-dealer option remains available;
existing wallets and backups are not silently converted or rotated.

The backend feature remains disabled by default. Its production guard is
unchanged. We did not enable `DKG_ALLOW_UNREVIEWED`, apply migration 00020 to a
live database, change Render/Neon settings or authorize public-chain spending.
Migration 00020 is included in source for a later separately reviewed deployment.

## Security boundaries retained for review

This is Adhil's custom "contribute and add" semi-honest protocol, not a reviewed
malicious-secure VSS/DKG construction. Trial signatures detect tested failures;
they are not a proof that every malicious contribution is valid. Dividing the
nominal Gaussian width by the square root of the participant count and measuring
a resulting distribution does not establish exact equality or a complete
security reduction for rounded finite-precision sampling and child derivation.

His chaincode is derived from revealed ceremony randomness, and unrounded
contribution public keys are available to the coordinator and participants in
the ceremony transcript. This does not mean unauthenticated Internet access.
It differs from the confidential
chaincode/tFull assumptions documented for the dealer baseline. Public
derivation/linkability and the modified proof model need explicit review; no
unlinkability claim is carried forward from the earlier manuscript analysis.

The existing approval policy can produce T=1 for small groups. Such a policy
lets a single participant sign; dealer-free setup does not turn it into
threshold custody requiring several people. The incoming UI's blanket "no
device ... ever holds the whole key" statement therefore needs qualification
for those groups. We did not change Adhil's approval policy or threshold model
as part of integration. Likewise, the protocol's one-honest-contributor intuition
does not mean a coalition of T participants cannot reconstruct authority.

P-256 enrollment/recovery, malicious-coordinator agreement, retained temporary
state, recovery atomicity and contract/source review remain separate release
requirements. Shared Bitcoin and Hedera still enforce conventional native
quorums; Raccoon is an application approval gate on those chains. Incorporating
DKG does not make their native transactions quantum-safe.

## Local verification

| Check | Result |
| --- | --- |
| Frozen offline pnpm installation | Passed; 506 packages reused, none downloaded; no lockfile changes |
| Workspace typechecks | All 12 tasks passed |
| Initial workspace unit suites | 672 tests passed, 33 fixture/generation cases skipped |
| Go suite and `go vet` | Passed; PostgreSQL integration cases skipped without a local test database |
| HTTP DKG and dealer provisioning | 7 passed, including both DKG thresholds and negative cases |
| Shared-wallet HTTP coordination | 2 passed |
| Smart-account/Anvil suite | 10 passed; 2 opt-in vector-generation cases skipped |
| Frontend static production build | Passed, including exported CSP headers |
| Initial browser regression run | 3 passed: DKG setup, dealer Bitcoin/EVM signing and 3-of-5 dealer provisioning |
| DKG Bitcoin/EVM browser scenario | Passed: DKG setup, native Bitcoin approval/signing and local EVM execution/history checks |
| DKG Hedera and fresh-device recovery scenario | Passed after fixture correction: encrypted share restored with original browser closed, then native policy/account setup, Raccoon-gated HBAR signing and migration-review assertions |

Five browser scenarios passed across the three runs. Bitcoin public network data
and Hedera HAPI/mirror responses were provided by existing test simulators;
native signatures and Raccoon operations used the real implementation. EVM
execution used a disposable local Anvil. These results are not public-testnet or
mainnet transaction evidence. Optional Bitcoin Core, RPC/gas-service and other
fixture-dependent cases were not all enabled. PostgreSQL migration/store tests
remain pending; Docker's local daemon was unavailable and no remote database
was substituted.

The existing shared-signing browser test now accepts `QD_SHARED_KEYGEN=dkg`
to exercise the same downstream custody and recovery checks with the selected
provider. Without that option it retains its dealer regression path. This is a
test-only selection; no application signing or authentication logic was changed
to make the test pass. A final web TypeScript check also passed after this
addition.

The initial DKG/Hedera/recovery combination failed at the creation-payer
selector after successfully restoring the Raccoon share. The replacement
browser had not received the Hedera simulator routes or its synthetic payer
mapping. We added `installRecoveredHederaFixture` to carry the same public
payer identity and simulator into the new context, and reused the existing
fixture metadata setup after import. The original expected payer count and all
ownership/payment assertions remain. The rerun passed; no application recovery
or authentication change was needed. Automatic real-network payer discovery is
not established by reinstating fixture metadata.

All 12 Phase 2 document hashes and the baseline-preservation record matched
their pre-integration values. The exact-norm files and dependency manifests
matched their checkpoint Git content (accounting for Windows line endings).
The restoration tag and checkpoint still resolve to the original commit.
The 18 changed Go files matched gofmt after line-ending normalization; the
normal working-copy CRLF endings were not treated as semantic formatting edits.

The Anvil executable was obtained from the official Foundry v1.10.1 release;
the archive matched its published SHA-256 before execution. It lives in ignored
local test-tool storage, not in application dependencies. Test API state is
ephemeral and in memory. No existing user's wallet, credentials or live funds
were used. Public Anvil test keys and simulated native-chain fixtures are not
production transaction evidence.

## Release status

Adhil's DKG is the selected implementation for integration. Functional test
success does not close the mandatory malicious-security, derivation, identity,
recovery, migration and independent-review gates in the post-quantum release
plan. Main and the preserved checkpoint remain unchanged.
