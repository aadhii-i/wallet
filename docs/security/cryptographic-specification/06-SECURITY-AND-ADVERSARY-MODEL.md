# Intended DKG security and adversary model

**Status:** proposed requirements, not properties already proved by the wallet. No candidate is selected. A construction with weaker or different guarantees requires an explicit scope decision; tests cannot upgrade its theorem.

## 1. Authorities and intended threshold

N denotes independently operated participants, T the required signing quorum, and t the supported corrupt-participant bound. Intended confidentiality/unforgeability starts with t≤T-1. This does **not** imply robustness: if N-t<T, honest parties cannot sign alone, and even when enough honest parties exist an identifiable-abort protocol may require a restart.

Initial compatibility targets are 2-of-3 and 3-of-5, including active malicious behavior. Claims for all 1≤T≤N≤64 need separate parameter/model evidence. A user controlling several devices is several protocol indices but not necessarily several independent trust domains. The coordinator is not counted as an honest signer merely because it runs the relay.

For an initial proof target, require static malicious corruption, rushing scheduling, concurrent unrelated ceremonies and a malicious relay/coordinator. Quantum resistance must be established in the selected construction's actual oracle/assumption model. Adaptive corruption and proactive security are separate capabilities; do not advertise them from a static proof or a share-refresh function alone. A quantum adversary may retain public transcripts for later attacks.

## 2. Threat and control matrix

| Threat | Required property / proposed control | Evidence boundary |
| --- | --- | --- |
| Below-threshold collusion | Participant views do not reveal enough authority to forge; bound includes setup, derived keys and signing leakage. | Requires a protocol proof and parameters, not reconstruction tests alone. |
| Malicious coordinator | Cannot replace roster, keys, parameters, qualification or result; may delay/drop traffic but cannot cause divergent accepted results. | Authenticated participant agreement required; TLS and a database flag are insufficient. |
| Impersonation | Enrollment binds human-approved member/device identity to its encryption/auth keys and ceremony role. | Current P-256 path is classical; release identity upgrade open. |
| Equivocation | Honest parties accept the same canonical transcript/result or detect conflict and abort. | Must implement the chosen reliable-broadcast/agreement assumptions, not assume them from server ordering. |
| Replay/substitution | Every message binds suite, provider protocol, wallet, epoch, roster/config digest, ceremony ID, sender, recipient scope and round/sequence. | Engineering requirement plus proof-compatible message composition. |
| Invalid contributions | Check consistency and required shortness/distribution relations before use. | The selected VSS/DKG proof defines the checks; hash equality is not a shortness proof. |
| Bias/grinding | Seed generation and contribution timing prevent unacceptable adaptive key choice; selective abort/grinding accounted for. | Commit/reveal alone does not promise unbiased completion under aborts. |
| Dropout/DoS | Bounded buffers/timeouts; safe abort; no unauthorized lowering of threshold. | Liveness only within documented synchrony/availability bounds. |
| False blame | Accepted blame evidence cannot frame an honest participant within the selected model. | A timeout is not cryptographic proof of cheating in an asynchronous network. |
| Restart/rollback | New ceremony ID, fresh entropy and cleared pending material; no reuse of exposed seeds, masks or failed contributions. | Secure resume only if explicitly specified and reviewed. |
| Temporary-state exposure | Minimize lifetime, isolate computation, forbid logs/crash telemetry with secrets; destroy on cancel/finalize. | JS erasure is best effort; memory compromise remains a residual risk. |
| Downgrade | Reject unapproved suite/provider/capability combinations and mixed-version transcripts. | No fallback to dealer setup, plaintext delivery or P-256-only release authentication. |
| Recovery/replacement | Recover one permitted share with epoch/policy checks; authorized revocation and rotation, not database-only replacement. | Recovery and migration security is separate from DKG correctness. |

## 3. Communication and identity assumptions

A channel must provide confidentiality where contributions are private, endpoint authentication, integrity and replay binding. Broadcast must additionally provide the selected protocol's consistency/agreement semantics. An authenticated message can still be sent differently to different recipients; signed equivocation evidence and final digest comparison are necessary, and may be insufficient for a protocol requiring stronger reliable broadcast.

Current X-Wing HPKE delivery is hybrid encryption, not a complete identity protocol. Current device signatures and phrase-derived recovery identities are P-256; sources: [keygen.go](../../../services/wallet-api/internal/sharedwallet/keygen.go#L88), signed enrollment/ack contexts; [recovery/index.ts](../../../packages/wallet-core/src/recovery/index.ts#L53), `deriveRecoveryKey`, `signRecoveryMessage`, lines 53-65. A local development harness may use explicitly labeled classical test identities, but cannot claim resistance to a quantum attacker impersonating participants.

Before release, specify and independently review a versioned hybrid or post-quantum signature-based enrollment/authentication profile, including verification rules, root trust, out-of-band roster verification, device revocation, recovery, migration and downgrade rejection. ML-DSA is a standardized signature primitive ([FIPS 204](https://doi.org/10.6028/NIST.FIPS.204)); adopting it is a possible design ingredient, **not a selection or a protocol proof**. A hybrid policy must define which signatures are required and why it remains secure if a classical component fails. HPKE X-Wing does not replace this step.

## 4. Endpoint and storage assumptions

An actively compromised signing device can steal its share or authorize a malicious transaction as that participant. DKG cannot repair a malicious application origin, malicious update or simultaneous compromise of T participants. Separate devices, authenticated software delivery, native signing review, browser isolation and protected backups matter to actual independence.

AES-GCM and Argon2id protect stored ciphertext when passwords/keys and authenticated metadata are handled correctly. They do not solve atomic password changes, stale backup rollback, unsafe recovery-credential updates or unlocked secondary tabs. Those are existing release-plan issues, outside implementation scope here. No claim of Android Keystore protection is made for this browser baseline.

## 5. Established versus required

The repository has tested honest dealer-created signing, canonical parsing, several malicious transcript mutations and exact public norms. The QD manuscript model described by the project is passive/static. The accessible candidate literature provides guarantees only for its own definitions, distributions and channel assumptions; C4's robust variant has a stricter corruption/active-set condition. No theorem currently establishes this entire wallet's intended malicious/quantum model.

Release requires both a protocol security argument and end-to-end engineering evidence. It also requires honest chain-specific claims: Raccoon smart-account authority on EVM is a different enforcement boundary from conventional native Bitcoin/Hedera authority. This security model must be approved and mapped to the selected construction before implementation readiness is declared.
