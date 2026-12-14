# Individual assets and transaction reconciliation · 13 December 2026

Base 26a8208eeda2f93f6d5897c79651c24cb7da8442 plus local changes. Vitest 5.0.5. These checks cover individual accounts only. Adhil's DKG, threshold policy, WalletConnect and public transaction qualification remain separate.

## EVM · ASSET-001

[ERC-20](https://eips.ethereum.org/EIPS/eip-20) Methods and Events require handling false and define allowance replacement and Transfer. For decimals d, scale the whole part by 10^d and add the right-padded fraction as integers. Reject excessive precision and malformed grouping. Imported metadata is untrusted. Scan at most 2,000 recent blocks and bound imports to 20 per network. A scan can miss inactive holdings. [ERC-721](https://eips.ethereum.org/EIPS/eip-721) shares approval selectors and [ERC-1155](https://eips.ethereum.org/EIPS/eip-1155) uses token IDs and operator permissions. Exclude detected NFT interfaces. Interface detection and logs cannot prove contract honesty.

Individual review checks simulation and the expected event. Only the designated Ethereum legacy Tether deployment permits an empty transfer return. Approvals require true, zero before replacement and re-reading the allowance. A spender can still consume an old grant before revocation confirms. No general support claim for nonstandard, taxed or rebasing tokens. A confirmed receipt can still appear in history when delivery is unverified.

Run from the release root in PowerShell with port 18549 free.

```powershell
$env:ANVIL_BIN=(Resolve-Path services/wallet-api/tmp/foundry-v1.10.1/anvil.exe).Path
$env:SOLC_BIN=(Resolve-Path .data/hedera-raccoon-compatibility-20261210/solc-0.8.28.exe).Path
pnpm --filter @qd/evm exec vitest run test/token.anvil.test.ts --reporter=verbose
```

Test SHA256 11048A5F290C7A9259212DB06D0920505ED6ED092D7F7EB2F30A3A7C0865F123. Local Anvil 1.10.1 (7c15a1dd0ca75f2b4d6d7961ac55aacbe5cf6378), solc 0.8.28. One passing integration test with HD signer. 5,000,000 = 3,999,999 + 1,000,001 base units. Rejected false simulation, mismatched event amount and direct allowance increase to 456. Final local run, confirmed hashes and fees in wei below. Ephemeral chain, no public explorer or browser qualification.

| Operation | Hash | Fee |
|---|---|---:|
| Transfer | 0xc3a5819b90e3b7c56b22453ee436b6948a454aa411dc68e11602ae4ffdfed228 | 97948957153500 |
| Approve 123 | 0xdbb40817029968c8ad085e27691f7d995fa46171394961efdba8b067e61a6a56 | 82552258217250 |
| Revoke to zero | 0x08e11b388b3643b10331fd1e81b08218f8f3211246c887bb093f46c851ca32ef | 41404164508140 |

## Bitcoin and history · ASSET-002

[Bitcoin Core dust policy](https://github.com/bitcoin/bitcoin/blob/master/src/policy/policy.cpp) depends on output type and relay settings. Apply the same eligible input filter to max and selection. [BIP 125](https://bips.dev/125/) describes signaling, which cannot establish replacement. A missing lookup cannot establish eviction. Backend conflict tracking and live recovery scans still need qualification. Bitcoin adapter SHA256 C95D8F1FA407E9802DFCF9CC3B66CB1939D5C9C4495F028DBFE53ED444CD1C96.

A regression initially returned confirmed at zero confirmations because a later status property overrode normalization. Corrected and all four history cases passed. Preserve distinct remote transfers sharing a hash and asset. Same-review guards do not provide distributed idempotency.

## Hedera · ASSET-003

[Mirror API v1](https://mainnet-public.mirrornode.hedera.com/api/v1/docs/) GET /accounts/{id}/tokens. Read-only Testnet query of public treasury 0.0.11846347 succeeded. Token 0.0.11846917 returned 100000000 units with decimals 2 in a separate HTTP read. Results can change. Module SHA256 441557BB79B50EC2F35A93A766C9ED6CD1CCDF42CA0F6B43DDC55243023CAAAC.

First 25 relationships only. Unsafe JSON integers show unavailable. Relationship counts alone cannot distinguish zero-decimal fungibles from NFT counts. Before enabling transfers resolve type and serial ownership, KYC, freeze, custom fees and [association requirements](https://docs.hedera.com/hedera/sdks-and-apis/sdks/token-service/associate-tokens-to-an-account). Explicit association requires account authorization. Check automatic capacity and [sender costs](https://hedera.com/blog/mainnet-v0-54-release/) against the active fee schedule. No live association, fee or spend claim.

## Regression commands

```powershell
pnpm --filter @qd/blockchain --filter @qd/bitcoin --filter @qd/evm test
pnpm --filter @qd/bitcoin --filter @qd/evm --filter @qd/web typecheck
$env:HTS_READ_TEST='1'
pnpm --filter @qd/web exec vitest run src/lib/hts.test.ts src/lib/bitcoin-api.test.ts src/lib/bitcoin-history.test.ts src/lib/hedera-api.test.ts src/lib/hedera-transfer.test.ts src/lib/activity-merge.test.ts
```

Aggregated separate runs after fixes. Blockchain 23, Bitcoin 42, EVM 41 standard plus one local integration, web 81 including one external read. Three Bitcoin and two other EVM cases skipped. Fixtures cover validation and failure states only.
