# Acceptance specification: DKG, derivation and migration

**These are future acceptance criteria, not new test results.** No dependency installation, expensive test run, DKG implementation or live transaction occurred in this phase. Existing coverage and its limits are recorded in [02](02-CROSS-LANGUAGE-CONSISTENCY.md).

## 1. Functional and adversarial test matrix

| ID | Required scenario | Acceptance result / evidence |
| --- | --- | --- |
| F01 | Independent-process 2-of-3 and 3-of-5 ceremonies | Each process samples its own entropy and retains only its permitted private state. No all-shares/dealer helper in the production path. All required honest participants agree on suite, roster, qualification and key. |
| F02 | Supported N,T,t combinations | Exhaust small groups; include T=1 policy rejection where required, T=N, boundary64 and invalid counts/indices. Larger groups only within the selected theorem/profile; publish the supported set rather than assuming all code-accepted values are secure. |
| F03 | Distributed signing | Every subset for 2-of-3 and 3-of-5 derives/signs multiple approved message digests through real separated participant processes and relay. Final signatures verify across supported verifiers. |
| F04 | Insufficient/quorum mismatch | T-1 participants cannot complete the production signing protocol; reject wrong/duplicate/unsorted active sets and mismatched membership. This is a functional rejection, not a secrecy proof. |
| F05 | Deterministic children | Independent participants derive equal keys for indices 0,1,2^32-1 and selected random indices; same index stable; wrong chaincode/root/epoch fails context. Negative/fractional/overflow indices rejected. |
| F06 | Child share compatibility | Independently compute reconstruction in a test-only oracle; verify the root relation and child signing on all small-group subsets. Do not place reconstructed secrets in logs, snapshots or production helpers. |
| F07 | Cross-language signatures | DKG-derived child signatures verify in TS/Go and a freshly compiled local Solidity verifier. Compare canonical bytes and verify acceptance at exact norm boundaries. Distinguish uncached-matrix revert from invalid signature. |
| F08 | Transcript parity | Mutate only commitment hashes, openings, row masks, responses, tags, active-set order and sender IDs. Specify and test identical public-combiner rejection where required; expose XL-01 rather than masking it with a valid final signature. |
| A01 | Bad/malicious contributions | Oversized/noncanonical shares, inconsistent commitments, invalid shortness proofs, mismatched encrypted delivery, malicious public-key contributions. Detect before finalization under the selected verification algorithm. |
| A02 | Coordinator split view | Relay presents different rosters, rounds, keys, qualified sets or transcript digests. Honest participants must never accept divergent results; protocol-defined abort/blame, with no false attribution beyond its model. |
| A03 | Replay/substitution | Replay old ceremony/round messages; swap wallet/epoch/provider/suite/recipient/index/threshold. Reject before consuming secret state or activating a result. |
| A04 | Corrupt coalitions | Exercise permitted t, rushing order, withholding, forged complaints and conflicting acknowledgements. Require the selected protocol's safety/abort result; do not demand unsupported robustness. |
| A05 | Biased/failed randomness | Inject entropy failures, repeated seeds and malicious final reveal choices. Fail closed where detectable; measure selective-abort behavior. Statistical tests cannot prove unpredictable or unbiased keys. |
| A06 | Dropout, timeout, network faults | Loss, duplication, delay, reordering and disconnect at every round. Bounded memory; no reduced threshold; fresh safe retry; no timeout-only false blame. |
| A07 | Interrupt/restart | Crash before/after each persistence boundary; cancellation and late callbacks; new ceremony/session entropy and IDs; reject rollback to an already exposed transcript. Resume only for an explicitly proved provider capability. |
| A08 | Authentication/downgrade | Wrong device, revoked identity, forged enrollment, classical-only downgrade and unknown suite. Enforce the approved hybrid/PQ profile; development classical identities clearly excluded from release claims. |
| R01 | Own-share recovery | Fresh device with original device absent restores permitted encrypted share/context and actually participates in local signing. Wrong phrase/password, tampering, wrong wallet/index/epoch and missing ciphertext fail safely. |
| R02 | Storage atomicity | Failure before/after share, credential, bundle and activation writes leaves a complete usable old/new state or an explicit recoverable pending state; no silent key loss. Includes memory/PostgreSQL implementations in later authorized local tests. |
| R03 | Stale backup/concurrency | Restore old backup; attempt repeated coordinator SID; run simultaneous recovered/old devices. No ephemeral state, consent or masks revived; native signed-payment evidence remains reserved and reconciled. |
| M01 | Dealer-to-DKG rotation | Demonstrate old dealer material still controls old authority; new root differs; authority transfer required. Never count a refresh as dealer revocation. |
| M02 | EVM/native lifecycle | Local-chain tests verify new EVM account authority and old-address treatment; Bitcoin policy/UTXO and Hedera key transitions with partial completion/restart. No database-only revocation or false multi-chain atomicity. |
| P01 | Provider conformance | Run identical vectors, lifecycle and adversarial harness against our and Adhil's providers. Reject incompatible suites and unsupported capabilities. Same protocol requires byte-identical public semantics. |
| P02 | Isolation | UI/relay/log/error/telemetry inspection shows no raw private contributions, complete root, all-share arrays or private derivation context. Each participant's export is separately encrypted. |

