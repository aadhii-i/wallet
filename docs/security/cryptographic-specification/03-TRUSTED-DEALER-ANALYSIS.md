# Trusted-dealer provisioning and replacement boundary

**Baseline:** `26a8208`. A dealer is the party that can see the complete secret during setup. Running that dealer on a client device rather than the server improves server confidentiality, but does not make generation distributed.

## 1. Current lifecycle

| Stage | Implemented behavior | Source |
| --- | --- | --- |
| Start | Backend snapshots active members and auth keys, assigns stable indices 1..N, records threshold/membership and a 24-hour expiry. | [keygen.go](../../../services/wallet-api/internal/sharedwallet/keygen.go#L217), `StartKeyGeneration`, start logic lines 217-286; TTL line 42 |
| Recipient enrollment | Each participant's worker generates a fresh X-Wing recipient key; the registered device signs its public-key context. Backend verifies enrollment. | [key-worker.ts](../../../apps/web/src/lib/key-worker.ts#L644), prepare flow 644-665; [keygen.go](../../../services/wallet-api/internal/sharedwallet/keygen.go#L88), signed messages 88-123 and register logic 304-333 |
| Deal | The owner's worker runs `dealerKeyGen`, self-checks signing with covering active subsets, and seals each encoded share to its recipient. | [ceremony.ts](../../../packages/wallet-core/src/qd-shares/ceremony.ts#L66), `coveringActiveSets`, `selfCheck`, lines 66-102; `dealShares`, 116-146; worker deal path around 668 |
| Publish | Owner stages ciphertext envelopes and commits a signed envelope digest/fingerprint. The owner-only dealer check does not prove the dealer acted honestly. | [keygen.go](../../../services/wallet-api/internal/sharedwallet/keygen.go#L339), `requireDealer`, `StageEnvelope`, `CommitDeal`, lines 339-414 |
| Receive | Participant opens its envelope, validates encoded structure, index,T,N and common fingerprint; worker encrypts the share locally and removes its temporary recipient key. | [ceremony.ts](../../../packages/wallet-core/src/qd-shares/ceremony.ts#L153), `openShareEnvelope`, `assertShareMatches`, lines 153-190; worker provision path around 697-705 |
| Acknowledge | Each device signs an acknowledgement of the fingerprint; backend calls `AckProvisioning`. Last required acknowledgement completes provisioning. | [keygen.go](../../../services/wallet-api/internal/sharedwallet/keygen.go#L429), `AcknowledgeShare`, lines 429-470; domain at 115-120 |
| Use/recover | Participant unlocks its encrypted local share to derive/sign. Password backups and phrase-encrypted escrow preserve participant material, not a newly generated share. | [store.ts](../../../packages/wallet-core/src/qd-shares/store.ts#L199), `putShare`; [backup.ts](../../../packages/wallet-core/src/qd-shares/backup.ts#L81), export/import paths; [escrow.ts](../../../packages/wallet-core/src/qd-shares/escrow.ts#L52), encryption/decryption |

The self-check centralizes all shares in one process for testing; its covering subsets are not an exhaustive malicious-dealer proof. `assertShareMatches` checks metadata/fingerprint and structural seed consistency. It does **not** prove that a received s_i evaluates one agreed polynomial with a short root and the required public-key relation. A dishonest dealer can publish a mutually matching fingerprint while supplying bad shares. Current trust in the dealer is substantive.

The provisioning fingerprint identifies the shared root context; it is not itself a blockchain verification key. Each account index later produces its own rounded public key from that context. A replacement's public-key agreement must therefore cover the root/derivation profile as well as any initial derived account keys, rather than treating the fingerprint as an EVM account authority.

## 2. Data flow and trust boundaries

```mermaid
flowchart LR
  subgraph O[Owner device / worker boundary]
    D[Dealer: s, e, all shares, all pairwise seeds, chaincode]
    H[Self-check and per-recipient HPKE sealing]
    D --> H
  end
  subgraph B[Coordinator / database boundary]
    E[Recipient public keys, signed contexts, ciphertext envelopes]
    K[Fingerprint, roster, acknowledgements, public signing transcripts]
  end
  subgraph P[Each participant's separate device boundary]
    R[Temporary recipient private key]
    V[Decrypt and check context/fingerprint]
    S[Encrypted own share, row/column seeds, root context, chaincode]
    W[Local derivation and three-round signing]
    R --> V --> S --> W
  end
  H --> E --> V
  V -->|device-signed acknowledgement| K
  W -->|public round messages only| K
```

The relay is not intended to learn plaintext shares. The dealer necessarily can. A participant has its own root share, all its directed pairwise seeds, chaincode and unrounded root context. With T>1 that alone is not the full signing secret, but T colluding participants can reconstruct authority. A coordinator that also controls a signing device is stronger than a relay-only attacker.

HPKE uses X-Wing, HKDF-SHA256 and AES-256-GCM. Context binds wallet, key generation, participant, party index, T,N, membership version and fingerprint. X-Wing public/private/encapsulation sizes are 1216/32/1120 bytes in this dependency's API. These are implementation contracts, not interchangeable with another X-Wing API's secret-key representation. Source: [envelope.ts](../../../packages/wallet-core/src/qd-shares/envelope.ts#L18), constants 18-20, context 44-88, HPKE setup/seal/open 96-145.

HPKE's hybrid confidentiality does not authenticate the human/device by itself. Present registration and acknowledgement authentication is P-256; substitutions require analysis at that identity boundary. An encrypted server backup is also a confidentiality boundary, not an additional independent participant.

## 3. Storage and erasure

Local share storage encrypts with AES-GCM under a password-derived Argon2id key. Default KDF settings are 65536 KiB, two iterations and one lane; metadata is authenticated. Temporary recipient keys are encrypted while needed. The backend stores public setup metadata, encrypted envelopes/escrow and authenticated records; it should never receive a plaintext share. Sources: [vault defaults](../../../packages/wallet-core/src/vault/index.ts#L35); [store.ts](../../../packages/wallet-core/src/qd-shares/store.ts#L102), derive/fresh/store methods 102-205; [backup.ts](../../../packages/wallet-core/src/qd-shares/backup.ts#L41), password-derived backup key 41 onward.

`dealShares` wipes encoded plaintexts and share arrays in `finally`, including tFull and chaincode. That is a best-effort software measure: JavaScript allocation, aliases, garbage collection, crashes, malicious extensions and a compromised origin prevent a general erasure guarantee. The root s and Shamir coefficient temporaries are not evidence of formally verified destruction. A retained dealer copy remains usable; later deletion cannot be proven remotely.

Existing recovery/storage defects identified by the release plan remain open. This phase does not close atomic password changes, credential/bundle transactions, tab locking or cancellation races merely by describing encryption.

## 4. Required replacement outputs

For the **current** signing/derivation implementation to remain unchanged, each participant needs:

| Output | Required invariant | Visibility |
| --- | --- | --- |
| Own root share s_i | Jointly consistent degree T-1 sharing; reconstruction gives a root s with the reviewed distribution | Own protected storage only |
| Matrix seed | One agreed seedA; exact existing ExpandA result; generation bias modeled | Public |
| Root relation material | The same tFull=As+e, with reviewed error law and confidentiality treatment | All authorized participants, not public relay output |
| Derivation metadata | Same confidential 32-byte ch; exact account-index derivation; entropy/bias and disclosure effects analyzed | Participants only; public commitment if reviewed |
| Mask/auth material | Directed seeds satisfying `out_i[j]=in_j[i]`; only relevant endpoints know each seed, including local diagonal handling | Endpoint private |
| Public result | Agreed derived-key/fingerprint commitments, roster/epoch, suite and transcript digest | Public agreement record; no plaintext private fields |
| Provenance/recovery | Provider/suite version, local share format, verification evidence and chain-policy bindings | Split public metadata / encrypted local backup |

These are joint cryptographic requirements, not just object fields. DKG must create tFull and its relation without exposing s or e, authenticate/check contributions, distribute confidential ch without coordinator knowledge, establish pairwise material, and provide consistent finalization. The existing root fingerprint includes confidential material: do not replace it with an arbitrary public hash or expose its inputs without analysis.

Current setup has no public polynomial commitments, shortness proofs, complaint-resolution or qualified-set protocol. The new provider must supply the selected construction's checks and agreement, not relabel the current dealer helper. Converting short replicated shares to existing uniform Shamir shares can change leakage and invalidate a proof; it is not an approved adapter.
