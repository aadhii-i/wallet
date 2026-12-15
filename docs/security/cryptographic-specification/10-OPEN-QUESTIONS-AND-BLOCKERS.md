# Open questions, blockers and implementation gate

**Decision on 7 December 2026: not ready for cryptographic implementation.** The source behavior and proposed integration contract are documented. A reviewed compatible DKG construction and the current derivation/security bounds are not established. DKG is still mandatory; no exception or dealer-based release is authorized by this assessment.

## 1. Prioritized blockers

| ID / priority | Question or confirmed gap | Required resolution |
| --- | --- | --- |
| B01 / blocking | Which exact manuscript/TRaccoon revisions and theorem set justify the custom suite? Current source combines adaptations; “Lemma 7.1” reference is unresolved. | Obtain original manuscript/version and current TRaccoon full text, pin hashes and map each theorem assumption to code. Keep historical project analyses distinguishable from primary text. |
| B02 / blocking | Rounded-Gaussian root plus bounded uniform offset is not the original Gaussian. Bound, sampler divergence, correlated-child leakage and total signature budget lack a demonstrated reduction. | Derive/review distributions, tail/failure bounds and concrete security estimates, or approve a different reviewed suite. Do not tune bounds until tests pass. |
| B03 / blocking | Which malicious dealer-free construction supports our desired corruption/availability profile and unchanged equations? | Review full current candidates and exact parameters; select only with a written compatibility proof or explicitly approved signing/derivation/verifier migration. |
| B04 / blocking | How are confidential tFull/ch and directed seeds generated jointly with the correct distribution and no coordinator/dealer access? | Specify the selected protocol's complete setup and authenticated delivery. A DKG of s alone is insufficient. |
| B05 / release-blocking | Public child keys reuse wallet-specific seedA and are linkable. | Correct claims; decide with the authors whether unlinkability is a required release property and establish a reviewed construction if so. DKG alone does not fix it. |
| B06 / release-blocking | P-256-only enrollment/recovery can authenticate a quantum attacker; relay broadcast semantics are not established. | Review versioned hybrid/PQ identities, migration/revocation/no-downgrade and reliable agreement transport. |
| B07 / release-blocking | Storage/recovery atomicity, stale backup, lock/session cleanup and erasure assurances remain incomplete. | Complete the separate release-plan remediation and failure-injection milestones after approval. No fixes made here. |
| B08 / parity gap | TypeScript/Go combiner opening checks differ; some direct-object validation differs from wire validation. | Approve one transcript contract and adversarial parity tests before a later focused source change. No forgery established here. |
| B09 / release-blocking | Contract artifact/source provenance and fresh-compilation review are incomplete. | Reproducible compile, independent verifier review and boundary/fuzz/invariant evidence. Existing Anvil results use committed artifacts. |
| B10 / scope gate | Native Bitcoin/Hedera still enforce conventional keys. | Keep honest chain-specific labels. Any stronger on-chain PQ goal needs separate consensus-compatible architecture; an application approval gate cannot make that claim. |
| B11 / migration gate | Existing dealer copies and old native policies remain authoritative until chain-appropriate rotation/migration. | Approve a new-root migration and verify each chain's results; preserve recovery and late-fund treatment. |

## 2. Candidate-specific research questions

1. Does current Hermine include a fully specified/proved DKG for the precise short-sharing variant and adversary model we need? Its team site/NIST preview advertise DKG; the August full-text analysis was not accessible here. Do not fill missing theorem details from an older withdrawn paper.
2. What are Olingo's current DKG proof, setup, qualification, communication and corruption conditions, and what must change in our signer/verifier/derivation to use them?
3. Can the author thesis's RB-Raccoon technique be used within an acceptable policy? Its displayed T≥3t+1 condition does not justify the desired small-group malicious tolerances.
4. Can a currently published short-share DKG support our account derivation without changing its leakage proof? Replicated/ramp/Vandermonde shares are not the current uniform higher-coefficient Shamir layout.
5. Are proofs in the required quantum oracle/composition model, including authentication and correlated keys? A scheme being lattice-based is not enough to answer this.

These are focused research deliverables. We do not claim no suitable DKG exists; we claim no drop-in compatible one has been established by this review.

## 3. Next approved work to request

First obtain/pin the missing primary versions and resolve B01-B04 with a cryptography reviewer. Present a protocol decision, exact supported N,T,t, distribution/bound argument and explicit migration impact. Compare our proposed provider contract with Adhil's actual pinned implementation without modifying his work. Request approval for the chosen implementation scope only after that review.

If the evidence requires a new signing suite, state the affected contracts, addresses, backup formats and custody boundaries before changing code. The existing isolated checkpoint remains the reference. No automatic fallback to trusted-dealer release, no weakened validation and no mixing of old/new shares.

## 4. This phase's status

| Deliverable | Status |
| --- | --- |
| Source-derived mathematics, cross-language table, dealer/derivation analysis | Documented with source anchors; independent review pending |
| Primary literature/version register | Documented, with explicit blocked full-text access and historical-artifact limits |
| Provider/migration/acceptance design | Proposed for review; not implemented |
| Cryptographic specification milestone | **Open: proof and selection gates unresolved** |
| Mandatory dealer-free DKG delivery | **Open: no implementation authorized in this phase** |

The existing release plan and preservation record are deliberately unchanged. These new documents must not be interpreted as moving the preserved checkpoint, attributing previous work to a new author or certifying production post-quantum safety.
