# ADR 0027: Distributed key generation for Threshold Raccoon

**Date:** 5 December 2026

**Status:** Accepted for testnet. Implemented behind `ENABLE_DKG` (off by default; refused in production unless `DKG_ALLOW_UNREVIEWED=true`) and, where enabled, the default setup in the UI (the trusted dealer remains selectable). **Needs external cryptographer review before any use beyond testnet.**

## Problem

Shared-wallet keys are made by a trusted dealer ([ADR 0018](0018-shared-wallet-trusted-dealer-keygen-and-hpke-share-delivery.md)):
`dealerKeyGen` in `packages/qd-crypto/src/keys.ts` samples the master secret
`msk`, the key noise `e`, the matrix seed, all pairwise seeds and the chain
code on **one device**, then deals the shares. That device sees `msk` and, if
compromised or dishonest during setup, can sign alone. ADRs 0014, 0017, 0019
and 0024 list this as the main open weakness of shared wallets.

## Decision: "contribute and add"

Every party contributes a piece of the key; the pieces are added. Nobody ever
holds `msk = Σ msk_i`.

### Why the key keeps the dealer's distribution

Each party samples `msk_i` and `e_i` from a rounded Gaussian of width
`σ_t/√n` (`dkgSigma`). A sum of `n` independent Gaussians of variance
`σ_t²/n` is a Gaussian of variance `σ_t²`; rounding adds `n/12`, which is
negligible at `σ_t = 2^20`. The smallest piece (n = 64) still has width
`2^17`, far above the range where sums of rounded Gaussians stop being
close to Gaussian. The protocol already uses the same idea for signing:
each signer's commitment randomness has width `σ_w,total/√T`
(`params.ts`, `sigmaW`).

Therefore `tFull = Σ t_i = A·msk + Σ e_i` has the dealer's distribution, and
**the signing protocol, `NORM_BOUND`, the encodings, the master fingerprint
and the deployed `QdRaccoonVerifier` are unchanged**. A DKG key is an
ordinary `KeyShare`.

### Protocol

All hashes and XOFs are domain-separated with `QD-dkg-…` labels. Party
indices are `1..n`; values are combined in canonical index order.

