# Recovery and migration requirements

**No transactions or migrations were executed.** This specification describes future approval and acceptance gates. Existing wallet keys, addresses, backups and contributor implementations remain unchanged.

## 1. Distinct operations

| Operation | What changes | What it does not establish |
| --- | --- | --- |
| New dealer-free provisioning | New root generated jointly with no complete secret at one participant | Existing dealer-created wallets are not automatically upgraded. |
| Share refresh | New shares of the same secret, if the selected protocol supports it | Does not revoke a complete secret already retained by a dealer or attacker. |
| Resharing | New authorized share allocation/threshold for the same secret, with protocol proof | Does not invalidate old full keys or necessarily old-share coalitions. |
| Key rotation | A fresh root/public authority | Does not move assets or change chain authority by itself. |
| Participant replacement | Identity/share/key change and policy transition | A server roster edit alone cannot revoke native keys or old signing authority. |
| Recovery | Restore one authorized participant's existing protected material | A recovery phrase alone does not recreate a randomly generated Raccoon share without its encrypted backup. |

To remove retained dealer authority, generate a **new independent root** and migrate every relevant authority/asset path. Merely refreshing shares or moving old shares behind a DKG interface cannot achieve this.

## 2. Backup compatibility

Current private Raccoon shares contain root share, chaincode, unrounded root context and row/column seeds. Password-encrypted backups and phrase-derived escrow restore that participant's material. Native backups additionally bind policy, derivation context and signed-payment/recovery evidence. Sources: [share store](../../../packages/wallet-core/src/qd-shares/store.ts#L199), [backup](../../../packages/wallet-core/src/qd-shares/backup.ts#L81), [escrow](../../../packages/wallet-core/src/qd-shares/escrow.ts#L52), [phrase-derived keys](../../../packages/wallet-core/src/recovery/index.ts#L53), [ADR 0025](../../adr/0025-account-and-shared-wallet-recovery.md).

A new DKG backup must identify protocol/suite/provider-format version, ceremony/result digest, wallet/epoch, participant/index, group key and required derivation/policy metadata. Secret content is participant-specific, encrypted and authenticated. Import must reject context or public-key mismatches before enabling signing. Maintain legacy decoding explicitly; never reinterpret version-1 dealer material as DKG output.

Do not include ephemeral signing randomness or completed consent as reusable state. A restored device must start new signing attempts with fresh entropy/session handling. Stale backup rollback, lost used-session history, simultaneous old/new devices and native signed-but-unconfirmed payments require dedicated recovery tests. Storage and account-recovery atomicity defects remain separate release blockers.

## 3. Chain-specific migration

| Authority | Required transition | Residual authority / consequence |
| --- | --- | --- |
| EVM Raccoon smart account | Deploy/prepare account under the new approved derived public key; old account's authorized quorum transfers assets and handles approvals/positions under an explicitly reviewed plan. Prepare/cache the new verifier matrix. | `QdAccount.publicKeyHash` is immutable. There is no in-place owner-key rotation hook in this baseline. Old contract/address and late deposits remain under old authority. |
| Bitcoin native multisig | New native policy/script if changing native members/keys; old native quorum signs movement of nominated UTXOs to the verified new policy, with old Raccoon approval in the application flow. Preserve spent/reserved/signed evidence and monitor old scripts/change. | Bitcoin enforces conventional native signatures, not Raccoon. Rotating only the Raccoon approval key cannot revoke the old native quorum. Already signed transactions remain valid subject to chain rules. |
| Hedera native threshold account | Authorized account-key update to the verified new native policy, or a new account/asset-transfer plan where required. Reconcile transaction outcome before activating replacement policy. | Hedera enforces its native threshold keys. Changing only an application Raccoon key does not replace the chain's keys or make them quantum-safe. |
| Individual accounts / other chains | Separate explicit chain-native authority migration if later requested | DKG for a shared Raccoon root does not rotate individual ECDSA/Schnorr keys or implement Monero support. |

EVM source: [QdAccount.sol](../../../contracts/src/QdAccount.sol#L22), immutable verifier/hash lines 22-41; `execute` verifies the matching key at 82. Native sources/design: [ADR 0022](../../adr/0022-shared-bitcoin-native-multisig-and-raccoon.md), [ADR 0023](../../adr/0023-shared-hedera-native-threshold-and-raccoon.md), [approved lifecycle ADR 0024](../../adr/0024-native-shared-wallet-release-hardening.md).

Raccoon DKG improves provisioning trust for the approval/smart-account layer. It does not supply a Bitcoin or Hedera consensus rule accepting Raccoon. Presenting the same ceremony progress for all chains must not conceal these distinct custody boundaries.

## 4. Coordinated transition and recovery from partial completion

Reuse the approved old-roster migration principles: create a pending replacement while old authority remains recoverable; obtain old/new policy confirmations; freeze new spending as required; reconcile existing signatures and submissions; obtain the old quorum's authorized migration; verify independent chain results; activate only after the required registered accounts have migrated.

The existing implementation represents the pending roster through a replacement shared wallet (ADR 0024's implemented-transition section). EVM assets stay in their original group unless moved through its existing EVM approval flow. DKG integration must not silently rewrite this approved lifecycle or imply cross-chain atomicity.

If Bitcoin succeeds while Hedera is pending, retain both policy records and explicit partial status. Never “roll back” an on-chain transaction by changing database status. Late Bitcoin deposits to old scripts, old EVM balances/allowances and delayed Hedera transactions require monitoring and old-policy recovery. Do not delete old encrypted backups until every authority/asset consequence has an approved treatment; retention itself is a sensitive custody decision.

Before migration release, rehearse with the original device unavailable, a lost coordinator, stale backup, failed second-chain operation and an old participant attempting to sign. Actual funded testnet transfers require separate authorization. No release claim or migration completion follows from a locally generated DKG result alone.
