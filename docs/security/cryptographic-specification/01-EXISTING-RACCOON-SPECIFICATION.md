# Existing Raccoon implementation specification

**Scope:** exact behavior at checkpoint `26a8208`; documentation date 7 December 2026. Equations describe the implementation, not a new security proof. Source links below are relative to this document. In source code `N` means polynomial degree; this specification uses **n** for that degree and **N** for participant count.

## 1. Protocol identity and publication correspondence

The repository attributes its construction to the QD-Wallet manuscript by M. Thomas, Panchami V, A. Sebastian, S. Shahi and S. Eswaran, and to del Pino et al., *Threshold Raccoon*, EUROCRYPT 2024/ePrint 2024/184. The manuscript itself is not embedded in this worktree. Its algorithms and claims are available here only through the existing [source analysis](../../qd-protocol/README.md) and [ADR 0014](../../adr/0014-qd-wallet-protocol-threshold-raccoon-with-stateless-derivation.md); those are project interpretations, not independently authenticated manuscript text.

No exact published revision and suite can be identified as matching all current code. The ePrint landing page describes a major revision of the conference publication. The accessible anonymous author PDF predates it; see [references R1-R3](REFERENCES.md). In particular, the source attribution to “Lemma 7.1” is not resolved against that PDF, whose Theorem 7.1 is a security statement. A theorem-number match must not be assumed.

For review, **`chamelo-qd-raccoon-checkpoint26a8208`** is a descriptive specification identifier proposed here, not an implemented wire identifier. Current key-share encoding version 1 does not pin every cryptographic choice.

| Aspect | Implemented choice and publication boundary |
| --- | --- |
| Derivation | Stable unsigned 32-bit account index, separate from fresh signing session; project adaptation of manuscript session-based derivation. |
| Secret/rerandomizer | Rounded Gaussian root; bounded uniform child offset; differs from the manuscript distributions described in project analysis. |
| Rounding | Shifts 37/40 and nearest rounded moduli, including `q_t=4001`; the original TRaccoon floor/nearest equality condition is not satisfied for the key rounding. |
| Hashes | SHAKE256 expansion, SHA3-256 private protocol hashes, Keccak-256 public key/challenge for EVM. These precise domains are project choices. |
| Authentication | Pairwise SHA3 tags from dealer seeds, following the alternative discussed in TRaccoon, rather than manuscript per-party signature keys. This is not a complete proof of this instantiation. |
| Bound and sizes | Widened-secret bound heuristic; pinned integer acceptance threshold; uncompressed 19,494-byte signatures. Published timing/security claims do not automatically transfer. |

## 2. Ring, parameters and representations

We calculate with polynomials whose coefficients wrap modulo q, and whose powers satisfy `X^512 = -1`. This makes polynomial multiplication a signed cyclic convolution.

\[
R=\mathbb Z[X]/(X^{512}+1),\qquad R_q=R/qR,\quad
A\in R_q^{5\times4},\ s\in R_q^4,\ e\in R_q^5.
\]

