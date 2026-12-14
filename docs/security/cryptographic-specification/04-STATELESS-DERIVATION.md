# Stateless deterministic derivation: correctness and proof obligations

**Baseline:** `26a8208`. Stateless means an account's key is reproducible from fixed protected root data and its account index, without synchronizing a counter that changes after every derivation. It does **not** mean the wallet has no secrets, backups, used-session records, addresses to discover or transaction state.

## 1. Exact construction

Let P have degree T-1 and P(0)=s. For unsigned a∈[0,2^32-1]:

\[
\begin{aligned}
\rho_a &= \operatorname{SHA3\!\! -256}(\texttt{QD-rho}\|ch\|u32be(a)),\\
f_a(Y)&=b_{a,0}+\sum_{m=1}^{T-1}b_{a,m}Y^m,\\
b_{a,0}&\leftarrow U(\{-D,\ldots,D-1\}^{n\ell}),\quad
b_{a,m>0}\leftarrow U(R_q^\ell),\\
P_a(Y)&=P(Y)+f_a(Y),\quad s_{a,i}=P_a(i),\\
t_{full,a}&=t_{full}+Ab_{a,0}=A(s+b_{a,0})+e,\quad
pk_a=(seedA,R_{37}(t_{full,a})).
\end{aligned}
\]

The arrows for b describe pseudorandom expansion from rho_a, not new entropy at every derivation. Coefficient m uses `Xof("QD-f",rho_a,u32be(m))`. Sources: [keys.ts](../../../packages/qd-crypto/src/keys.ts#L116), input check 116-119, `rerandomizer` 127-138, `derivePublicKey` 141-145, `deriveShare` 148-151, `accountPublicKey` 153-155; [sample.ts](../../../packages/qd-crypto/src/sample.ts#L122), `smallPoly`, 122-132. D=2^20.

Every participant with the same ch, root metadata, threshold and a constructs the same f_a and pk_a. Interpolation gives:

\[
\sum_{i\in S}\lambda_i s_{a,i}
=\sum_i\lambda_iP(i)+\sum_i\lambda_if_a(i)
=s+f_a(0),\qquad |S|=T.
\]

Sources: [field.ts](../../../packages/qd-crypto/src/field.ts#L57), `lagrangeAtZero`, 57-67; [keys.ts](../../../packages/qd-crypto/src/keys.ts#L51), `evalVecPoly`, 51-60. This is the demonstrated algebraic reason derived shares sign under their matching key. Uniform higher coefficients do not make the reconstructed short constant uniform modulo q.

There is one flat 32-bit account-index space. The Raccoon module does not implement a BIP-32 hardened/non-hardened hierarchy or a separate path component for every blockchain. Native Bitcoin/Hedera keys have their own derivation/policy context; sharing a UI does not merge those key systems. New path formats require explicit versioning and migration, not reinterpretation of old indices.

## 2. Distribution is changed

The child secret is s+b_0. Its law is a convolution of the implemented rounded Gaussian and a discrete uniform offset. It is neither the original Gaussian nor generally another exact Gaussian.

For one integer coordinate U uniform on [-D,D):

\[
\mathbb E[U]=-\tfrac12,\qquad \operatorname{Var}(U)=\frac{4D^2-1}{12}
=D^2/3-1/12.
\]

If s and U are independent, variances add; the exact variance of the finite-precision rounded sampler still needs analysis. `SIGMA_SESSION=sqrt(SIGMA_T²+D²/3)` in [params.ts](../../../packages/qd-crypto/src/params.ts#L64), lines 64-67, is an approximate second-moment model. It does not establish a Gaussian tail, a Rényi-divergence bound, a multi-key leakage reduction, or malicious-security bounds.

An elementary deterministic inequality is:

\[
\|s+b_0\|_2\le\|s\|_2+D\sqrt{n\ell},\qquad
\|c(s+b_0)\|_2\le\|c\|_1\|s+b_0\|_2=19\|s+b_0\|_2.
\]

This follows from the sampler's support and convolution norm inequality, not a published security reduction. It is deliberately not substituted for the current bound. A replacement bound must also cover root error, both rounding errors, summed ephemeral noise and desired failure probability across the **total** signature/account budget. A passing sample of signatures is not such a bound.

## 3. Confidentiality and linkability

All enrolled participants receive ch in their encrypted shares. The backend is not intended to know it. A participant that possesses ch and a child share can subtract f_a(i) to recover its own root share. There is no hardened child-compromise containment in this mechanism. This does not give one participant the full root secret when T>1.

There is also a direct public linkage independent of ch: `derivePublicKey` reuses the root's seedA; `encodePublicKey` places that same 32-byte seed at the beginning of every child public key. Therefore publicly revealed keys derived from one root can be grouped by seedA. Source: [keys.ts](../../../packages/qd-crypto/src/keys.ts#L141), 141-145; [raccoon.ts](../../../packages/qd-crypto/src/raccoon.ts#L101), `encodePublicKey`, 101-103. Stable account/address reuse adds ordinary transaction linkability.

This contradicts a blanket claim that these encoded child keys are unlinkable without ch. It does not establish a signing forgery. A proof using a globally shared public A has different assumptions from per-wallet seedA. Changing matrix generation would affect child-key equations, formats and deployed accounts and is **not implemented or approved by this document**.

## 4. Recovery and signing state

The root share backup must preserve ch, seedA, tFull, index,T,N and relevant directed seeds, together with wallet/epoch/policy context. A personal recovery phrase derives escrow keys and native HD keys; it does not regenerate randomly dealer-generated Raccoon shares without the saved ciphertext. See [recovery derivation](../../../packages/wallet-core/src/recovery/index.ts#L53), lines 53-72; [share backup](../../../packages/wallet-core/src/qd-shares/backup.ts#L81), export/import; [share encoding](../../../packages/qd-crypto/src/encoding.ts#L117), 117-175.

Deriving account a again is safe by design. Reusing sid/r_i for a new signing attempt is a different, dangerous operation: pairwise masks repeat, exposing additional relations between shares. Existing sid burns and fresh native participant contributions are engineering defenses; restoration, parallel devices and rollback still require adversarial testing. Never back up ephemeral signing randomness as resumable root data.

## 5. What a DKG root must satisfy

| Requirement | Why it is needed |
| --- | --- |
| Same reconstruction map over this R_q and allowed indices | Current lambda_i and response equations must still cancel to the child root. |
| Reviewed short-root/error joint distribution | Equal public-key shape does not imply equal security or valid norms. Summing N independent sigma_t secrets widens the law; dividing widths is not an exact discrete-distribution proof. |
| Compatible confidential tFull relation | Current child public-key calculation uses the unrounded relation, not only a rounded verification key. |
| Same protected deterministic ch and domain/version rules | Participants must derive identical coefficients; the relay must not substitute another path. |
| Correct directed seed agreement and freshness | Current response masking/MAC checks depend on endpoint agreement. |
| Security under derived-key leakage and repeated signing | A proof for one root key cannot automatically cover correlated deterministic child keys. |

Until those requirements have evidence, DKG-to-derivation compatibility is open. A new short-share construction may be attractive, but its own reconstruction and leakage proof must encompass child derivation, or a reviewed signing/derivation migration must replace this mechanism explicitly.
