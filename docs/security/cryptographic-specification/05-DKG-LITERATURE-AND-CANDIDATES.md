# Dealer-free DKG literature and compatibility assessment

**Evidence cut-off:** 7 December 2026. **Selection:** none. DKG remains mandatory. “Not established” below means this review does not have enough primary evidence to assert the property, not that the protocol is insecure or that DKG is impossible.

## 1. Why lattice DKG is different

Ordinary Shamir sharing answers who can reconstruct a value. Lattice signing also requires the hidden value and noise to have a suitable **short distribution**, and partial signatures must not leak large weighted shares. A protocol must reconcile these properties under malicious contributions and repeated signing. Elliptic-curve DKG, or unchecked exchange of random Shamir polynomials, cannot supply that argument by analogy.

For example, summing N independently sampled roots at width sigma makes the sum wider; malicious contributors may choose correlated values. A public commitment to a polynomial does not automatically prove a short Gaussian constant or correct error distribution. Likewise, a scheme that reconstructs by adding short subshares is not automatically compatible with our large modulo-q Shamir shares and pairwise masks.

## 2. Bibliographic/version register

| ID / candidate | Exact source inspected and status | Author/year information |
| --- | --- | --- |
| C1: original TRaccoon | [ePrint 2024/184](https://eprint.iacr.org/2024/184), EUROCRYPT 2024; landing metadata verified. Accessible anonymous author PDF created 7 October 2023, 74 pages, is **not confirmed identical** to current revision. | Rafael del Pino, Shuichi Katsumata, Mary Maller, Fabrice Mouhartem, Thomas Prest, Markku-Juhani Saarinen; 2024. |
| C2: Flood and Submerse | [ePrint 2024/959](https://eprint.iacr.org/2024/959), received 14 June 2024, approved 17 June; major revision of CRYPTO 2024. Current full PDF unavailable here. | Thomas Espitau, Guilhem Niot, Thomas Prest; 2024. |
| C3: historical short-share DKG | [Author PDF, *How to Shortly Share a Short Vector: DKG with Short Shares and Application to Lattice-Based Threshold Signatures with Identifiable Aborts*](https://gniot.fr/assets/papers/sdkg.pdf), 59 pages, PDF created 17 February 2025. No stable revision number established. | Rafael del Pino, Thomas Espitau, Guilhem Niot, Thomas Prest; author-hosted 2025 artifact; not treated as the current successor. |
| C4: RB-Raccoon and short-sharing thesis variants | [Guilhem Niot's thesis](https://gniot.fr/assets/files/thesis.pdf), *Achieving Practical Post-Quantum Threshold Signatures from Lattices*, defended 19 May 2026; inspected PDF created 26 May 2026, 208 pages, chapters 4-5. | Guilhem Niot; 2026. Chapter 4 adapts Flood/Submerse techniques to Raccoon; chapter 5 presents short-share DKG. These are expressly distinct from the original Plover paper and the later Hermine version. |
| C5: Hermine | [ePrint 2026/419](https://eprint.iacr.org/2026/419), latest listed revision **20 August 2026**, ASIACRYPT 2026 major revision; full current PDF blocked. [NIST preview v1.0, 19 January 2026](https://csrc.nist.gov/csrc/media/Projects/threshold-cryptography/documents/TCall-1/Hermine-PW01.pdf) and [team site](https://hermine-th.org/) are separate primary sources. | Giacomo Borin, Sofía Celi, Rafael del Pino, Thomas Espitau, Shuichi Katsumata, Guilhem Niot, Thomas Prest, Kaoru Takemure; 2026. |
| C6: Olingo | [ePrint 2025/1789](https://eprint.iacr.org/2025/1789), full-version landing record, latest revision **28 August 2026**, ACM CCS 2026; [DOI](https://doi.org/10.1145/3830454.3832660). Full PDF blocked. | Kamil Doruk Gur, Patrick Hough, Jonathan Katz, Caroline Sandsbråten, Tjerand Silde; preprint 2025, revised/published 2026. |

Hashes of accessible full texts and the version/access caveats are recorded in [REFERENCES](REFERENCES.md). A PDF creation date identifies the inspected artifact; it is not a publication date or proof that it is the latest version.

## 3. Candidate assessments

### C1: TRaccoon is the baseline, not a DKG selection

The inspected author version's setup assumes a central trusted party; Section 6 leaves DKG outside its scope. Its three-round one-time masking explains the current signer's ancestry. It does not supply the malicious contribution verification, qualification or distributed short-root generation we need. Setup/complexity of a missing DKG are therefore **not applicable**, rather than inferred from the signing benchmark. The current revised full text must still be pinned before claiming exact proof correspondence.

### C2: Flood and Submerse

The primary abstract specifies random submersions with small Gaussian blinding, verifiable short sharing and robust key generation/signing under MLWE in the random-oracle model. Its published signature construction is hash-and-sign/Plover, not the current Fiat-Shamir Raccoon signer. The T=16 example is not a proof for every N,T. Exact corruption bounds, channels, complaints, qualified-set algorithm, setup constants and DKG byte/operation costs **were not verified from its current full text**. Difficulty: very high; a direct parent-protocol migration or separately justified adaptation would be necessary. Chapter 4 of C4 is relevant primary evidence for one such adaptation, not evidence that this repository already matches it.

### C3: short replicated/ramp DKG (historical full text)

Replicated sharing uses a pool indexed by all sets I of size N-T+1. Each short s_I is held by members of I; deterministic reconstruction assigns each subshare exactly once among active signers. There are `binomial(N,T-1)` pool elements. This supplies small reconstruction coefficients (0/1), unlike our arbitrary modulo-q Lagrange coefficients. It is manageable for small committees but combinatorial in general; N≤16 is an example practicality range in the artifact, not a universal hard maximum.

The inspected construction has four key-generation rounds: commit/reveal seeds for A; distribute encrypted short subshares while committing partial public keys; reveal partial public keys and complaint evidence. Participants verify shortness, decryption/commitment consistency and signed channel-key evidence. Aggregation produces a common key/auxiliary record or an identifiable abort. The model requires synchronous authenticated broadcast/bulletin-board consistency and private pairwise channels; an ordinary potentially equivocating relay does not provide that by itself. The static corruption game chooses the corrupt set before the protocol; the replicated construction addresses fewer than T corrupt participants. It offers abort identification, not guaranteed success when required parties refuse service.

Its functional-simulatability notion explicitly permits controlled short-share leakage and uses MLWE/Hint-MLWE, encryption and authentication assumptions with the specified oracle model. This is not automatically ordinary zero-knowledge DKG or a quantum random-oracle proof. The ramp alternative separates the privacy and reconstruction thresholds and may restrict reconstructing sets/probabilities; it cannot be advertised as any-T-of-N without those parameters.

Sources: C3 PDF pp. 12-20, Definitions 6-7, Figure 6, Algorithms 1-6/Figure 7; C4 PDF pp. 119-122, Figures 5.6-5.7 and Theorems 5.5.2-5.5.3. Abort/complaint disclosure rules must be ported exactly: arbitrary publication of a disputed secret is unsafe. New retries need fresh state; a resumability protocol is not supplied by this assessment.

**Compatibility:** not drop-in. Share layout, reconstruction, public auxiliary keys, response leakage and signing equations differ. Re-encoding these subshares as the current `KeyShare` would not prove compatibility. Current child rerandomization and pairwise masking are not covered by a demonstrated reduction for this adaptation. Difficulty: very high, including version reconciliation and independent review before code.

### C4: robust Raccoon adaptation in the author thesis

Chapter 4 gives a concrete, closer Raccoon-family route: lightweight verifiable short sharing using random submersions, distributed contributions, complaint handling and robust signing. PDF p. 88 assumes authenticated reliable non-ordered broadcast, pairwise encrypted channels and honest majority. PDF pp. 89-95 contain the construction and DKG security argument; Lemma 4.6.1 assumes **T≥3t+1**, where t is the corruption bound and T the signing active-set size in that statement. The game chooses a static corrupt set.

That constraint does not establish our desired 2-of-3 tolerance of one malicious participant, nor 3-of-5 tolerance of two: the displayed condition would require T≥4 or ≥7 respectively. It must not be silently replaced with t<T. Public-key contribution agreement and complaints rely on the stated broadcast semantics. The exact allowed N,T,t ranges, qualifying/removal rules, full setup and concrete submersion parameters need a complete theorem-to-code analysis before selecting this variant.

The public ring-level structure is closer, but no equivalence to our root/error distribution, confidential tFull, derivation and bound is established. Extra proofs, broadcasts and recovery material impose costs absent from the present dealer code. Exact DKG byte/operation counts for our parameters were not derived; estimates without an instantiation would be misleading. Difficulty: very high. Useful as a proof-backed comparison candidate with a stricter adversary/availability profile, not an approved substitute.

### C5: Hermine

The current ePrint summary describes everywhere-short sharing, short reconstruction, proactive security, partial non-interactivity and identifiable aborts for N≤64. The January NIST preview and team site advertise DKG; the August full protocol's exact DKG instantiation and proof coverage were not accessible for confirmation. The thesis expressly omits Hermine's two-round construction. We therefore cannot infer its current complaint/qualification rules, adversary bounds, channel model, setup, key agreement or costs from older texts. Its reconstruction and signing design differ from our signer. Difficulty: very high; review the exact current DKG, then assess a suite migration. Neither the website nor NIST preview constitutes standardization or a drop-in compatibility proof.

### C6: Olingo

The full-version landing record explicitly claims DKG and identifiable abort with Raccoon as its underlying signature and a three-round framework. It reports a 128-bit example for up to 1024 parties and a 2^60 signature budget, with proof-system/optimistic variants. These are the authors' parameters, not ours. Without the full text we have not verified exact threshold/corruption bounds, setup assumptions, encrypted-channel requirements, contribution proofs, complaint/qualification rules, restart behavior, public-key agreement or DKG complexity. Proof machinery and wire formats are not established as compatible with our implementation. Difficulty: very high. This is a priority full-specification review candidate, not a selected provider.

## 4. Related work that must not be mistaken for the solution

[Unmasking TRaccoon](https://eprint.iacr.org/2025/849), del Pino, Katsumata, Niot, Reichle and Takemure, CRYPTO 2025; revision 2 July 2025, adds an interactive identifiable-abort mechanism using a zero-knowledge variant of LaBRADOR. Its abstract does not establish dealer-free setup; do not treat improved signing blame as DKG.

[*Threshold Signatures Reloaded*](https://eprint.iacr.org/2025/1166), Borin, Celi, del Pino, Espitau, Niot and Prest (2025), was **withdrawn 7 May 2026**. Its Raccoon work is superseded by 2026/419; its ML-DSA work by 2026/013. Hermine also supersedes 2025/871. Historical algorithms may inform analysis, but they cannot be selected as if they were the current reviewed specification.

Classical Feldman/Pedersen/elliptic-curve DKG is excluded as a direct solution: its commitments depend on assumptions and share relations that do not establish the required post-quantum short-vector properties. Generic malicious-secure post-quantum MPC could in principle evaluate a specified setup function, but no concrete protocol, cost, leakage proof or implementation is established here. It is not a recommended shortcut.

## 5. Selection gate

For each candidate, require a pinned full-text hash and theorem set; exact security/corruption/channel/setup model; parameter and leakage budget calculation; explicit qualification and key-agreement algorithm; joint root/error distribution; deterministic-derivation analysis; and concrete complexity. Missing entries above are **research blockers**, not implementation discretion.

No reviewed construction has been demonstrated compatible with the current signer **and** its derivation. We should acquire the current Olingo/Hermine full specifications and compare them with C4 before selecting a provider or asking approval for a larger signing/verifier migration. The common interface in [07](07-DKG-PROVIDER-INTERFACE.md) permits competing implementations without assuming interchangeable private shares.
