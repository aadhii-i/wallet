# Bitcoin research entry

**Scope:** existing implementation/evidence index; no fresh Bitcoin qualification.

- **Native authority:** the shared Bitcoin design uses conventional P2WSH multisignature. Signers additionally require Raccoon approval inside Chamelo. See [ADR 0022](../../adr/0022-shared-bitcoin-native-multisig-and-raccoon.md) and [shared implementation](../../../packages/bitcoin/src/shared.ts).
- **Quantum/security limit:** Bitcoin validates native conventional signatures, not Raccoon. A native signing quorum using other software can bypass the application gate. Classical discrete-log security is not a post-quantum assumption (`shor1997`); no attack was executed here.
- **Selected method and alternatives:** this route preserves existing native compatibility and adds application coordination, but cannot meet a claim of blockchain-enforced Raccoon custody. Consensus/script changes or a different asset/custody protocol require separate research and explicit approval; no equivalent-security claim is made for a bridge or intermediary.
- **Recovery/replacement:** [ADR 0024](../../adr/0024-native-shared-wallet-release-hardening.md) records native policy/fund migration and old-roster authority; a server roster change alone cannot revoke old spending keys.
- **Evidence/limitations:** existing implementation and prior tests are referenced, not rerun. BIP versions, native signature/script assumptions, UTXO/recovery evidence and genuine protocol-level PQ alternatives need further claim-by-claim primary-source review.

Central claim BTC-001 distinguishes implemented application approval from native enforcement. Adhil's DKG may provision the approval key; it does not modify Bitcoin's signature rules.

13 December 2026 update. [BTC-PQ-001–003 in the December log](../monthly/2026-12/README.md) supersede the earlier test status for shared custody. Stock Core 32.1 regtest mined two DKG-authorized spends and one migration. P2WSH stays unchanged. New Bitcoin enrollment requires completed DKG in the relay. User-facing issuance now reserves fresh branch-zero indices. Index zero remains valid for legacy deposits and the existing reviewed migration destination. No consensus-level Raccoon enforcement.

13 December 2026 follow-up. [BTC-PQ-004 and BTC-PQ-005](../monthly/2026-12/README.md) cover local enrollment and signing controls, replacement quorum regtest and change coordination. Existing P2WSH addresses remain valid. Relay visibility, cloned devices and native threshold bypass remain in the threat model.

13 December 2026. [BTC-PQ-006 and BTC-PQ-007](../monthly/2026-12/README.md) supersede the ordinary relay visibility limitation for updated participants with verified channel fingerprints. Existing records, chain lookups, explicit membership migration disclosure and native ECDSA remain separate exposure surfaces.

14 December 2026. [BTC-PQ-008](../monthly/2026-12/README.md) extends worker evidence to independent Chromium contexts, real Go relay and PostgreSQL, two replacement contexts and confirmed Core 32.1 regtest spends. The driver used direct Core RPC for chain operations. Production Testnet4 identity checks were preserved. No Next.js screen or Esplora acceptance claim.

14 December 2026. [BTC-PQ-009](../monthly/2026-12/README.md) records the instrumented full-transcript control and incremental relay qualification. Both completed the original and recovered spends. Response-body volume fell 82.49% for Bitcoin and 61.62% for DKG. Timing was mixed.
