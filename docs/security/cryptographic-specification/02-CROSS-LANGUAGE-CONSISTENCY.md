# Cross-language consistency and evidence

**Baseline:** `26a8208`, 7 December 2026. This is source/vector inspection, not a new execution of the test suites. Equations and byte definitions are in [01](01-EXISTING-RACCOON-SPECIFICATION.md).

## 1. Parameter and verification matrix

| Item | TypeScript browser implementation | Go public backend implementation | Solidity verifier | Assessment |
| --- | --- | --- | --- | --- |
| Ring | n=512, q=549824583172097, k=5, ell=4 | Same | Same target ring | Consistent constants |
| CRT primes | 33292289,16515073 | Same | Uses separate large NTT modulus internally | Different arithmetic strategy; not a parameter mismatch |
| Matrix expansion | SHAKE256 with length-prefixed `QD-A`, seedA,row,column; 49-bit rejection | Same | Same expansion, stored in contract | Matches by source and existing matrix tests |
| Rounded moduli/shifts | 4001/500,37/40 | Same | Same | Project-specific rounding caveat remains |
| Challenge | Keccak domains; 19 ordered signed distinct positions | Same | Same | Matches by source; not an independent proof |
| Signature/PK | 19494/5152 bytes, canonical big-endian | Same | Same | Shared encoding contract |
| Norm threshold | 392795713433239459143880802304 | Same | Same | Exact common integer |
| Norm arithmetic | BigInt after canonical validation | uint64 multiplication into exact high/low 128-bit sum, then big.Int comparison | uint256 exact sum | No Float64 acceptance after checkpoint fix |
| Lifted hints | Multiply by 2^40 mod q, then center | Same centered magnitude | Equivalent lift/center because h<500 | Includes modular wrap |
| Final verification | Reconstruct y, add h mod500, regenerate challenge | Same | Same | Intended matching acceptance on canonical inputs |
| Dealer, derivation, signing | Implemented | Not implemented; public-only service | Not implemented | These are not three independent implementations of setup/signing |
| Round-2 pairwise tags | Signers create/check with private seeds | Cannot check MACs; lacks seeds | Not part of final signature | Expected trust boundary, not missing private-key access |

