# Proposed common DKG integration contract

**Design proposal only. No interface or implementation was added to application code.** Both our provider and Adhil's independent provider should be assessed against this boundary. It preserves his existing implementation; adoption or changes require review after a protocol is selected.

## 1. Separation of responsibilities

```mermaid
flowchart TB
  U[UI: explain roster, threshold, status and explicit consent] --> O[Local ceremony orchestrator]
  O --> C[Provider: cryptographic round state and verification]
  C -->|public or encrypted outbound frames| T[Transport adapter: relay and broadcast mechanism]
  T -->|authenticated canonical inbound frames| C
  C -->|own secret result handle only| S[Local encrypted storage adapter]
  C -->|public result and verification evidence| O
  O --> A[Participant agreement and atomic activation]
```

The provider never receives a network client, database administrator credential or UI component. Transport cannot read private outbound payloads. The UI cannot export a provider's raw contributions. The storage adapter seals a single local participant's result; it never receives an array of every participant's private shares.

“Provider-independent” means we can replace the integration module and rerun conformance tests. It does not mean two different mathematical protocols generate interchangeable shares.

## 2. Required identifiers and configuration

| Field | Proposed contract |
| --- | --- |
| Protocol ID/version | Exact named published construction and revision hash, including all local adaptations. Immutable during a ceremony. |
| Implementation ID/version | Identifies our or Adhil's provider and reviewed artifact. Distinct from mathematical protocol/suite. |
| Suite ID/parameter digest | Ring, dimensions, distributions, sampler specification, hashes/domains, rounding, norm, derivation, reconstruction, wire formats and signature budget. Reject unknown profiles. |
| Ceremony ID | Fresh 32-byte identifier plus wallet and membership epoch. Never reused after finalization or unsafe abort. Random generation is local/verified, not a coordinator promise. |
| Roster | Ordered member/device identity commitments and encryption/auth public keys; immutable index map. In the legacy-compatible profile indices are 1..N. |
| Thresholds | N, signing T, corruption t and any separate privacy/availability thresholds. No overloaded “threshold” integer hiding different meanings. |
| Purpose | New root, approved rotation, or separately supported refresh/reshare. Refresh/reshare default to unsupported. |
| Parameters/setup | Approved deterministic public-parameter generation and setup provenance. No unnoticed trusted setup or fixed malicious seed. |
| Context | Wallet, membership version, application domain and approved root/derivation profile. Private derivation metadata must not be placed in public context. |
| Policy/limits | Supported sizes, timing/network assumptions, message/storage caps and explicit cancellation behavior. |

The configuration digest covers the entire canonical public configuration. A participant independently verifies the roster and keys before starting. Backend identity assertions alone do not satisfy a malicious-coordinator model.

## 3. Lifecycle operations (semantic proposal)

| Operation | Input / output and requirements |
| --- | --- |
| Describe capabilities | Returns supported protocols/suites, N/T/t ranges, channel assumptions, proof model, resume/refresh/recovery support, encoding versions and resource limits. Claims need conformance evidence. |
| Initialize local ceremony | Takes approved configuration, local identity authorization and a CSPRNG dependency; returns an opaque local state handle. Must not generate a global secret and split it. |
| Process inbound | Parses a canonical frame, authenticates context/sender, checks phase/order, decrypts locally if necessary and runs protocol verification. Returns outbound frames, progress, or typed failure. |
| Advance | Runs a protocol-permitted local transition only when prerequisites are satisfied. No coordinator override of missing contributions. |
| Verify agreement | Validates the chosen protocol's qualification/complaint result and authenticated transcript/public-key agreement. Returns evidence; not a database success flag. |
| Finalize locally | After all cryptographic checks, stages **one** protected local share result plus public agreement metadata. Activation follows required participant confirmations and storage success. |
| Cancel / timeout | Burns the ceremony, rejects late frames, destroys temporary secret state and returns a safe public reason. A missing message is not automatically blame. |
| Destroy | Explicitly invalidates handles and attempts to wipe temporary buffers; erasure limitations are documented. |

