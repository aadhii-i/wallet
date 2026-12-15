# Ethereum/EVM research entry

**Scope:** index of existing evidence; not a fresh chain/network qualification.

- **Native authorization/quantum boundary:** individual conventional EC accounts do not acquire post-quantum protection from an application approval. The general quantum discrete-log threat is described by Shor 1997 (`shor1997`); mapping it to a wallet's exact exposure is separate from an executed attack.
- **Selected integration:** contract-controlled shared accounts invoke the on-chain Raccoon verifier. Native EOAs cannot simply substitute a Raccoon signature into their conventional transaction signature field. See [ADR 0019](../../adr/0019-networked-threshold-raccoon-signing-and-qdaccount-execution.md) and [QdAccount](../../../contracts/src/QdAccount.sol).
- **Guarantee boundary:** source-level authorization checks and local acceptance tests support a candidate contract-custody mechanism. They do not certify the custom suite, DKG, recovery, consensus security or every configured EVM network.
- **Alternatives:** conventional account plus application approval retains conventional spending authority; changing native consensus rules is a distinct protocol intervention. The contract route fits chains already able to execute the verifier, subject to their limits.
- **Implementation/evidence:** [Phase 2 compilation and reference execution](../../security/hedera-raccoon-compatibility/00-summary.md), including its explicit Anvil-only boundary. No new live-network test occurred in this phase.
- **Open work:** per-network execution, threat-model/proof mapping, identity/recovery security and independent contract review. Adhil's DKG attribution and release limitations remain in the [integration record](../../changes/2026-12-08-adhil-dkg-integration.md).

Claims EVM-001, CRYPTO-001 and CRYPTO-002 are indexed centrally. Detailed Ethereum standards/BIP-independent protocol-source migration remains pending; do not treat this index as a complete literature survey.