Source anchors: [TS params](../../../packages/qd-crypto/src/params.ts#L12), lines 12-75; [TS verifier](../../../packages/qd-crypto/src/raccoon.ts#L62), lines 62-231; [Go](../../../services/wallet-api/internal/qdraccoon/qdraccoon.go#L23), constants 23-50, expansion 237-289, challenge 312-367, response/norm/verification 370-463, encoding 507-555; [Solidity](../../../contracts/src/QdRaccoonVerifier.sol#L29), constants 29-50, expansion 88-99 and 163-225, verify 109-125, `_verify` 349-376, challenge loading 378-406, z/h norm 409-446, row evaluation 449-510, challenge regeneration 513-549.

## 2. Arithmetic reasoning

The Solidity transform modulus is `0xffffffffffffffffffffffffff9c01`, approximately 2^120. It is **not** the lattice modulus q. The contract computes integer convolutions using this larger modulus and reduces recovered centered coefficients modulo q. A conservative coefficient bound is:

\[
4\cdot512\cdot q^2+19q<2^{110}<P/2.
\]

This prevents the intended integer convolution from wrapping ambiguously modulo P under canonical input bounds. The computed expression has 109 bits. This explains the arithmetic design, not all assembly correctness or all accumulator safety. Source: [QdRaccoonVerifier.sol](../../../contracts/src/QdRaccoonVerifier.sol#L27), design comments/constants, NTT functions 286-332 and `_row` 449-510. Fresh compilation, artifact comparison, fuzzing and invariant review remain necessary.

The recent TypeScript correction uses BigInt for the **public norm predicate**, retaining the approximate helper only for diagnostics. Floating-point accumulation previously mapped distinct near-boundary sums to the same value. The regression vectors are synthetic norm cases, not valid forged signatures. There is no demonstrated unauthorized spend in that finding. See [exact-verification record](../../changes/2026-12-07-raccoon-exact-verification.md).

## 3. Differences and gaps to retain for review

| ID | Exact difference | Consequence / action required before release |
| --- | --- | --- |
| XL-01 | TS `combine` orders R1/R2/R3, forms a signature and verifies it, without checking C_i against R2 openings. Go `Combine` explicitly checks `OpensCommitment` first. | Altering only a commitment can make transcript acceptance differ while leaving a valid final signature unchanged. Honest TS `round3` checks openings before responses. Add an adversarial parity test and decide the common transcript contract in a later approved fix; this phase changes nothing. |
| XL-02 | Solidity requires the matrix to have been expanded/cached; otherwise verification reverts `MatrixNotReady`. TS/Go expand locally. | Deployment/readiness state must be validated separately from invalid-signature handling. An uncached key is not an algebraically invalid signature. |
| XL-03 | Strict byte decoders enforce canonical ranges; TS signing helpers accept some internal vectors with `Infinity` as the bound. | Untrusted network input must pass canonical decoders. Define whether direct internal APIs must also reject these values; do not claim all malformed-object behavior matches wire behavior. |
| XL-04 | Public vectors are generated by project TypeScript; Go and contract tests use it as the reference. | Useful interoperation evidence can share a common specification error. Obtain an independent reference/equation oracle and published-suite vectors after the suite is pinned. |
| XL-05 | On-chain tests consume committed artifacts; the arithmetic-fix record did not perform a fresh Solidity build. | Those results do not establish current source-to-bytecode reproducibility. Require a later reproducible compile and artifact comparison. |
| XL-06 | Setup distribution, derivation and sampler behavior have no independent Go/Solidity counterpart. | Verifier parity cannot validate their secrecy, correctness tails or malicious-security claims. |

XL-01 sources: [TS `combine`](../../../packages/qd-crypto/src/signing.ts#L306), lines 306-328; TS `round3`, lines 245-261; [Go `Combine`](../../../services/wallet-api/internal/qdraccoon/qdraccoon.go#L672), lines 672-715. XL-02 source: contract `verify`, lines 109-125. XL-03: TS `checkVec`, lines 165-170, `round2/3`, lines 223-261; [wire decoders](../../../packages/qd-crypto/src/encoding.ts#L205), lines 205-250.

## 4. Existing test evidence and its limits

| Evidence inspected | What it exercises | What it does not establish |
| --- | --- | --- |
| [qd-crypto tests](../../../packages/qd-crypto/test/qd-crypto.test.ts#L64) | CRT/NTT against integer/schoolbook references, rounding, interpolation, derivation, signing, tampering, sid reuse | Published proof compatibility, entropy quality, constant time |
| [round tests](../../../packages/qd-crypto/test/rounds.test.ts#L71) | Serialized 2-of-3 pairs, all ten 3-of-5 subsets, wrong count, openings, MAC split view, corrupted responses, different sids, canonical encodings | Dealer-free generation; general malicious security |
| [key generation tests](../../../packages/qd-crypto/test/keygen.test.ts#L52) | Dealer share structure, pairwise seeds, reconstruction, encoding, fingerprint differences | A test where T-1 shares fail to reconstruct is not an information-theoretic/computational secrecy proof |
| [TS norm cases](../../../packages/qd-crypto/test/norm-boundary.test.ts#L25), [Go norm cases](../../../services/wallet-api/internal/qdraccoon/norm_boundary_test.go#L12) | Shared below/at/above boundary and lifted-hint behavior | Ability to create an accepted signature above the bound |
| [Go vector tests](../../../services/wallet-api/internal/qdraccoon/qdraccoon_test.go#L85) | Combine/verify and rejection using public 2-of-3/3-of-5 transcript fixtures | Independent cryptographic derivation of vectors |
| [Anvil tests](../../../packages/qd-account/test/onchain.test.ts#L1) | TS signatures against local deployed verifier/account, matrix/NTT checks and execution guards | Public-network funding, production deployment, fresh artifact provenance |

Historical 7 December record: 61 qd-crypto tests, 9 smart-account tests, 143 wallet-core, 37 Bitcoin, 13 Hedera and 32 RPC tests passed (295 total); 13 optional cases skipped; Go public-verifier suite and 12 typecheck tasks passed. These are the previous focused run's results, **not rerun in Phase 2**. No expensive tests, frontend build or live transactions were executed here.

Acceptance targets for resolving these gaps are in [09](09-ACCEPTANCE-TEST-SPECIFICATION.md). No discrepancy was silently repaired.
