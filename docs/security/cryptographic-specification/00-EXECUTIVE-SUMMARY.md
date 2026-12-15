# Chamelo cryptographic specification and DKG compatibility

**Review date:** 7 December 2026. **Baseline:** `26a8208eeda2f93f6d5897c79651c24cb7da8442`, branch `codex/pq-release-20261207`. **Decision:** specification delivered for review; cryptographic implementation readiness is **blocked**. No DKG provider is selected or implemented by this assessment.

## What exists

We have a custom Threshold Raccoon-derived signing system: an owner's browser worker generates a short lattice secret, creates Shamir shares, encrypts them separately for participants and then attempts to erase setup material. Participants derive stable account shares and run three signing rounds. TypeScript signs and verifies; Go combines and verifies public transcripts; Solidity verifies signatures for an EVM smart account.

This is distributed signing **after centralized key generation**, not dealer-free setup. The owner briefly possesses the complete signing authority and all participants' setup material. Encrypting its delivery does not remove that trust.

The code combines the QD-Wallet manuscript's deterministic derivation with parameters attributed to Threshold Raccoon, custom hashing, rounding and serialization. It is not an independently validated implementation of one precisely pinned published suite. The exact source snapshot is reproducible; its claimed proof correspondence is not yet resolved.

## Main findings

| Finding | Meaning for our next decision |
| --- | --- |
| Root and child shares satisfy the expected linear reconstruction identity. | Necessary for correctness; not sufficient for secrecy or malicious security. |
| Adding a bounded uniform rerandomizer changes the root secret distribution. | A variance estimate cannot substitute for a tail bound, security reduction or signature budget. |
| Each child public key exposes the same wallet-specific matrix seed. | Published child keys are directly linkable through that seed. Existing unlinkability wording is not established for this encoding. |
| TypeScript, Go and Solidity pin the same exact squared-norm threshold. | The recent arithmetic correction is preserved. It does not justify the mathematical value of that threshold. |
| Go's combiner checks commitment openings; TypeScript's combiner does not repeat that check. | Honest TypeScript parties check openings before responding. Combiner transcript acceptance nevertheless differs; no signature forgery is demonstrated here. |
| Enrollment and recovery identities use P-256. | Hybrid share encryption does not make identity authentication post-quantum. |
| Shared Bitcoin/Hedera use native conventional signatures plus a Raccoon application gate. | Neither chain enforces Raccoon. DKG alone cannot make those native authorities quantum-safe. |

## Mandatory DKG destination

No device or coordinator may generate, receive or reconstruct the complete root secret during provisioning. Each participant must retain only its permitted share and auxiliary secrets. Honest participants must agree on the protocol, roster, threshold, public parameters, group key and authenticated transcript before activation.

For an unchanged signer, the result must have the current ring, root/error distribution, Shamir reconstruction identity, confidential unrounded derivation material, chaincode and directed pairwise seeds, with a security argument covering their joint distribution and later use. Merely adding independently generated polynomials does not establish those properties.

DKG remains a required delivery milestone. A research blocker means we must resolve the construction or approve a reviewed signing-suite migration; it does not make dealer-free provisioning optional.

## Literature decision

[Threshold Raccoon](https://eprint.iacr.org/2024/184) supplies the ancestry, not a confirmed drop-in DKG. [Flood and Submerse](https://eprint.iacr.org/2024/959) offers genuine lattice DKG in a different signature setting. A historical author-hosted short-sharing construction is available for detailed study. Current [Hermine](https://eprint.iacr.org/2026/419) and [Olingo](https://eprint.iacr.org/2025/1789) require version-specific review; neither is established here as an adapter for our existing shares and verifier. The earlier enhanced-Raccoon preprint [2025/1166](https://eprint.iacr.org/2025/1166) is withdrawn and superseded.

**Recommendation:** first resolve the current suite's proof obligations and obtain the complete current candidate specifications. Prioritize a compatibility review of Raccoon-family DKG, including Olingo and Hermine's precise DKG coverage, before choosing between a compatible provider and an explicitly approved suite migration. No protocol recommendation is justified yet.

## Reading guide

1. [Implemented mathematics](01-EXISTING-RACCOON-SPECIFICATION.md) and [language comparison](02-CROSS-LANGUAGE-CONSISTENCY.md).
2. [Dealer lifecycle](03-TRUSTED-DEALER-ANALYSIS.md) and [stateless derivation](04-STATELESS-DERIVATION.md).
3. [Candidate evidence](05-DKG-LITERATURE-AND-CANDIDATES.md) and [security model](06-SECURITY-AND-ADVERSARY-MODEL.md).
4. [Provider contract](07-DKG-PROVIDER-INTERFACE.md), [migration](08-RECOVERY-AND-MIGRATION.md) and [acceptance specification](09-ACCEPTANCE-TEST-SPECIFICATION.md).
5. [Blockers and review gates](10-OPEN-QUESTIONS-AND-BLOCKERS.md); [sources and access limitations](REFERENCES.md).

## Verification scope

This phase inspected source, tests, existing public vectors, architecture decisions and primary literature. Only inexpensive arithmetic and documentation/preservation checks were performed. Existing test results are historical evidence, not new executions. No dependencies, application code, existing documentation, Git history or infrastructure were changed; no transactions ran. The two pre-existing progress-document changes remain separate and untouched. Authorship of existing work is unchanged; this assessment makes no new contributor attribution claims.

Preservation verification matched the baseline aggregate SHA-256 across all 678 tracked files and both individually recorded progress-document hashes. The branch and HEAD remain unchanged; the index remains empty. The only additions are the 12 requested Markdown documents. Local source/document links and cited line-anchor ranges were checked; these mechanical checks are not cryptographic verification.