F01/F03 require isolated processes/devices with separate state, not `signLocally` holding all shares. A mock can exercise UI but cannot satisfy real DKG/signing acceptance. Randomized tests need reproducible **test-only** entropy injection, distinct from production randomness. Failing/aborted tests must not publish private fixtures.

## 2. Mathematical and review gates

| ID | Required artifact | Why tests do not replace it |
| --- | --- | --- |
| C01 | Pinned construction, theorem assumptions and reduction model | Many insecure protocols complete honest test runs. |
| C02 | Joint root/error/share distribution and verified contribution bounds | A histogram or successful reconstruction does not establish secrecy or a malicious-key-generation proof. |
| C03 | Derivation correctness plus leakage/privacy and norm-tail argument | Equal child keys do not prove unlinkability; the current seedA linkage must be addressed honestly. |
| C04 | Concrete security estimate and total budget | Root signatures, all child accounts, setup/recovery leakage and permitted retries must fit a stated classical/quantum work factor and failure probability. No inherited 128-bit claim without recalculation. |
| C05 | Finite-precision sampler and side-channel assessment | Nominal Gaussian width and statistical tests do not prove sampling divergence, entropy or constant-time behavior. |
| C06 | Authentication/broadcast composition and recovery analysis | A cryptographic theorem under ideal channels does not prove an equivocating relay or recovery login implements those channels. |
| C07 | Independent crypto/contract review and reproducible artifacts | Project-generated vectors can share a common bug; fresh source/bytecode comparison is distinct evidence. |

An acceptance report must label every requirement as proved under stated assumptions, independently reviewed, functionally tested, untested or blocked. Never mark a proof requirement “passed” from a unit-test result.

## 3. Performance and communication measurements

For each selected profile and N,T,t, report setup and signing separately: local computation per round/participant; wall-clock median/p95/p99 including network; public/private bytes sent and received; total relay bytes; proof/verification cost; peak memory; persistent/encrypted backup size; matrix preparation and verification gas; abort/retry rates. Distinguish preprocessing from online work and an optimistic successful run from malicious/complaint paths.

Start with 2-of-3 and 3-of-5 on the supported laptop/browser baseline, then larger approved profiles. Record versions, hardware, number of trials and network conditions. Phone measurements are later platform work, not authorization to begin Android development. Establish product budgets after measurement; do not invent performance targets from other papers' benchmarks.

## 4. Completion gate

Required DKG completion means no trusted dealer in the release provisioning path; independent participant state; demonstrated derived-key signing; agreed malicious-security/channel model; recovery/migration evidence; and independent review supporting the claimed scope. A new provider interface, all-honest simulation or successful testnet transaction alone cannot satisfy that gate.