| Parameter | Exact implemented value | Source |
| --- | --- | --- |
| n; k; ell | 512; 5; 4 | [params.ts](../../../packages/qd-crypto/src/params.ts#L12), constants, lines 12-22 |
| p1; p2; q | 33,292,289; 16,515,073; **549,824,583,172,097** | Same, lines 15-18 |
| Challenge weight omega | 19 distinct positions, signs ±1 | Same, line 25 |
| nu_t; nu_w | 37; 40 | Same, lines 28-29 |
| q_t; q_w | round(q/2^37)=4001; round(q/2^40)=500 | Same, lines 31-32 |
| Root/error nominal standard deviation | sigma_t=2^20 | Same, line 35 |
| Per-signer ephemeral width | sigma_w(T)=2^42/sqrt(T), for exactly T active signers | Same, `sigmaW`, lines 37, 53-55 |
| Child constant bound D | 2^20; integers in [-D,D) | Same, line 44 |
| Counts and byte lengths | 1≤T≤N≤64; seed/session/message digest 32 bytes | Same, lines 47-50; [keys.ts](../../../packages/qd-crypto/src/keys.ts#L38), `assertThreshold`, lines 38-47 |

Canonical coefficient representatives are integers `0..q-1`, stored in TypeScript Float64 arrays. Individual coefficients are exactly representable because q<2^49; arbitrary coefficient products and squared norms are **not** therefore exact in Float64. TS/Go polynomial multiplication uses NTTs modulo p1 and p2 with CRT reconstruction. Scalar modular inversion uses exact integer arithmetic. See [field.ts](../../../packages/qd-crypto/src/field.ts#L7), `powMod`, `invMod`, `garner`, `mulModQ`, lines 7-54, and [poly.ts](../../../packages/qd-crypto/src/poly.ts#L19), `toNtt`, `fromNtt`, `matVec`, lines 19-69.

Define `ctr_q(x)=x` for x≤(q-1)/2 and x-q otherwise. Rounding and lifting are coefficient-wise:

\[
R_\nu(x)=\left\lfloor\frac{x+2^{\nu-1}}{2^\nu}\right\rfloor\bmod q_\nu,
\qquad L_\nu(v)=2^\nu v\bmod q.
\]

Source: [poly.ts](../../../packages/qd-crypto/src/poly.ts#L111), `roundPoly`, `liftPoly`, lines 111-125; centered representation: [field.ts](../../../packages/qd-crypto/src/field.ts#L41), lines 41-43. These definitions, including the final wrap, must be reproduced exactly, not replaced with a library's preferred rounding convention.

## 3. Sampling and key generation

Let `RG_sigma` denote this implementation's sampler: Marsaglia polar sampling from 53-bit CSPRNG-derived uniforms, floating-point transcendental functions, multiplication by sigma and `Math.round`, then reduction modulo q. It approximates a rounded continuous Gaussian; it is not an exact discrete Gaussian sampler. Rejection branches and floating-point operations have no constant-time guarantee. Randomness comes from `crypto.getRandomValues`.

Sources: [sample.ts](../../../packages/qd-crypto/src/sample.ts#L10), `randomBytes`, `Uniform53.next`, `gaussianPoly`, `gaussianVec`, lines 10-57. The accessible TRaccoon paper discusses rounded-Gaussian analysis in Appendix F; that does not automatically bound this finite-precision sampler, all its calls or its side channels.

The dealer samples and computes:

\[
\begin{aligned}
\mathrm{seedA},ch&\leftarrow\{0,1\}^{256},\quad A=\mathrm{ExpandA}(\mathrm{seedA}),\\
s&\leftarrow RG_{2^{20}}^{n\ell},\quad e\leftarrow RG_{2^{20}}^{nk},\quad t_{full}=As+e\pmod q,\\
P(Y)&=s+\sum_{m=1}^{T-1}a_mY^m,\quad a_m\leftarrow U(R_q^\ell),\quad s_i=P(i),\quad i=1,\ldots,N.
\end{aligned}
\]

Source: [keys.ts](../../../packages/qd-crypto/src/keys.ts#L69), `dealerKeyGen`, lines 69-105. Higher coefficients are expanded from one random coefficient seed using independently labeled XOF inputs. The dealer also samples **N² directed 32-byte seeds** `seed[i,j]`; participant i receives its row and column, plus `seedA`, **unrounded** `tFull` and `ch`. Despite its type name `MasterPublic`, the unrounded root object is confidential participant material in this design; it must not be indiscriminately published.

The helper XOF absorbs `u8(domainLength)||UTF8(domain)||fixedLengthParts` into SHAKE256. Uniform coefficients use 49-bit rejection sampling; small coefficients use masked 21-bit values minus D. Matrix entry A[r,c] uses `Xof("QD-A",seedA,u8(r),u8(c))`. Sources: [sample.ts](../../../packages/qd-crypto/src/sample.ts#L71), `Xof`, lines 71-132; [raccoon.ts](../../../packages/qd-crypto/src/raccoon.ts#L62), matrix expansion, lines 62-77. `QD-shamir` with coefficient-seed/u32 degree separates the Shamir expansion.

## 4. Derivation and reconstruction

For stable account index a, the chaincode generates a degree T-1 polynomial f_a with a short constant and uniform higher coefficients:

\[
\rho_a=\mathrm{SHA3\!\! -256}(\texttt{QD-rho}\|ch\|\mathrm{u32be}(a)),\quad
s_{a,i}=s_i+f_a(i),\quad t_a=R_{37}(t_{full}+Af_a(0)).
\]

`f_a` coefficient m is expanded under `QD-f`, rho_a and u32be(m). The public key is `(seedA,t_a)`. Sources: [keys.ts](../../../packages/qd-crypto/src/keys.ts#L116), `rerandomizer`, `derivePublicKey`, `deriveShare`, `accountPublicKey`, lines 116-155. [Derivation analysis](04-STATELESS-DERIVATION.md) explains its distribution and privacy limitations.

For strictly increasing active indices S of size exactly T:

\[
\lambda_i=\prod_{j\in S\setminus\{i\}}\frac{j}{j-i}\pmod q,
\qquad \sum_{i\in S}\lambda_i s_{a,i}=s+f_a(0).
\]

Source: [field.ts](../../../packages/qd-crypto/src/field.ts#L57), `lagrangeAtZero`, lines 57-67, and `evalVecPoly` in [keys.ts](../../../packages/qd-crypto/src/keys.ts#L51), lines 51-60. Although q is composite, the scalar differences between allowed indices are units modulo both primes. Do not model R_q as a field or silently replace this with arbitrary-index Shamir sharing. Algebraic support for T=1 does not make it a distributed custody policy. Application approval policy uses ceil(N/2); native-chain quorum rules have additional restrictions.

## 5. Signing rounds and domains

A signing request has sid (32 fresh bytes), ordered S, account index a and a 32-byte message digest M. The cryptographic context is `sid||u8(S[0])||...||u8(S[T-1])||M||u32be(a)`. Chain, wallet and membership authorization are application responsibilities; their binding must be checked in the approved message/context, not inferred from the primitive alone.

Write `F(seed,sid)` for a length-ell uniform vector expanded with `QD-PRF`. In round 1 each signer samples r_i and e_i at sigma_w(T), and sends a commitment plus row mask:

\[
w_i=Ar_i+e_i,\quad m_i=\sum_{j\in S}F(\mathrm{seed}[i,j],sid),\quad
C_i=\mathrm{SHA3\!\! -256}(\texttt{QD-cmt}\|ctx\|u8(i)\|\mathrm{enc}_q(w_i)).
\]

Source: [signing.ts](../../../packages/qd-crypto/src/signing.ts#L110), `context`, `commitmentHash`, `prfVec`, lines 110-129; `QdParty.round1`, lines 202-220. The local sid is burned before sampling.

In round 2, parties reveal w_i and authenticate their ordered round-1 view. `d1=SHA3-256("QD-C1"||ctx||ordered(i,C_i,enc_q(m_i)))`. A pairwise MAC key is `SHA3-256("QD-MACKEY"||seed[low,high]||seed[high,low])`; tags are `SHA3-256("QD-R2"||key||d1||u8(from)||u8(to))`. This is the implemented prefix-keyed hash construction, **not HMAC**. Its exact instantiation needs review. Sources: `round1Digest`, `macKey`, `macTag`, lines 118-147; `QdParty.round2`, lines 223-242. Pairwise authentication presumes correct shared seeds and authenticated setup.

After checking every opening and its incoming tags, round 3 computes:

\[
w=R_{40}\!\left(\sum_iw_i\right),\quad c=\mathrm{Challenge}(H_{vk}(pk),M,w),\quad
z_i=c\lambda_i s_{a,i}+r_i+\sum_{j\in S}F(\mathrm{seed}[j,i],sid).
\]

Source: [signing.ts](../../../packages/qd-crypto/src/signing.ts#L245), `QdParty.round3`, lines 245-277. It drops local round state before releasing z_i. The combiner cancels row/column masks:

\[
z=\sum_i z_i-\sum_i m_i=c(s+f_a(0))+\sum_i r_i,\quad
y=R_{40}(Az-cL_{37}(t_a)),\quad h=(w-y)\bmod500.
\]

Sources: `combine`, lines 306-328; [raccoon.ts](../../../packages/qd-crypto/src/raccoon.ts#L149), `commitmentFromResponse`, lines 149-157; `hint`, lines 225-231. All ring sums/products are modulo q. Final verification is mandatory before combination returns. TypeScript combination's opening-check omission is documented separately in [02](02-CROSS-LANGUAGE-CONSISTENCY.md).

Challenge generation is exact and ordered: `H_vk=Keccak256("QD-VK-v1"||encodePublicKey(pk))`; seed=`Keccak256("QD-Hc-v1"||H_vk||M||enc_u16(w))`. Hash `seed||u32be(counter)` starting at zero; scan each 32-byte block as 16 big-endian u16 words. Use low 9 bits for position and bit 15 for negative sign; skip already selected positions until 19 remain. Challenge comparison preserves **selection order**, not just the resulting polynomial. Source: [raccoon.ts](../../../packages/qd-crypto/src/raccoon.ts#L85), domains, encoders, `publicKeyHash`, `challenge`, lines 85-142.

## 6. Verification and exact bound

A public signature is `(c,z,h)`. Verification requires canonical shapes/ranges, 19 distinct challenge positions and:

\[
\sum\mathrm{ctr}_q(z)^2+\sum\mathrm{ctr}_q(L_{40}(h))^2
\ \le\ \boxed{392795713433239459143880802304},
\]

followed by equality of c and the ordered challenge recomputed from `(y+h) mod500`. Source: [raccoon.ts](../../../packages/qd-crypto/src/raccoon.ts#L170), `wellFormed`, `signatureNormWithinBound`, `verify`, lines 170-221. Center **after modular lifting**; h near 499 wraps around q/2. An ordinary signed-h norm is different.

The source's approximate bound formula is:

\[
\widehat\sigma_s=\sqrt{2^{40}+D^2/3},\quad
\widehat B=e^{1/4}(19\widehat\sigma_s+2^{42})\sqrt{512(5+4)}
+(19\cdot2^{37}+2^{41})\sqrt{512\cdot5}.
\]

Source: [params.ts](../../../packages/qd-crypto/src/params.ts#L58), lines 58-75. The integer boxed threshold is authoritative for interoperability; recomputing it through platform floats is prohibited. Its equality across verifiers is established by source inspection; **its sufficiency, failure probability and security level for the custom distributions remain unproved**. Squaring 49-bit values and accumulating thousands of them requires exact wide integers.

## 7. Canonical serialization and session lifecycle

| Object | Implemented canonical bytes | Source |
| --- | --- | --- |
| Public key | seedA[32], then k*n big-endian u16 coefficients <4001; **5152 bytes** | [raccoon.ts](../../../packages/qd-crypto/src/raccoon.ts#L89), lines 89-103; [encoding.ts](../../../packages/qd-crypto/src/encoding.ts#L76), `decodePublicKey`, lines 76-82 |
| Signature | 19 big-endian u16 challenges (bit15 sign; bits9-14 zero; position bits0-8); ell*n big-endian 7-byte z<q; k*n big-endian u16 h<500; **19494 bytes** | `encodeSignature`, `decodeSignature`, lines 28-74 |
| Private key share | `QDKS`, version1,index,T,N; share vector; seedA; tFull; chaincode; outgoing then incoming seeds; **32328+64N bytes** | `keyShareBytes`, `encodeKeyShare`, `decodeKeyShare`, `assertShareShape`, lines 88-175 |
| Root fingerprint | SHA3-256 of domain `QD-master-fingerprint-v1`, u8(T,N), seedA, encoded tFull, ch | `masterKeyFingerprint`, lines 182-192; fingerprint is not a VSS proof |
| Signing rounds | R1: 14368 bytes; R2: 17920+(T-1)*33 bytes; R3:14336 bytes | `round2Bytes` and round encoders/decoders, lines 205-250; sender identity is carried by the outer transcript |

Canonical byte decoders reject wrong lengths/ranges. Some internal object interfaces are less strict; direct-object behavior is not identical to byte validation. Public verification rejects repeated positions even if a decoder has only checked their range.

Freshness is separate from stateless derivation. `QdParty` refuses sid reuse in memory; the browser worker persists burned sid values before round 1 and does not persist secret round randomness. Reload means abort and restart with a new session, not reconstructing an old ephemeral state. Sources: [signing.ts](../../../packages/qd-crypto/src/signing.ts#L187), lines 187-220, 273-295; [key-worker.ts](../../../apps/web/src/lib/key-worker.ts#L99), `burnRaccoonSid`, lines 99-113, signing path lines 1005-1020. Native Bitcoin/Hedera have additional versioned fresh-contribution handling under [ADR 0024](../../adr/0024-native-shared-wallet-release-hardening.md). A stale backup must never revive old masks, consent or round state.

This is a source-derived protocol description. Correctness tests, Gaussian sampling analysis, leakage/signature-budget proofs and independent implementation/contract review remain separate obligations.