| Round | Party i sends | Public? |
|---|---|---|
| R0 | X-Wing encryption key (existing) | yes |
| R1 | `cR_i = SHA3-256("QD-dkg-commit-r" ‖ u32(i) ‖ r_i)`, `r_i` 32 random bytes | yes |
| R2 | `r_i`; everyone checks it against `cR_i`, then `seedA = SHA3-256("QD-dkg-seedA" ‖ u32(n) ‖ r_1 ‖ … ‖ r_n)` and `chaincode = SHA3-256("QD-dkg-chaincode" ‖ u32(n) ‖ r_1 ‖ … ‖ r_n)` | yes |
| R3 | `cT_i = SHA3-256("QD-dkg-commit-t" ‖ u32(i) ‖ enc(t_i))` with `t_i = A·msk_i + e_i`; and to each party j an HPKE envelope with `share_{i→j} = P_i(j)` (Shamir polynomial `P_i(0) = msk_i`, uniform higher coefficients from `XOF("QD-dkg-shamir", seed_i, i, m)`) and the pairwise seed `seed_{i,j}` | commitment public; envelopes sealed |
| R4 | `t_i`; everyone checks it against `cT_i`, then `share_j = Σ_i share_{i→j}`, `tFull = Σ_i t_i`, `seedsIn[j][i] = seed_{i,j}`; each party signs an ack over `(keygenId, membershipVersion, fingerprint)` | yes |
| R5 | Trial signing by every covering T-subset (so each party's share is used) of `SHA3-256("QD-dkg-trial-msg|" ‖ keygenId ‖ "|" ‖ fingerprint)` with sid `SHA3-256("QD-dkg-trial-sid|" ‖ keygenId ‖ "|" ‖ set)` and the reserved derivation index `0xFFFFFFFF`; the **server** combines and verifies each signature with the ordinary combiner and verifier | yes |

Any mismatch, missing message or timeout fails the ceremony; nothing becomes
active.

**Deviation from the brief:** the brief committed to `H(r_i ‖ t_i)` in one
round. That is impossible: `t_i` needs `A`, which only exists after every
`r_i` is revealed. The protocol therefore uses two commit-and-reveal steps
(R1/R2 for `r_i`, R3/R4 for `t_i`). The commitment to `t_i` before any
reveal prevents rogue-key cancellation (choosing `t_i` after seeing the
others').

### Security model

- **Confidentiality:** `msk` stays unknown to every coalition that excludes
  at least one honest party, because the honest party's `msk_i` is fresh and
  never sent in the clear. This removes the single point of trust.
- **Integrity: semi-honest, as before** ([ADR 0019](0019-networked-threshold-raccoon-signing-and-qdaccount-execution.md)).
  There is no verifiable secret sharing: a party can send shares that do not
  match its `t_i`. It cannot learn `msk` that way, but it makes setup fail.
  R5 detects this (prototype test (e)).
- **Joint randomness:** `seedA` and the chain code depend on every `r_i`, and
  each `r_i` is committed before any is revealed, so no party chooses them.
- **Denial of service:** any party can abort any round. The ceremony fails
  and can be restarted; the cause is recorded per party.
- **The server** relays commitments, reveals and sealed envelopes. It cannot
  open envelopes. It could withhold or reorder messages (denial of service)
  but cannot alter them undetected: reveals are checked against commitments,
  and envelopes are authenticated.

## Phase 0 results (5 December 2026)

`packages/qd-crypto/src/dkg.ts` and `test/dkg.test.ts`; all 64 qd-crypto
tests pass.

| Check | Result |
|---|---|
| (a) DKG keys 2-of-2, 2-of-3, 3-of-4, 3-of-5, 4-of-6, 4-of-8, 8-of-8 sign and verify with the unchanged `verify` and `NORM_BOUND` (derivation indexes 0 and 7) | pass |
| (b) `msk` distribution, DKG (12 288 coefficients) | sd/σ_t = 1.0027, mean/σ_t = 0.0013, kurtosis 3.059, beyond 3 sd 0.309 % |
| (b) `e` distribution, DKG (15 360 coefficients) | sd/σ_t = 1.0010, mean/σ_t = 0.0047, kurtosis 3.021, beyond 3 sd 0.280 % |
| (b) dealer baseline, `msk` / `e` | sd/σ_t 0.9933 / 0.9989; kurtosis 3.046 / 2.923 |
| (c) signing success, 12 signatures each | DKG 12/12, dealer 12/12 |
| (c) signature norm / `NORM_BOUND` | DKG avg 0.4787 (max 0.4910); dealer avg 0.4796 (max 0.4899) |
| (d) 3-of-5: every T-subset reconstructs the same short secret; fingerprints and pairwise seeds agree | pass (10 subsets) |
| (e) wrong `r` reveal, wrong `t` reveal, forged share | all detected (the forged share by trial signing) |

The verifier contract is unaffected by construction (same public-key format,
same bounds), and the on-chain test confirms it (`packages/qd-account/test/onchain.test.ts`).

## Implementation (Phases 1–3, 5 December 2026)

| Layer | Where | What |
|---|---|---|
| Crypto | `packages/qd-crypto/src/dkg.ts` | rounds, wire formats (`t_i`: K·N·7 bytes; private message: share ‖ seed) |
| Device | `packages/wallet-core/src/qd-shares/dkg.ts` | per-round party state, sealed in `QdShareStore` (`dkgStates`, re-encrypted on password change); `msk_i` is never stored; envelopes `QDWallet-DkgEnvelope|v1|wallet|keygen|from|to|T|N|membershipVersion` |
| Worker | `apps/web/src/lib/key-worker.ts` (`qdDkg*`) | the trial sid, message and derivation index are derived in the worker; it signs only for the key it combined itself, and burns each sid |
| Server | `services/wallet-api/internal/sharedwallet/dkg.go`, migration 00020 | ceremony `mode`, table `shared_dkg_messages`; phase order, sizes, reveal-against-commitment checks, device-signed `combined` result over the digest of the envelopes that party received, trial verification; envelopes deleted at the end |
| Client | `packages/rpc/src/shared-dkg.ts` | `dkgStep`: one idempotent action per call |
| UI | `apps/web/src/features/shared/shared-wallets.tsx` | "Each member creates part of the key" is preselected when the server allows DKG; members press "Take part"; the page advances on its own |

After the trial signatures verify, the ceremony enters the existing
`awaiting_provisioning` step: each party stores its share and signs the usual
acknowledgement, whose envelope hash is the digest it already signed. The last
acknowledgement activates the key, exactly as for a dealt key.

Each party checks that the server returned its own `r_i` and `t_i` unchanged,
so the server cannot silently substitute a party's contribution; it can still
withhold messages (denial of service).

**Tests:** Go and TypeScript share fixed vectors for every hash and signed
message (also checked with Python `hashlib`); a DKG key's signatures verify in
Go and in `QdRaccoonVerifier` on Anvil; the store contract runs on memory and
Postgres; HTTP integration with real cryptography covers 2-of-3 and 3-of-5,
an offline member, a corrupted envelope, a wrong trial response (server fails
the ceremony) and a reveal that does not match its commitment; Playwright runs
a 2-of-3 ceremony in three browsers.

### Replacing an existing dealer-made key (migration 00021)

The owner can recreate an active dealer-made key with DKG ("Recreate key with
DKG"). `QdAccount` addresses derive from the key and the contract cannot
change its key, so the accounts get new addresses and each device's old share
is replaced. To avoid stranding funds the server refuses unless no native
custody depends on the key, no payment request is open, and every account
address of the active key holds no ETH on any chain it can read (checked at
the start and again just before the new key is handed out; if it cannot read
balances it refuses). The old key stays the wallet's key until every member
acknowledged the new one; open payment requests are then superseded. Shared
accounts only send ETH, so ETH is the only asset checked.

**Reload during the trial (2026-12-29).** Trial round state lives only in
worker memory and is never stored or reused. A device that reloads loses it,
so it asks the server to restart that trial set (`trial_restart`). The set then
signs again under the next attempt, with sid
`SHA3-256("QD-dkg-trial-sid|" ‖ keygenId ‖ "|" ‖ set ‖ "|" ‖ attempt)` (attempt
0 keeps the original form). Messages of an abandoned attempt are ignored and
refused. A restart is allowed only for the current attempt of a set whose last
round is not complete; after 7 restarts of one set the ceremony fails with
`trial_attempts_exhausted`. Restarting is safe: each attempt uses fresh
randomness under a new sid, and each sid's round 1 runs at most once on a
device (sids are burned), so no round state is ever used twice. Migration 00022
adds the `attempt` column.

**Limits:** every member must keep the page open until the ceremony finishes.
A reload before the trial step resumes from the sealed DKG state; a reload
during the trial restarts the affected sets as above.

## Rejected alternatives

- **Keep the trusted dealer:** leaves the main weakness open.
- **Full malicious security now (verifiable secret sharing with lattice
  zero-knowledge proofs):** no reviewed construction for Threshold Raccoon;
  much heavier. Future work.
- **Each party picks part of `seedA` directly:** a later party could choose
  its part after seeing the others'. Commit-and-reveal prevents this.

## Open items before mainnet

- External cryptographer review of this protocol and of the distribution
  argument.
- Verifiable secret sharing if the threat model must cover malicious
  parties during setup.