Possible states: `configured → authenticated → running(round) → verified → locally-stored → agreed → active`; terminal `aborted`, `expired`, `failed`, `destroyed`. A participant must not sign with a merely staged result. The selected protocol determines whether key/qualification agreement precedes local storage; both must precede activation. No transition may manufacture a new active roster from partial completion.

## 4. Proposed canonical message boundary

The outer envelope must bind protocol/version, suite/config digest, ceremony ID, wallet/epoch, sender identity/index, message type/round/sequence, recipient scope, previous agreed transcript checkpoint and payload digest. Public and private messages are different types. For private messages the payload is authenticated ciphertext; neither logs nor transcript storage may contain its plaintext.

Proposed encoding discipline: a versioned fixed-order record; unsigned fixed-width big-endian integers; fixed-size binary digests/IDs; UTF-8 identifiers with an explicit byte-length prefix; length-prefixed payloads and roster arrays; rejection of duplicate, trailing, non-minimal or unknown mandatory fields. Numeric sizes, maximum lengths, enum values, authentication bytes and hash domains must be frozen in a **separate approved wire specification** after choosing the protocol. This document intentionally does not invent protocol-round payloads before that choice.

Every supported round must then have a byte-exact test vector, an accepted-size limit, sender/recipient rules and a hash/signature binding definition. A JSON object's property order, ambiguous string concatenation or a transport timestamp is not canonical consensus encoding. Existing dealer and signing formats remain unchanged.

Transcript hashing must distinguish public ordered records from confidential local evidence. A private-share plaintext must not be hashed/published casually: commitments need the selected hiding/binding argument. The relay can store ciphertext hashes and authenticated public frames. Reliable broadcast/consistency cannot be obtained solely by attaching a digest to the coordinator's chosen view.

## 5. Final result and validation contract

Public result: protocol/suite/config digests, immutable roster/index map, qualified set under the protocol's exact rules, group public key/derivation profile, transcript commitment, identity-confirmed agreement evidence, epoch and recovery-format version. If a protocol excludes participants, its resulting threshold/roster rules must be verified; never silently renumber indices or reduce the quorum.

Private local result: opaque own-share handle, own permitted auxiliary/mask keys and confidential derivation context, sealed through the storage adapter. Public API/UI/relay output contains **no** complete secret, full private contribution, unencrypted ch/tFull or all-shares collection. Encrypted backup export is a separate consented operation bound to one participant and its policy.

Before accepting legacy-compatible results, validate the requirements in [03](03-TRUSTED-DEALER-ANALYSIS.md#4-required-replacement-outputs) and [04](04-STATELESS-DERIVATION.md#5-what-a-dkg-root-must-satisfy), including their distributions/security proofs, not only dimensions. If a provider uses short replicated shares, another reconstruction rule, incompatible tFull treatment or another signature bound, it must declare a different suite and be rejected by the current signer until an explicit migration is approved.

## 6. Failure, persistence and interchangeability

Typed failures should distinguish malformed/authentication/replay/context errors; invalid contribution/proof; inconsistent transcript/key/qualification; unavailable participants; unsupported profile; entropy failure; local storage failure; cancelled/expired ceremony. Public errors must exclude private values. Blame evidence must follow the protocol's safe disclosure rules and be distinguishable from unproven suspicion.

Default crash policy: abort and start a fresh ceremony. Persisting secret intermediate state for resume requires an explicit reviewed provider capability with anti-rollback protection; the current browser backup does not supply it. Atomic activation must link staged local ciphertext to the authenticated final result and recover from interrupted writes without accepting two epochs.

Initially pin a ceremony to one reviewed implementation/protocol profile. Do not mix shares from independent runs or providers. Cross-implementation participation may be supported later **only** when both implement exactly the same mathematical and byte protocol and pass bidirectional/adversarial interop tests. Swapping the implementation for a future ceremony does not convert an old wallet's private material or revoke old authority.

No claim is made here about the contents of Adhil's uninspected or unpulled work. This contract is the common comparison target; it is not evidence that his implementation meets or conflicts with it.
