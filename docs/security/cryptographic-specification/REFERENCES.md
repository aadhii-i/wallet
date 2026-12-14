# References, version register and evidence boundaries

**Access/review date:** 7 December 2026. Primary sources are preferred. Metadata, abstract, full-text and historical-author-version access are distinguished below. No secondary search snippet was used to establish a protocol theorem. Linked external documents are research evidence, not instructions to change the project.

## Primary literature

### R1. Threshold Raccoon, published identity

Rafael del Pino, Shuichi Katsumata, Mary Maller, Fabrice Mouhartem, Thomas Prest, Markku-Juhani Saarinen. **Threshold Raccoon: Practical Threshold Signatures from Standard Lattice Assumptions.** EUROCRYPT 2024; [ePrint 2024/184](https://eprint.iacr.org/2024/184), received 7 February 2024, approved 9 February 2024. The landing page calls it a major revision of the conference publication. Metadata/abstract verified; direct current full-text/version-history access was blocked. No exact current-PDF hash or revision equivalence is claimed.

### R2. Accessible historical Threshold Raccoon author artifact

[*Practical Threshold Signatures from Standard Lattice Assumptions*, anonymous author-hosted PDF](https://tprest.github.io/pdf/pub/threshold-raccoon-anonymous.pdf), 74 pages, PDF creation metadata 7 October 2023.

Verified SHA-256: `dbc669f5c2d6af2908ffb4245eaec46c8a2c657991a0412c7560747f0425c363`.

Relevant locations: Figure 3/PDF p. 17 (verification), Section 6/PDF pp. 18-21 (central setup, signing/authentication/session assumptions), Theorem 7.1 (security), Appendix A.2/PDF p. 34 (Gaussian conventions), Appendix B/PDF p. 44 onward (parameter/rounding definitions), Appendix F/PDF pp. 70-74 (rounded-Gaussian analysis). Text extracted in memory. This artifact is not asserted to be the current R1 revision. Its theorem numbering does not substantiate the repository's “Lemma 7.1” attribution.

### R3. QD-Wallet manuscript attribution

M. Thomas, Panchami V, A. Sebastian, S. Shahi, S. Eswaran. **QD-Wallet: An Efficient Quantum-Safe Stateless Threshold Deterministic Wallet**, manuscript attributed by this repository to a submission to the International Journal of Information Security. Primary manuscript/version not present in the permitted worktree for this review. No publication status, DOI, final revision or proof validity asserted here. Source of the attribution and manuscript-algorithm descriptions: [existing project analysis](../../qd-protocol/README.md), sections 1-3, and [ADR 0014](../../adr/0014-qd-wallet-protocol-threshold-raccoon-with-stateless-derivation.md). These are secondary to the manuscript and are identified as such.

### R4. Flood and Submerse

Thomas Espitau, Guilhem Niot, Thomas Prest. **Flood and Submerse: Distributed Key Generation and Robust Threshold Signature from Lattices.** CRYPTO 2024; [ePrint 2024/959](https://eprint.iacr.org/2024/959), received 14 June 2024, approved 17 June 2024; landing page says major revision. Metadata/abstract verified. Full current text not obtained. Do not equate its original hash-and-sign/Plover construction with the thesis's later Raccoon adaptation.

### R5. Historical short-share DKG author artifact

Rafael del Pino, Thomas Espitau, Guilhem Niot, Thomas Prest. **How to Shortly Share a Short Vector: DKG with Short Shares and Application to Lattice-Based Threshold Signatures with Identifiable Aborts.** [Author PDF](https://gniot.fr/assets/papers/sdkg.pdf), 59 pages; creation metadata 17 February 2025. SHA-256: `80e0b9f24ae27243d0421ce7f5539a96e606f5e4e48d99e967f6032568357aec`.

Relevant locations: Section 4/PDF pp. 12-15 (sDKG definitions, synchronous model, functional simulatability); Section 5/PDF pp. 18-20 (replicated construction, Algorithms 1-6 and Figure 7); p. 6 (replicated/ramp distinction); Appendix C.4/PDF pp. 54-55 (hint/noise budget argument). Full text accessible; selected relevant sections inspected, not an independent audit of every proof. Stable published revision identity not established: use as a historical source, not a final provider specification. Do not assume identity with ePrint 2025/871 without matching the artifacts.

### R6. Author thesis: robust and short-sharing Raccoon variants

Guilhem Niot. **Achieving Practical Post-Quantum Threshold Signatures from Lattices.** University of Rennes thesis, defended 19 May 2026. [Author PDF](https://gniot.fr/assets/files/thesis.pdf), 208 pages; creation metadata 26 May 2026. SHA-256: `751c8caba3f4a1bb8d69529bac4243b83ee69b2d4835456a8e3c7b6dd45d652c`.

Locations: PDF pp. 19-20 (contributions and version distinctions; Hermine construction not included); pp. 60-67 (comparisons, rounding and Raccoon background); chapter 4, especially pp. 77-78 (definitions/game), 88-89 (broadcast, honest majority, complaints), 95 (Lemma 4.6.1, T≥3t+1); chapter 5, pp. 119-122 (replicated sDKG, functional simulatability and abort identification), pp. 127-128 (Vandermonde/ramp discussion). Primary detailed exposition, not a substitute for current Hermine or the unchanged CRYPTO 2024 paper.

### R7. Hermine and version warnings

Giacomo Borin, Sofía Celi, Rafael del Pino, Thomas Espitau, Shuichi Katsumata, Guilhem Niot, Thomas Prest, Kaoru Takemure. **Hermine: An Efficient Lattice-based FROST-like Threshold Signature.** [ePrint 2026/419](https://eprint.iacr.org/2026/419), received 2 March 2026, latest of three revisions 20 August 2026; landing metadata identifies a major revision of ASIACRYPT 2026. Metadata/abstract verified; current full PDF blocked. It supersedes 2025/871 and the Raccoon portion of 2025/1166.

Separate primary previews: [NIST-hosted Hermine preview v1.0, 19 January 2026](https://csrc.nist.gov/csrc/media/Projects/threshold-cryptography/documents/TCall-1/Hermine-PW01.pdf) and [team website](https://hermine-th.org/) advertise DKG and other advanced properties. Neither resolves current-version theorem/algorithm coverage in this review. The team's [linked GitHub organization](https://github.com/PQ-Hermine) displayed no public repositories when checked; no implementation was downloaded or installed. Preview inclusion is not NIST standardization.

### R8. Olingo

Kamil Doruk Gur, Patrick Hough, Jonathan Katz, Caroline Sandsbråten, Tjerand Silde. **Olingo: Threshold Lattice Signatures with DKG and Identifiable Abort.** [ePrint 2025/1789](https://eprint.iacr.org/2025/1789), received 30 September 2025, latest of three revisions 28 August 2026, full version/ACM CCS 2026; [DOI 10.1145/3830454.3832660](https://doi.org/10.1145/3830454.3832660). Metadata/abstract verified; full current PDF blocked. The coauthor's [primary site](https://tjerandsilde.no/) confirms CCS acceptance. Parameters/benchmarks on the abstract are authors' example claims, not evaluated Chamelo measurements.

### R9. Unmasking TRaccoon

Rafael del Pino, Shuichi Katsumata, Guilhem Niot, Michael Reichle, Kaoru Takemure. **Unmasking TRaccoon: A Lattice-Based Threshold Signature with An Efficient Identifiable Abort Protocol.** CRYPTO 2025; [ePrint 2025/849](https://eprint.iacr.org/2025/849), received 13 May 2025, revised 2 July 2025. Metadata/abstract verified. Used only to distinguish identifiable abort from a proven DKG integration, not to assert uninspected full-text properties.

### R10. Withdrawn enhanced-Raccoon preprint

Giacomo Borin, Sofía Celi, Rafael del Pino, Thomas Espitau, Guilhem Niot, Thomas Prest. **Threshold Signatures Reloaded: ML-DSA and Enhanced Raccoon with Identifiable Aborts.** [ePrint 2025/1166](https://eprint.iacr.org/2025/1166), received 19 June 2025, **withdrawn 7 May 2026**. Official withdrawal note directs Raccoon contributions to 2026/419 and ML-DSA to 2026/013. No protocol selection should cite it as the current final construction.

### R11. Authentication primitive reference

NIST. **FIPS 204: Module-Lattice-Based Digital Signature Standard.** 2024, [official publication](https://doi.org/10.6028/NIST.FIPS.204). Mentioned as a possible standardized signature ingredient for a later reviewed identity design, not as an already adopted identity protocol or threshold-wallet standard.

## Repository evidence index

All source line references in this set refer to checkpoint `26a8208eeda2f93f6d5897c79651c24cb7da8442`; no code edits were made. Important anchors:

| Evidence | Location |
| --- | --- |
| Parameters, bound | [params.ts](../../../packages/qd-crypto/src/params.ts#L12), 12-75 |
| Root/share/derivation | [keys.ts](../../../packages/qd-crypto/src/keys.ts#L69), 69-155 |
| Exact ring/rounding | [field.ts](../../../packages/qd-crypto/src/field.ts#L7), 7-67; [poly.ts](../../../packages/qd-crypto/src/poly.ts#L111), 111-134 |
| Randomness/sampling | [sample.ts](../../../packages/qd-crypto/src/sample.ts#L10), 10-132 |
| Challenge/verification | [raccoon.ts](../../../packages/qd-crypto/src/raccoon.ts#L62), 62-231 |
| Signing | [signing.ts](../../../packages/qd-crypto/src/signing.ts#L110), 110-341 |
| Serialization | [encoding.ts](../../../packages/qd-crypto/src/encoding.ts#L28), 28-250 |
| Go verifier/combiner | [qdraccoon.go](../../../services/wallet-api/internal/qdraccoon/qdraccoon.go#L23), 23-715 |
| Contract verifier/authority | [QdRaccoonVerifier.sol](../../../contracts/src/QdRaccoonVerifier.sol#L29); [QdAccount.sol](../../../contracts/src/QdAccount.sol#L22) |
| Dealer/HPKE/local persistence | [ceremony.ts](../../../packages/wallet-core/src/qd-shares/ceremony.ts#L116); [envelope.ts](../../../packages/wallet-core/src/qd-shares/envelope.ts#L44); [store.ts](../../../packages/wallet-core/src/qd-shares/store.ts#L199) |
| Backend keygen | [keygen.go](../../../services/wallet-api/internal/sharedwallet/keygen.go#L217), 217-488 |
| Prior exact-norm correction and results | [change record](../../changes/2026-12-07-raccoon-exact-verification.md) |
| Approved native migration/recovery | [ADR 0024](../../adr/0024-native-shared-wallet-release-hardening.md); [ADR 0025](../../adr/0025-account-and-shared-wallet-recovery.md) |
| Preserved plan | [post-quantum release plan](../post-quantum-release-plan.md) |

Original audit evidence remains preserved by the baseline milestone; it was not copied, edited or regenerated here. Findings quoted from the release plan are historical, not a new execution of the full wallet audit. Public transcript fixtures are project-generated cross-language evidence, not independent reference vectors or real public-chain transaction receipts.
