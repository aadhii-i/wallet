# Chamelo · December 2026 continuous research log

Append dated observations. Preserve failed attempts and supersede them explicitly. The central [evidence matrix](../../claims-evidence.csv) distinguishes experiments from claims about deployed security.

## 13 December · individual asset management · ASSET-001–003

Historical entry imported from [the existing asset evidence](../../../changes/2026-12-13-individual-assets.md). Individual EVM contract discovery, import, exact amounts, bounded approvals, zero-first replacement and revocation were exercised on isolated Anvil 1.10.1 with solc 0.8.28. The linked record preserves three local transaction IDs, fees and exact balance changes. Bitcoin selection, dust, history and terminal states received regression coverage. Hedera Testnet relationship reads succeeded. No rerun of Anvil. No public spend or threshold security claim.

## 13 December · individual HTS fungibles · HTS-001–003

Chamelo release worktree `codex/pq-release-20261207`, base `26a8208eeda2f93f6d5897c79651c24cb7da8442` plus local changes. Windows, Node 26.13.0, pnpm 9.15.0, TypeScript 6.0.3, Vitest 5.0.5, Hashgraph SDK 2.81.0 and @hashgraph/proto 2.26.0-beta.3. Individual asset integration and testing by Codex for Chamelo. Reuses the project's HD keyring, worker, confirmation registry and individual account discovery. Adhil's DKG and shared-wallet infrastructure remain separate and unchanged. No assertion about PQ security follows from these tests.

### Protocol facts and decisions

- [Hedera association](https://docs.hedera.com/native/tokens/associate) and [transfer](https://docs.hedera.com/native/tokens/transfer) describe native transactions. The verified, active individual ECDSA account pays and signs. No external payer. One token per association. Two opposite, non-allowance entries with expected decimals per transfer. No HBAR payment entry. Account IDs must be numeric 0.0.n. Require the individual key to match Mirror data. Complete any hollow account first using the existing HBAR flow.
- [Automatic association](https://hedera.com/blog/mainnet-v0-54-release/) can add sender cost. Require an available slot or unlimited capacity, no default freeze and no KYC requirement for an unassociated recipient. Finite capacity uses a complete page of up to 100 relationships, otherwise require prior association. Reject signature-required recipients. Metadata, KYC, pause and balances can change before consensus.
- [Fee schedule key semantics](https://github.com/hiero-ledger/hiero-consensus-node/blob/main/hapi/hedera-protobuf-java-api/src/main/proto/services/token_update.proto) and [network fees](https://docs.hedera.com/networks/fees). Custom charges may debit assets beyond the transfer. No schedule snapshot is bound by ordinary CryptoTransfer. Require explicit empty fixed and fractional fee lists, no other charges or unknown fee fields and a null fee schedule key. Block writes rather than relying on a preview for mutable schedules. NFTs, shared spending and mainnet writes are excluded. UI labels and token symbols are untrusted. The token ID and ledger identify the asset.
- [Testnet Mirror v1 OpenAPI](https://testnet.mirrornode.hedera.com/api/v1/docs/openapi.yml) account, token, transaction, network fees and exchange rate operations. Use only registry endpoints. History filters successful per-account token movements, including credits outside ordinary transfers, 100 account records per page. Use the last timestamp instead of following arbitrary links. Initial discovery lists 25 associations. Direct inspection works by ID. Import stores up to 20 IDs per network. Decimal precision supported from 0 through 36, restricted printable metadata. Unsafe JSON integers require original integer text or are refused.

### Project arguments and assumptions

For d decimals, integer units are whole × 10^d plus the right-padded fraction. Reject excess precision, zero transfers and units above 2^63−1. Signed token changes sum to −a+a=0. For estimate T tinycents and exchange rate H HBAR per C cents, round T×H/C upward to integral tinybars. The common 10^8 scale cancels. Reject missing or expired rates and estimates above the signed cap. Local policy caps ordinary transfers at 0.1 test HBAR and explicit or automatic association paths at 5 test HBAR. These are spending ceilings, not prices. The unsigned quote can differ from the final charge.

The worker consumes a one-use confirmation, rebuilds the canonical envelope from intent, checks the payer, metadata, account state and estimate again, and refuses a stale review. Verify the low-S secp256k1 signature over Keccak-256 of the expected body against the derived public key before submission. This assumes the browser, worker, configured Mirror service and selected Testnet node are trustworthy. The network label in a memo is not cryptographic ledger separation. A compromised UI or stale Mirror response remains a risk. Never reuse these Testnet keys on another ledger.

Web Locks and a local pending marker precede the single submission attempt. Only public transaction details and the hash are retained for reconciliation. Unknown outcomes block a new request. Compare ID, signed hash, top-level result, payer fee debit and exact token entries. Require a visible relationship after success. Report Mirror-only recovery separately when the receipt was unavailable. Concurrent balance changes prevent proving delivery from a balance delta alone. No cross-device idempotency guarantee. An unresolved submission with no indexed record can require investigation.

### Experiments and failed attempts

- Offline regression results across targeted runs after corrections: 32 web HTS tests, 9 Hedera package tests including personal HBAR validation and 9 wallet-core confirmation tests passed. Web, Hedera and wallet-core typechecks passed. Real ephemeral keyring and SDK signing with fixture account state, mocked transport and receipts. No blockchain evidence from fixtures.
- Initial test incorrectly expected an absent HBAR list. SDK emitted an empty list. Now assert zero HBAR entries. A worker regression caught two peer-resolved SDK copies failing the SignatureMap instanceof check. Only a key prefix survived. Rehydrate canonical bytes in the signing SDK instance. Both operations now pass independent signature verification, including key mismatch, lock and replay checks.
- Public Testnet read-only observations. Token 0.0.11846917, account 0.0.11846347, decimals 2. Metadata, relationship and history requests succeeded. Mirror POST /network/fees?mode=STATE accepted unsigned protobuf estimates. Sample one-unit transfer to 0.0.98 returned 2,128,113 tinybars, and a separate unsigned association for 0.0.98 returned 106,405,619 tinybars. Inputs are public examples only. These estimates do not establish spendability or actual charges. Localhost CORS preflight accepted POST. No submission, transaction ID or consensus receipt was produced.
- Open qualification requires approved disposable Testnet accounts, eligible tokens and fee funding. Verify browser worker and node connectivity, explicit association, automatic capacity consumption, receipt hashes, actual fees, both balances and history after reload. Keep custom-fee transfers, NFTs, shared operations and mainnet disabled.

### Reproduction

```powershell
pnpm --filter @qd/web exec vitest run src/lib/hts.test.ts src/lib/hts-policy.test.ts
pnpm --filter @qd/hedera exec vitest run test/hts.test.ts test/personal.test.ts
pnpm --filter @qd/wallet-core exec vitest run test/hedera-signing.test.ts
pnpm --filter @qd/web --filter @qd/hedera --filter @qd/wallet-core typecheck
# Optional public read-only Testnet observations with variable prices and data
$env:HTS_READ_TEST='1'
pnpm --filter @qd/web exec vitest run src/lib/hts-policy.test.ts -t 'estimates unsigned|estimates an unsigned|reads public metadata' --reporter=verbose
```

SHA-256 of selected worktree files at observation, before commit

```text
D2FE4113BFDB1049E62EA421EE6B47888084502EA86D0DB5BEB1BD0E93151F35 packages/hedera/src/hts.ts
E6EFA095DEBAED38E0817BA089A36354865A646B97FC70AED0B05005BC62A018 apps/web/src/lib/hts-policy.ts
F371A3CE3463970853001641143F36E60E60AE9A0EA6A70B6A667025C97637D1 apps/web/src/lib/hts-worker.ts
F5492898837211CE4EFF04EA5726C5F6FDAA48094772CB0597A6D28EA8B73320 apps/web/src/lib/hts-submit.ts
B99FECA87267F7D060B0449BAB198E73121BE508F7C4BD88B32706D1B77E6427 apps/web/src/lib/hts-records.ts
DA66DF5F9C1CB0EB8C59F1F2F7946BD0B128D6286E8EC603095999B2FB9C8C60 apps/web/src/lib/hts-policy.test.ts
B5258100CA76A21D604390997BC623973698C9727CBAC900BD03A3932F1CDCAB packages/hedera/test/hts.test.ts
34B5136847A4F9D0A6C8D1FECF70BBD12A3EFC726DA47D38AF618E864D43D28F apps/web/src/features/hedera-tokens.tsx
```

## 13 December · individual Bitcoin recovery and conflict evidence · BTC-REC-001–003

Release base 26a8208eeda2f93f6d5897c79651c24cb7da8442 plus local changes. Codex extended Chamelo's existing personal signer, IndexedDB ledger, Esplora adapter and isolated regtest harness. [ADR 0021](../../../adr/0021-bitcoin-change-recovery-and-utxo-validation.md) remains authoritative on paths and reservations. No change to Adhil's DKG, shared authorization or Threshold Raccoon. No public transactions or new node installation.

### Protocol basis and implementation decisions

- [BIP 44 discovery and gap limit](https://bips.dev/44/), [BIP 84](https://bips.dev/84/) and [BIP 86](https://bips.dev/86/) inform the scan. Preserve Chamelo receive m/purpose'/coin'/0'/0/i and internal m/purpose'/coin'/i'/1/j. Each configured network and purpose scans independently until 20 consecutive unused receive indexes, 10,000 maximum or the 30-second budget. The previous fixed 20-index window missed later use. Import keeps earlier hits on interruption and marks incomplete. Only the identity endpoint can identify an unconfigured network. Change discovery counts the final gap beyond both known use and local allocations. A wallet switch or changed allocation invalidates the in-flight result.
- [BIP 125](https://bips.dev/125/) signaling does not establish actual replacement. [Bitcoin Core 32.1 policy](https://github.com/bitcoin/bitcoin/blob/v32.1/doc/policy/mempool-replacements.md) permits replacement under node policy. Production signer sequences remain unchanged. [Esplora API](https://github.com/Blockstream/esplora/blob/master/API.md) GET /tx/:txid/outspend/:vout supplies a hint. Fetch raw candidate, recompute its txid and require input vin to reference precisely the saved (txid,vout). A distinct spend of a common outpoint excludes both transactions confirming together on one valid chain. A mempool competitor is provisional. A confirmed competitor marks the original superseded at the observed tip. This does not prove who submitted it, a fee-bump motive or that the original ever entered a mempool. Confirmation and unspentness still trust the configured provider and can change on reorg.
- A 404 alone never proves eviction, failure or replacement. An explicit dropped report still requires unspent checks before manual retry. Check original bytes, reservations, wallet-owned raw previous outputs, UTXOs, change, recipient and fee before retry. A new signature is never produced by retry. Keep signed reservations and never rewind change. Browser locks serialize submissions of the same txid within one origin. IndexedDB serializes competing signers. A phrase cannot restore unpublished bytes, independent devices cannot coordinate locally, and remaining inputs of a superseded multi-input payment can stay reserved.
- Send view partitions listed value into reserved, pending, known immature and confirmed unreserved amounts. Coinbase maturity still requires raw prevout verification when the listing lacks a coinbase flag. History uses network-native asset IDs including conversion of legacy btc records. Preserve rows past mixed mempool and confirmed pages and filtered coinbase pages. Resume pending rows only if the boundary still exists. Esplora's unconfirmed history window is bounded. No guarantee of complete collaborative transaction attribution or direct internal-only funding discovery without selecting the logical account.

### Reproducible experiments

Windows, Node 26.13.0, pnpm 9.15.0, Vitest 5.0.5, Go 1.27.4, Chromium 153.0.8010.12, Bitcoin Core v32.1.0. Commands from the release root in PowerShell.

```powershell
pnpm --filter @qd/bitcoin test
pnpm --filter @qd/web exec vitest run src/lib/bitcoin-accounts.test.ts src/lib/bitcoin-wallet.test.ts src/lib/bitcoin-ledger.test.ts src/lib/bitcoin-history.test.ts src/lib/bitcoin-api.test.ts
pnpm --filter @qd/web --filter @qd/bitcoin --filter @qd/rpc typecheck
node apps/web/scripts/bitcoin-tabs.mjs
go -C services/wallet-api test ./internal/blockchain/btc ./cmd/wallet-api
$env:BITCOIND_BIN="$env:LOCALAPPDATA/QD-Wallet/integration-tools/bitcoin-core/bitcoin-32.1/bin/bitcoind.exe"
pnpm --filter @qd/bitcoin exec vitest run test/regtest.test.ts --reporter=verbose
```

Aggregated unique passing cases across affected runs: 44 standard package tests, 29 web tests, two isolated Core tests. Three Core-gated cases were skipped by the standard command. The two individual cases ran separately. The shared integration case was not rerun. Go BTC tests passed, command package compiled with no tests, web/Bitcoin/RPC typechecks passed. The initial stricter network check rejected a test's empty data source. Corrected its chain and retained the signed-intent negative assertion. Recovery used real HD derivation with fixture usage at indexes 7, 19 and 38. Chromium tested actual IndexedDB and Web Locks in two ephemeral tabs, with synthetic payment metadata. One reservation committed and persisted through tab closure. No browser-to-node end-to-end claim.

Core ran with fresh isolated regtest data, disabled peer discovery and connections, and loopback RPC. A public BIP-39 vector generated Testnet4 scripts with regtest address encoding for mining. After 101 blocks each case submitted a 2 sat/vB fixture twice, then a separately signed 6 sat/vB conflict. Observed mempool transition and gettxspendingprevout, verified candidate input and mined it. Restored the keyring before spending change. The old lookup miss is supplied by the test adapter after observed removal. The candidate bytes, confirmations, spends and blocks are real local Core results. No public chain evidence. Each row lists original txid, competing txid and mined block.

```text
P2WPKH receive efca04f114948a5f939346057c1880023c6690f8114cf57f8ca23ff50aa68fff 06f96791f8900525010834d5c559e63adeb056e0dfed4f58e5fa31af616b90e9 053cbc5239a6180f37974b4145f5957e18c31a511749a0ba37beb7bfed9d350d
P2WPKH change 4f4959b306c3b2324c3b1febd73836e40b43ef75cff967f13ce5e781101e35af 37a4a9d4d2ed24bcc3afe00514766a3e48c8f50362279379fd154cbfe448e04f 346ee1df5c932b52a07338a7b097b4469293cce5a1dc7978c1a7d6d1939065bd
P2TR receive e55a5d4b1f0e8dc5caef1f45b913b737fd4936e13afeb6ee00f7cbe343740e83 8e93dfda75883a6eeaccf6ed72251a0094fe0e8cffc5d2fad6be976c95556a56 400ec694094d9dba9e3c878bc499a7a1124243ab851ace171e4a8b5854fce670
P2TR change 10a93ddfb0cc8a6e82668eb5afbce22f89902b13401e25067d2f44334deacc84 5ebcd95fc502ea2095fb2fb340105f8b44c9dc91e878ddb1855e90927cd3c9a6 1465dd57cfcd1759b7be0baeb6931ad25be1d49591582031c218d765dd85fd25
```

Selected SHA-256 file identities at observation

```text
426DFB6B61E092285670D6FB0639CDEB4F216603F13FE04538E661FA0A6817E2 bitcoind.exe
6A9F707D94C8B6300BF65FFF5897DB85151034214B2263899CFB5AA9A6B3083C packages/bitcoin/test/regtest.test.ts
8A3EB132B67DBCC5C978773D4292AE5E9B1D4ACC47406C37432A8484C5C26DCA packages/bitcoin/src/payment.ts
9DE47EB59C7870A9E38BA7D3FF3B186332A6EB0497F5142648E33FFF6DD1EF6C apps/web/scripts/bitcoin-tabs.mjs
```

## 13 December · targeted custody remediation · SEC-DEC-001–004

Base `26a8208eeda2f93f6d5897c79651c24cb7da8442` with existing local edits. Codex implemented and tested this follow-up on the Chamelo team's recovery and wallet infrastructure. Adhil's DKG, thresholds and parameters are unchanged. The [audit matrix](../../../audits/chamelo-comprehensive-audit/2026-12-04/TEST-MATRIX.csv) is the release copy of the 4 December matrix found only under `docs/audits/chamelo-comprehensive-audit/2026-12-04/` (source SHA-256 18B63987421C38AF15554F99A66DFF0FAEB9EF347EE7464E2BF50FF7583E5C05). All 916 original rows compared equal across the 12 original fields. Historical evidence paths refer to that checkout. Two review columns and 17 FOLLOWUP rows distinguish remediation scope from original outcomes. Reviewed the master register, December 3 recovery integration, subsequent Bitcoin recovery evidence and PQ-05 in `docs/security/post-quantum-release-plan.md`. No blanket retest or closure.

### Findings and limits

- **C-001 local write defect remediated.** The old worker wrote the vault before rekeying a second database. In `apps/web/src/lib/{key-worker,vault-storage,idb,removal-safety}.ts`, cooperative [Web Locks](https://www.w3.org/TR/web-locks/) serialize worker operations. Copy existing encrypted qdShareStore to qd-vault, verify readback, then mark qd-shares. A stop before marking leaves the original or identical copies. Refuse divergent copies, missing migrated target or orphan shares. Used signing IDs remain in qd-shares. After migration `packages/wallet-core/src/qd-shares/store.ts` stages shares, recipient secrets and DKG states under the new key. A single strict [IndexedDB transaction](https://www.w3.org/TR/IndexedDB-3/) makes the reachable durable password generations (old,old) or (new,new) for participating writes. Abort even on synchronous put failure. This assumes working storage and cooperating clients. Close old builds before upgrading. Preserve both passwords and backups for existing split records. No automatic repair, physical power-loss proof or protection from storage deletion.
- **C-002 server write defect remediated.** `services/wallet-api/internal/store/recovery_models.go`, `internal/store/{memory,postgres}/{password_rotation,recovery}.go` and `internal/recovery/password.go` now pair registration, ciphertext, method and revocations under one mutex or [PostgreSQL transaction](https://www.postgresql.org/docs/17/tutorial-transactions.html). Disable uses the same boundary. Bind sealed login state to the registration record digest, recheck record under the user lock before grant creation and redeem once with the bundle in one snapshot. Old in-flight logins must restart. Version 1 ciphertext length equals 16-byte GCM tag plus 16, 20, 24, 28 or 32 entropy bytes per `packages/wallet-core/src/recovery/password.ts`. Shape checks cannot authenticate client plaintext. No schema change. Browser and server remain separate commits. `apps/web/src/app/(wallet)/security/page.tsx` asks for explicit device-only intent on unknown remote status and warns on uncertain completion. C-003 remains open. Request-derived [OPAQUE identity](https://www.rfc-editor.org/rfc/rfc9807.html) needs a compatible migration before changing domains.
- **I-001 remediated, A-001 partial.** Worker clears login and enrollment state on lock, rotation and 90-second expiry. Wipe mutable export keys. JavaScript string erasure is not guaranteed. `apps/web/src/lib/{vault-client,gate}.ts` and `src/components/wallet/header.tsx` terminate workers, reject pending requests and check an origin lock marker before calls and replies. Storage failure also signals active tabs and reports uncertainty. A 120-second worker timeout invalidates the local session. Check saved Bitcoin records and chain status before retrying. No cancellation of already transmitted bytes, generic exactly-once guarantee, or synchronous invalidation across suspended or older clients.
- **C-004 partial.** `apps/web/src/lib/{recovery,vault-protocol,key-worker}.ts` and `packages/wallet-core/src/recovery/policy-escrow.ts` compare record chain and policy ID with the envelope before authenticated decryption and import. This does not prove backup completeness or freshness. J-003 still requires fresh-device invitations and quorum spending. E-001 conventional native policies, F-001 dealer-capable provisioning and F-002 malicious-party and implementation assurance remain architectural or research limitations. No new proof, signature path or contract claims. G-001 fresh Solidity invariants remain unverified.
- **K-001 probe remediated.** `services/wallet-api/cmd/wallet-api/{main,readiness,readiness_test}.go` bounds required database ping at two seconds, returns non-cacheable generic 503 on failure and 200 after recovery. Liveness remains separate. A simulated ping outage does not establish production failover.
- **D-001 test deadline scoped to 30 seconds** for real Bitcoin quorum recovery in `apps/web/src/lib/bitcoin-worker.test.ts`. Historical timeout did not recur locally. J-002 `apps/web/e2e/shared-modes.spec.ts` now creates a disposable mnemonic per run instead of sharing fixed identities. Collection only. J-001 arbitrary custom RPC still limited by `apps/web/scripts/csp.mjs`. No relaxation.
- **M-001 partial.** Verified six existing major action tags via upstream git refs and GitHub commit API. Pinned all 13 steps in `.github/workflows/ci.yml` per [GitHub guidance](https://docs.github.com/en/actions/reference/security/secure-use). Resolved multi-platform indexes via registry manifests, computed SHA-256 and fetched by digest for CI PostgreSQL and both `services/wallet-api/Dockerfile` bases per [Docker guidance](https://docs.docker.com/build/building/best-practices/). No image builds, hosted CI, Render edits or upstream tool pin guarantees. Refresh digests deliberately with security updates. M-002 `pnpm audit --prod --json` reported low [elliptic](https://github.com/advisories/GHSA-848j-6mx2-7j84) without a patched release and moderate minimatch [GHSA-g3hv-75wg-m249](https://github.com/advisories/GHSA-g3hv-75wg-m249) and [GHSA-c859-jr93-m5j4](https://github.com/advisories/GHSA-c859-jr93-m5j4). Lockfile parent @expo/fingerprint 0.22.0 uses 10.2.6. No forced major override, mobile changes or extended exception. No high or critical findings in that scan.

### Reproduction and outcomes

Windows amd64, Node 26.13.0, pnpm 9.15.0, Vitest 5.0.5, Go 1.27.4. No public network transactions.

- `node apps/web/scripts/vault-interruptions.mjs` passed Chromium 153.0.8010.12. Isolated origin, real IndexedDB, two tabs and controlled worker responses. Injected migration marker interruption, conflicting copies, second-put quota exception, asynchronous transaction abort, late reply, failed lock-marker write and timeout. Old pair survived both write faults. Successful commit returned the new pair.
- `pnpm --filter @qd/web exec vitest run src/lib/key-worker.test.ts` passed 1. Real handler, production KDF and OPAQUE, in-memory storage and lock adapters. Interrupted change, restart of locked session, stale credential rejection, orphan protection and locked confirmation rejection. First fixture lacked worker crypto. Supplied Web Crypto and awaited OPAQUE readiness. Separate browser and handler tests are not full browser signing acceptance.
- `pnpm --filter @qd/web exec vitest run src/lib/recovery.test.ts src/lib/bitcoin-worker.test.ts src/lib/hedera-worker.test.ts src/lib/wallet-removal.test.ts` passed 26. `pnpm --filter @qd/wallet-core exec vitest run test/qd-shares.test.ts test/recovery-escrow.test.ts test/qd-share-backup.test.ts test/qd-dkg.test.ts` passed 47 including actual share reopen after rejected commit and chain/ID mismatch rejection. Web typecheck passed after updating two storage doubles. Default Playwright discovery excludes shared tests. `pnpm --filter @qd/web exec playwright test -c playwright.modes.config.ts shared-modes.spec.ts --list` checks discovery only.
- From `services/wallet-api`, `go test ./internal/recovery ./internal/store/memory ./cmd/wallet-api` passed. `internal/recovery/password_test.go` verifies invalid versions and lengths preserve login. With TEST_DATABASE_URL targeting a disposable loopback PostgreSQL 17.12 cluster, `go test ./internal/store/postgres -run 'TestRotationRollbackAfterRecordWrite|TestRecoveryContract' -count=1` passed. Real constraint failure on second write preserved both originals. `internal/store/storetest/recovery.go` checks mismatched users, stale credentials, revoked sessions and grants, single redemption and disable. Cluster stopped. CI YAML parsed with js-yaml 4.3.3. No hosted execution.

Selected SHA-256 observations

```text
26A34501057CD31636EAB033B2EF065451C2BA720B430601483C3DE67EA14333 apps/web/src/lib/key-worker.ts
8D1D973863D30002CC9AFA1EC79CA5A1D37A8F6A2BBA4F3EAF5FBB5B09AA1B6E apps/web/src/lib/key-worker.test.ts
5D49E9DD3EC2B2DB32CFF15688DBB5139FA83797D63C08C00E3C85C56E505674 apps/web/src/lib/idb.ts
A36D2033E9335B45E39175098496018FA9843CD469FD7A739BA1045783F2264B apps/web/src/lib/vault-storage.ts
BEFF9F16393CCA138AC7FD6DDD14A2DC72F6E593308E0E7BFCAC5B439F861A7C apps/web/src/lib/vault-client.ts
4E11B36372E5FFBFED33822929B4705CE31774BB4E04F80A33A5C6F0E8D88803 apps/web/scripts/vault-interruptions.mjs
DF802D549F9488DB8F77B73ED15D47554FCDD4E5ACABA839DF21949C0B941FF8 packages/wallet-core/src/qd-shares/store.ts
6684D19A62AB474F5D425DF7E18B3E215066520C191C32547AE3FFCD2D58E431 services/wallet-api/internal/recovery/password.go
15821F7101D8F99D6C597CBAA09470B508E32690278451BBB44EF7F5BEA8FD02 services/wallet-api/internal/store/postgres/password_rotation.go
F574FDC98C0E045EA1662CD4E6DA33F615E24E29CD282A519E07D9622F393456 services/wallet-api/internal/store/postgres/recovery.go
CFB7D49BFA1D9EA61256037B00CB89538A66AA8197A0CC48645F61F6F953E1D0 services/wallet-api/internal/store/postgres/password_rotation_test.go
E771CED021767EA080B70D82090C24DDFFEB52F1B7C5FDFCD9CF97F27EF6D13D services/wallet-api/cmd/wallet-api/readiness.go
A969666293A5ECD6CF3E6BA7612008404D835DB87B228F5EF3DDC5E66BA90947 .github/workflows/ci.yml
7050EF8BF163C6A0A2AC4F73075690AA6ED1E526D2935594E02A9BE4689C66E4 services/wallet-api/Dockerfile
A6C2FB215F5D82322649705411E3B3B4B367D740745764473CF759E5EA0EDA33 docs/audits/chamelo-comprehensive-audit/2026-12-04/TEST-MATRIX.csv
```

## 13 December · individual NFTs · NFT-001–003

Base `26a8208eeda2f93f6d5897c79651c24cb7da8442` plus local changes below. Codex extended the Chamelo contributors' EVM adapter, individual HD signer, HTS worker, submission journal and Mirror reconciliation. Adhil's DKG, Raccoon parameters and shared signing paths unchanged. No public submissions or deployment. These are implementation tests, not formal guarantees.

**EVM.** `apps/web/src/app/(wallet)/assets/page.tsx` mounts `features/nft-manager.tsx` on the individual route. `packages/evm/src/nft.ts` uses [ERC-165](https://eips.ethereum.org/EIPS/eip-165) declarations and rejects ambiguous collections. [ERC-721](https://eips.ethereum.org/EIPS/eip-721) ownerOf and [ERC-1155](https://eips.ethereum.org/EIPS/eip-1155) balanceOf establish the reported holding separately from transfer logs. Only canonical uint256 decimals, including ID zero, and positive affordable quantities. Incoming candidates and selected collection history include batch movements, last 500 blocks and first 50 displayed. Manual import by contract and ID covers older holdings. Verify addresses independently. Operator inspection requires the operator address. The only permission writes are approve(zero,id) and setApprovalForAll(operator,false).

The adapter simulates a zero-value call, applies the existing chain fee strategy and nonce checks, and verifies serialized fields. Explicit review precedes the worker confirmation. Recheck ownership, permission, chain, nonce and quote age. Journal the hash before broadcast under a browser lock. Verify the receipt hash, collection event, sender change and recipient holding or permission removal. A changed holding after delivery can leave reconciliation unresolved. No automatic resubmission. Logs, interface claims and calls depend on RPC and contract honesty. Malicious or upgraded contracts may misreport results. This does not sandbox arbitrary contract behavior.

**Media.** Explicit preview only. Embedded base64 JSON or a restricted IPFS path via ipfs.io, no redirects, credentials or referrer. Both web CSP builders permit that gateway path for fetch. Limit JSON to 64 KiB and PNG to 1 MiB and 2048 pixels per dimension. Decode and redraw before displaying. Ignore scripts, links, animations and non-allowlisted names. SVG, HTML and arbitrary URLs unsupported. Gateway sees requested paths and client IP. No independent CID verification. Media never determines signing identity.

**Hedera.** `apps/web/src/features/hedera-tokens.tsx` reuses collection import, explicit association and individual Testnet submission. Discovery lists the first 100 owned serials. Mirror history scans 100 account transactions per page. Recheck the exact account, token, positive int64 serial, owner, KYC, freeze, pause, receiver signature, auto-association capacity, fee estimate and HBAR cap before signing. [SDK transfer](https://docs.hedera.com/native/tokens/transfer) uses one NftId with no allowance. Confirmation binds the serial and canonical bytes. [Royalty fallback fees](https://docs.hedera.com/native/tokens/custom-fees) can apply even without exchanged value. Block custom, mutable or uncertain schedules. Verify the hash, receipt when available, HBAR debit and exact NFT movement without fungible deductions. Mainnet HTS remains read-only.

Read-only [Testnet Mirror](https://testnet.mirrornode.hedera.com/api/v1/docs/) observation for `GET /api/v1/tokens/0.0.11848374`, `/tokens/0.0.11848374/nfts/3` and the returned owner's NFT and relationship endpoints. The NFT fee object had fixed_fees and royalty_fees and omitted fractional_fees. Initial fungible validation would block this shape. Allow that omission for NFTs only. The relationship returned numeric decimals 0 and both permission statuses NOT_APPLICABLE. No claim that this sample is transferable.

### Reproduction and local evidence

Node 26.13.0, pnpm 9.15.0, Vitest 5.0.5, viem 2.56.8, SDK 2.81.0, proto 2.26.0-beta.3. Typechecks passed for @qd/web, @qd/evm and @qd/hedera.

```powershell
$env:ANVIL_BIN="$env:LOCALAPPDATA/QD-Wallet/integration-tools/package/bin/anvil.exe"
$env:SOLC_BIN=(Resolve-Path .data/hedera-raccoon-compatibility-20261210/solc-0.8.28.exe).Path
pnpm --filter @qd/evm exec vitest run test/nft.anvil.test.ts test/nft.test.ts --reporter=verbose
pnpm --filter @qd/hedera exec vitest run test/hts.test.ts
pnpm --filter @qd/web exec vitest run src/lib/hts-policy.test.ts src/lib/hts.test.ts src/lib/nft-media.test.ts
node apps/web/scripts/nft-preview.mjs
```

12 EVM tests passed. Solidity 0.8.28, Anvil 1.7.1 loopback port 18559, chain 31337. Initial second fixture deployment outside the wallet triggered the nonce-gap check. Isolated each fixture's adapter after deployment without changing wallet nonce policy. Confirmed signed transactions on minimal test contracts follow. Fees are observed local wei, not public quotes.

| Operation | Local transaction hash | Fee |
|---|---|---:|
| ERC-721 clear #7 | 0x10d544ae8633e712ab3193fa028eafc03d44f6b730c4668447f65919542b7613 | 50496054768585 |
| ERC-721 revoke operator | 0x1cb63afd26e5cf6833c68405bce393fb2423419f25c9b4d47e71de0d173cc2c9 | 47984448073455 |
| ERC-721 send #7 | 0x8b144d063f980c8d3eec673b4d17a761d198641325bbeb1ebe0a5d305eba8026 | 51054187579455 |
| ERC-1155 revoke operator | 0x138ec2c6f4e19358bdb69504dc43108d985b28aac096a9c9ce2928dffdb81d1d | 41217452216185 |
| ERC-1155 send 3 of 5 #7 | 0xcf6189399d1588bef06f88ef2e931e4874c6b12c11fe83e3e7d12bcbd0a14fcc | 82060468456080 |

4 HTS package tests passed, including signed protobuf serial 9007199254740993. 35 web tests passed and 4 opt-in network cases skipped. Chromium 153.0.8010.12 re-encoded a PNG and blocked four hostile inputs with zero network requests. Offline Mirror fixtures exercise rejection and reconciliation only. Public HTS consensus, full browser transfer acceptance, broad collection compatibility and external gateway availability remain unqualified.

Selected SHA-256 observations

```text
E9D0F543CA3ECD665F58BB621CD03932E11B82CFBDB942DA7AF2D6E3859C3E79 packages/evm/src/nft.ts
E30CB70BCBA666091677F23907196181ADE2E81C6EFCA3AAC93670BF7B56BBA0 packages/evm/src/adapter.ts
8C37EA7696DA70B3F1863925586B272BD79CDF3EA8D50545ACB812163D4B2CEC packages/evm/test/nft.anvil.test.ts
1AEDA6BC2529067EC15CBD5DB81253C925B5A935F943CED0080D932D9A24492A packages/evm/test/nft.test.ts
EE29447E71693B9986F73866A204416C07C4D38D71A77E3ACA3DAB4F839FBD0F packages/hedera/src/hts.ts
FA9ED5B109E91B134B3E983E73C84CC548FEBE6CEE6C9957E7B16AFF056DD6E0 packages/hedera/test/hts.test.ts
7D98ACC5C67284DC6F4B01D3BB85A87D014007847B81528363E8ED96283C9A31 packages/wallet-core/src/signer/confirmation.ts
BB8F541A25FC8A7C3FEE7EAF4767CFFD957739986C16E940ACAF9002B0875875 apps/web/src/features/nft-manager.tsx
0DEC7D39F832B81C94D7CF44F72AB064796FCE81B733B422B0C6B6A1C3EA2472 apps/web/src/features/hedera-tokens.tsx
675334BAA0155C4600A063589AD780428CDBC199F02E8D4027A6EEB7FC78F46B apps/web/src/lib/hts-policy.ts
F7686B283186A76FF2162FAE0D2A92B90F9FCAA7FE2BDFB92A45B42A87AFED82 apps/web/src/lib/hts-records.ts
95812C4432AF88D621862EC07923C5CC1E9D553AB792598A50947B1335FE0795 apps/web/src/lib/hts-submit.ts
1F28EE86F70B0DF36F8057AA17589769B25AFDCF9D0DD305BA4DFD1CCFE7DE74 apps/web/src/lib/nft-media.ts
E8EC855DC1BE9090CC174970AFC01C55C0C8E31EE82437279CFB6B7D37BDE676 apps/web/scripts/nft-preview.mjs
```

## 13 December · shared Bitcoin authorization and address recovery · BTC-PQ-001–003

Base `26a8208eeda2f93f6d5897c79651c24cb7da8442` plus working files below. Adhil's DKG and existing Chamelo threshold signing, derivation, encrypted archives and native policy remain the foundation. Codex implemented this integration and regression work. See [ADR 0022](../../../adr/0022-shared-bitcoin-native-multisig-and-raccoon.md), [ADR 0024](../../../adr/0024-native-shared-wallet-release-hardening.md) and [Threshold Raccoon](https://eprint.iacr.org/2024/184). No cryptographic parameters, native script templates, consensus rules or public ledgers changed. Shared wallet operation remains Testnet4 scoped. Consensus tests use an isolated stock Core node.

### Enforcement boundary and argument

**Chamelo.** The relay checks the device signature, account, current membership and key generation. New enrollment requires a completed DKG for the same wallet and epoch. The app checks the enrolled deterministic child index. The worker verifies the archived participant, local native root and derived Raccoon public key against the pinned policy. The test now runs the existing `packages/wallet-core/src/qd-shares/dkg.ts` rounds with encrypted participant envelopes. Public child 7 matched across all shares and differed from child 8. No new DKG or proof is proposed. The [published scheme](https://eprint.iacr.org/2024/184) does not by itself establish malicious security for Chamelo's provisioning, backups, derivation or relay.

The versioned authorization digest commits to the policy, Testnet4 genesis, proposal ID, randomness, active set, expiry, exact [PSBT](https://bips.dev/174/), recipient, amount, fee, change index, input paths and any replacement policy. For each input verify the parent txid, output number, value and derived witness script. With input values vᵢ, payment A and change C (zero if absent), enforce F = Σvᵢ − A − C = reviewed fee, subject to existing bounds. Script bytes alone cannot distinguish address prefixes. Now verify the selected network even for externally supplied PSBT reviews. Reject repeated input scripts as new destinations, overlapping recipient/change and legacy v1 new signing. Saved historical evidence remains verifiable. The additional review displays outpoints, amounts, fee, change address and path, network and both thresholds. Only after explicit local consent and verified Threshold Raccoon approval does the normal worker invoke native spending keys. Enrollment proof uses a separate message domain.

The worker checks its own preceding round against local storage and binds cached retries to SHA-256 of the joint session ID, round number and payloads ordered by active party. Reordering alone preserves identity. Substitution or extra participants fail. Old caches without a matching digest require a fresh session. Partial signatures are checked against individual relay authors. SID burning, durable input reservations, encrypted share recovery and dropping restored consents remain in force. These checks assume trusted local execution and storage. They do not supply end-to-end relay confidentiality or a global transcript consistency proof. Stateless derivation does not remove state needed for replay prevention and address allocation.

**Bitcoin consensus.** Standard [SegWit v0 P2WSH](https://bips.dev/141/) commits SHA256(witnessScript). The script is sorted compressed keys with m = floor(n/2)+1 native ECDSA signatures for n participants. Every Chamelo input uses [BIP143](https://bips.dev/143/) SIGHASH_ALL. This covers outpoints, sequences, the current script and input amount, outputs, version and locktime. The PSBT-level check additionally covers all input values, network and intent. Core enforces the witness program, script and Bitcoin transaction validity. Core does not check the Raccoon key, DKG provenance, HD path, app membership, fee policy, Testnet4 label or approval expiry. Once native signatures exist, app expiry cannot retract them. An independent native quorum can spend outside Chamelo. Do not equate classical majority with the Raccoon threshold.

### Exposure and alternatives

| Spend policy | What is observable before spending | Quantum limitation |
|---|---|---|
| Current shared P2WSH | 32-byte script commitment until witness disclosure, assuming no off-chain leak | All spending keys and script are revealed at spend. Enrollment xpubs and PSBTs already expose derivable public material to participants and the coordinator. |
| Individual P2WPKH | HASH160 of one compressed key until disclosure | No native quorum. Generic idealized target preimage search has order 2^80 quantum queries for 160 bits. |
| [P2TR](https://bips.dev/341/) key or [script path](https://bips.dev/342/) | A public x-only output key at funding, even with a deliberately unknown internal secret | Discrete log of the output key permits a key-path signature. Hiding other branches or aggregating keys does not remove that exposure. |

[Shor](https://doi.org/10.1137/S0097539795293172) applies to exposed secp256k1 discrete logarithms, including [Schnorr](https://bips.dev/340/). [Grover](https://arxiv.org/abs/quant-ph/9605043) gives order 2^128 idealized target-preimage queries for a hidden 256-bit commitment. These estimates concern a preimage target, not an overall wallet security level. Known participant xpubs defeat the hiding assumption. [BIP32](https://bips.dev/32/) non-hardened child keys remain linkable to observers with the extended public key. Never publish enrollment exports. Fresh addresses minimize reuse after witness disclosure, without eliminating the mempool exposure window.

The [Core interpreter](https://github.com/bitcoin/bitcoin/blob/v32.1/src/script/interpreter.cpp) supports SHA256 preimage checks, [absolute](https://bips.dev/65/) and [relative](https://bips.dev/112/) timelocks. An independent secret hashlock could add a pre-disclosure condition but reveals a reusable preimage in the spending witness and alone does not bind the destination. A delay gates time, not a second quantum-resistant signature, and can lengthen exposure. Adding either changes the script and backup assumptions. No supported construction reviewed here verifies Threshold Raccoon in ordinary Bitcoin Script. [BIP360](https://bips.dev/360/) and [BIP119](https://bips.dev/119/) are draft proposals in the inspected sources and are excluded.

### Issuance, recovery and migration

Retain old branch 0/index 0 and current migration destination. For participant j in 1..n, issue indices j + kn with k ≥ 0. Distinct residue classes cannot collide across parties. A serialized ledger update advances the local cursor before display. Require index ≤ highest observed + 20 with initial highest −1, and index < 10000. Discover both branches through saved cursors and a 20-address history gap. Recovery merges cursor maxima and never revives old consent. A fresh scan includes index zero, spent history and change. Network errors fail closed. The [gap convention](https://bips.dev/44/) assumes history remains visible. Reorgs, dropped funding, stale backups, parallel devices for the same participant and incomplete indexers can defeat freshness or discovery. No global uniqueness guarantee. Never discard a pending deposit address when requesting another.

Existing P2WSH funds need no conversion. Keep old shares, policy, devices and roster. For dealer-era replacement use a separate completed DKG group, compare policy identifiers independently, preserve old and new archives, verify all confirmed inputs and review the exact one-output sweep with both groups. The existing migration destination remains replacement branch 0/index 0, so repeated sweeps can expose reuse. Avoid funding that address separately. Verify confirmations and scan both source branches for late funds before retiring any old signer. Old keys retain authority until the outputs are spent. The Go validator now permits nonzero receive indices only with the matching parent script and amount. Roll out compatible recovery and migration readers to every participant before using fresh receive lanes.

### Reproduction

Windows amd64, Bitcoin Core 32.1, Go 1.27.4, Node 26.13.0, pnpm 9.15.0 and Vitest 5.0.5. No public submissions.

```powershell
$env:BITCOIND_BIN="$env:LOCALAPPDATA/QD-Wallet/integration-tools/bitcoin-core/bitcoin-32.1/bin/bitcoind.exe"
pnpm --filter @qd/bitcoin exec vitest run test/shared.test.ts --reporter=verbose
pnpm --filter @qd/web exec vitest run src/lib/bitcoin-shared.test.ts src/lib/bitcoin-worker.test.ts src/lib/native-policy-contract.test.ts
pnpm --filter @qd/bitcoin typecheck
pnpm --filter @qd/web typecheck
Push-Location services/wallet-api
go test ./internal/bitcoinshared ./internal/sharedwallet ./internal/nativecustody ./internal/blockchain/btc
Pop-Location
```

9 Bitcoin tests and 7 web tests passed, both typechecks and four Go package suites passed. Offline cases include incorrect network HRP with identical script bytes, substituted inputs/fees/change/session, failed native quorum, coordinator tampering, concurrent issuance, restored cursors and gap boundaries. The relay test supplies controlled ceremony records. No public-device or distributed-network acceptance is implied.

The same-process three-party DKG generated real shares for 2-of-3 Raccoon signing. A stock offline regtest node mined funding at receive index 7. The test uses Testnet4 approval context and converts address HRP for the regtest miner only. Identical script programs are valid on regtest. Mempool acceptance, mining and gettxout with one confirmation were verified. Core rejected re-admission of both already mined payments. The second payment rederived the native keys from the fixture phrases, retaining in-memory DKG shares. Full share restore is a separate worker regression. The migration checks the destination output, not replacement-group spending.

| Mined operation | Regtest txid | vB |
|---|---|---:|
| Receive 7 to payment and change 0 | 0ffea4b781d4410cc6125c472725eebce01fdef40d656a8ccb432869c7679082 | 189 |
| Restored change 0 to payment and change 1 | a13ea5b0c7edccd6f490b3c380b6bb32c864e1440347ad680f9353943cf99767 | 189 |
| Change 1 to replacement script | 2582bcb4e8d6ad21852081d180d28855924bb3869e57a0b13e66c2de7f49e2e3 | 158 |

Selected SHA-256 observations

```text
7DAF242DBDE14049876F6E996B081B7D22B6F9EAE626AF6E3F2F690C625DA0A4 packages/bitcoin/src/shared.ts
1EB259A5252FE23F41D8D15336E9BB1D4D9ED83552E2CF9DCF070F90392EBB1B packages/bitcoin/test/shared.test.ts
F1DC9C84F718313A7064C1AE9617655E051088A2C4D9C76E5481309CB96580D7 apps/web/src/lib/bitcoin-worker.ts
361A0BA9D9D1B5B1B7217E8F4880DC0E57887CFA395E7B226FF8B478E84B1569 apps/web/src/lib/bitcoin-worker.test.ts
1F885F45C8811168D91BF4C72C14E997F2C444729E5F8E1C7E8BB78C516ADF33 apps/web/src/lib/bitcoin-shared.ts
6E723129E3582C29D02F17E3A2B3612AA9C6DC9AB34A05EF73E6C7027A76A808 apps/web/src/lib/bitcoin-shared.test.ts
66578E0D35E2BA98D895DBB2ECA72BBFF78C22B86E8F7E44C42BE130E8921DE4 apps/web/src/lib/vault-protocol.ts
DF167F1FBDCCC9DAD03FB11AAAF1BFFC4AA3B8FBD7B2DB522F9B75B3CC6C7F90 apps/web/src/features/shared/bitcoin-shared.tsx
2C71AFB8F80D3C1A56A923CD733D6308496CEB43F7B31251CE80DC4ECDBDCA17 services/wallet-api/internal/bitcoinshared/relay.go
E7FFE57A5964CDF6B681412263B7D018475CA6B01622B25E5A6E80141A4D1EA4 services/wallet-api/internal/bitcoinshared/relay_test.go
201B0E0F2A052354C58A8C6C71C89D4BFCD96B57FC96D5A3EAB898630F6B6EB0 services/wallet-api/internal/nativecustody/migration_bitcoin.go
C89D47C706D4F51B6A1082E04993477EF92A8212D9E62A3CAA3616071AC3202A services/wallet-api/internal/nativecustody/migration_test.go
```

## 13 December 2026 — Shared Bitcoin privacy and recovery (BTC-PQ-004–005)

Adhil contributed the existing distributed key generation. Chamelo contributors supplied the wallet, recovery and native custody infrastructure. Codex implemented this worker, UI and relay hardening and ran the experiments below. Base 26a8208eeda2f93f6d5897c79651c24cb7da8442 plus uncommitted files identified below. No consensus, derivation path, threshold, Raccoon parameter or funded script changes.

### Corrected defects and project arguments

- A copied browser database previously disclosed pinned extended public keys, proposals and round data. The Bitcoin worker now uses the existing phrase-derived policy escrow key with [AES-256-GCM](https://csrc.nist.gov/pubs/sp/800/38/d/final), random 96-bit IVs and a distinct local authenticated ID containing SHA-256 of the entire storage slot. Moving ciphertext across slots fails authentication. Random IV collision probability for q writes with one key is bounded by q(q−1)/2^97 assuming independent uniform IVs. Legacy plaintext is read and resealed in an [IndexedDB transaction](https://www.w3.org/TR/IndexedDB-3/) on access. Password changes retain access. Unread old data, snapshots, record names, rollback, deletion and malicious legacy record injection remain outside that guarantee.
- Enrollment now requires one-use confirmation scoped to group, account, epoch, network, participant and derivation index. The UI warns before disclosure. Relay responses request [private, no-store](https://www.rfc-editor.org/rfc/rfc9111.html#section-5.2.2.5). Inactive shared Bitcoin queries have zero cache retention time. Status summaries omit PSBTs, witness scripts and signatures. Full material is still required during signing and saved payment review.
- For an untrusted coordinator, the worker requires the exact v2 proposal digest and local nonce in live memory as well as a persisted consent. Lock and successful restoration clear live approvals. Native signing still checks the Raccoon approval and prescribed signer before using the derived child. Cached partials are verified before reuse. The BIP32 getter returns a copy, now wiped even on a throwing callback. JavaScript cannot guarantee removal of all copies. A compromised unlocked origin could issue confirmation requests. This is software isolation.
- For n members and party j numbered from 1, change indices satisfy i mod n = j−1. Distinct residues cannot intersect. Existing receive lanes start at j. Persist the full proposal digest against change before relay publication, including uncertain posts. Reject conflicts and stale indices. Forward skips stay within the 20-address discovery window and index < 10000. Old proposals remain signable at otherwise valid fresh indices. Abandoned offers consume capacity. Concurrent proposals can go stale and need rebuilding. Clones of the same participant, stale backups, old clients and dishonest chain data preclude global uniqueness.
- Restore validates the selected wallet, native root, share fingerprint and derived policy key. Preserve existing reservations, stronger signed records, offers and high-water marks. Reject conflicting histories. Separate ledger, share and pin writes do not form a single database transaction. Retain original backups and devices through verification.

### Reproduction and observations

Use the existing Bitcoin Core 32.1.0 executable and the repository dependencies from the release root in PowerShell.

```powershell
 $env:BITCOIND_BIN="$env:LOCALAPPDATA/QD-Wallet/integration-tools/bitcoin-core/bitcoin-32.1/bin/bitcoind.exe"
& $env:BITCOIND_BIN --version | Select-Object -First 1
pnpm --filter @qd/web exec vitest run src/lib/bitcoin-worker.test.ts --reporter=verbose
pnpm --filter @qd/web typecheck
pnpm --filter @qd/bitcoin typecheck
pnpm --filter @qd/wallet-core typecheck
Push-Location services/wallet-api
go test ./internal/bitcoinshared
Pop-Location
```

Seven worker cases passed with Core enabled. All three typechecks and relay tests passed. After adding earlier offer conflict rejection and a final live approval recheck, reran web typecheck and the two affected offline cases with `-t 'allocates independent|persists a real'`. Both passed including offer recovery and merging a saved final over an unsigned local proposal. No second consensus run for those final guards.

Two isolated replacement workers in one Vitest process started without shares or ledgers, rederived native keys from fixture recovery material and restored individual encrypted backups from the existing 2-of-3 DKG. Original workers were locked. Fresh branch 0 index 4 coinbase, 100 maturity blocks, three approval rounds, two native signatures, local broadcast and one confirmation. Core gettxout verified 55,000 sat recipient and expected change script. Both transactions measured 189 vB with 406 sat fee. Ephemeral regtest with Testnet4 proposal domain and local address conversion. No public network evidence. Fresh randomness changes identifiers.

| Experiment | Transaction | Confirmation block |
|---|---|---|
| Replacement quorum before change lanes, index 0 | 518f98293cfe154acb880ddca16d2db581457cd88baf8e09b281c90c455dcaca | 75db4a1b44d939c5f75f4cbe1faf190e11ff1dc650b5a7922bc298c4ee2de093 |
| Party 2 reserved change index 1, both signers accepted the bounded skip | b38dc7cdba19af8b4d0b244cb60cbb8c45948cc33f760a7c357bbffc4345c682 | 779c408efd2be8d7934c6f839ca80f31b82f2d9ee5ca7008002a7f4d2426f539 |

### Remaining trust and migration limits

[BIP32](https://bips.dev/32/) gives k_child = k_parent + IL mod n for non-hardened derivation. An xpub holder can calculate IL and subtract it from a leaked child secret recursively through both public branches. The hardened policy boundary limits ancestry. Group watch-only derivation inherently exposes the subtree to descriptor holders. Relay access to enrollments and [PSBTs](https://bips.dev/174/) is a correctable protocol limitation requiring versioned confidential distribution and recovery. HTTP cache controls cannot erase previous disclosure. Address queries can also be linked. [P2WSH](https://bips.dev/141/) reveals the script on spend. [Native signatures](https://bips.dev/143/) enforce Bitcoin transaction commitments. Bitcoin never verifies Raccoon, expiry or device consent. A native quorum outside Chamelo can spend independently.

No automatic sweep. If a policy is compromised, independently verify the new DKG roster, safety number, destination and replacement backups. Pause old issuance, rescan both branches, reconcile outstanding signatures and review the existing old-quorum migration including fees. Verify confirmations and new control before retiring old access. Monitor old descriptors for late deposits. A phrase alone cannot reconstruct missing DKG contributions. Physical replacement, stale escrow recovery across real browsers and concurrent independent hardware remain unqualified.

Working file SHA-256 values after final guards

```text
3611AF412BD05E2A91AC812D691769792B91E3FB41A4AA48A2C3AF14A28B5283 apps/web/src/lib/bitcoin-private.ts
2C5EF8E536BF81DFBCD1D6E9AE8601ED4CAC915D68F3D1FD26DB8A2C7FB905E2 apps/web/src/lib/key-worker.ts
A30D6456DCE55ED79CA130B4C17CA9D62F435783FD1908CC0230D642AF62833F apps/web/src/lib/bitcoin-worker.ts
F7BA5DE56BD52E994384EDB6D0E2C21C6CC7C8D6A8EAFA8CE2A55AD159E38E15 apps/web/src/lib/vault-protocol.ts
A432E85623ABB294B9246619DC2E5C4DF208FC95941751668ED6CF52158B0ACD apps/web/src/lib/bitcoin-shared.ts
E84CDD9AE265504563E384862E7FCD78B70A0E534186149776A441795B3B5EFC apps/web/src/features/shared/bitcoin-recovery.tsx
6B07B533EB8A34F62B6FC193408607A755D7BEC934F6FF140699DD6FDF6ADE1C apps/web/src/features/shared/bitcoin-shared.tsx
C2670A220D2F059179F646E648C9775629E042B49FB0C68FC4990EB938A5ED9C apps/web/src/lib/bitcoin-worker.test.ts
5439DF73DA31A2014C86E3D7D7D233D9733862BC1B65D9AF9E57C3685F14DB67 packages/bitcoin/src/shared.ts
4CB603C6A97C4B309C67DAA63B92E4291319D3B218EB1E724F769146DE2181A0 packages/bitcoin/test/shared-fixture.ts
2A1A5DF4E6285F7FE7F4F865DF4229FB30AF407138F064C4EB579E775CFB27BB packages/bitcoin/test/shared.test.ts
08E9BB24376D7DC60258DC9C4B0E6AB336C5C75DD7258C7617B54E5FBA2B9F2A packages/wallet-core/src/signer/keyring.ts
FBF9CE02A2E155D7AFC552AFDB3875D1904F8B828B6CD4A9FA76ED28F92BAAF8 services/wallet-api/internal/bitcoinshared/relay.go
139095AB406680BF6E1D6BDF63E91506CD02A30A78DD450D4E7159819A4B3DA2 services/wallet-api/internal/bitcoinshared/relay_test.go
```

## 13 December 2026 — Confidential shared Bitcoin relay (BTC-PQ-006–007)

Base 26a8208eeda2f93f6d5897c79651c24cb7da8442 plus the working files below. Adhil supplied the existing distributed key generation. Chamelo contributors supplied the share envelopes, vault, Raccoon and native migration flows. Codex implemented the channel, worker and web integration, relay changes and experiments. No changes to DKG rounds, deterministic Bitcoin or Raccoon paths, parameters, native threshold, P2WSH or consensus.

### Threat model and design

Assume the coordinator can read its database, rewrite, insert, delay, reorder or omit messages, substitute directory entries and replay snapshots. Participants must operate trusted, unlocked clients and compare the **entire channel digest** with every intended member using a separate authenticated channel. Check the participant list too. The built-in P-256 device signature authenticates HTTP submissions to the service. It cannot independently authenticate a sender to peers against a hostile service.

1. The existing X-Wing [HPKE base mode](https://www.rfc-editor.org/rfc/rfc9180.html) envelope provides recipient confidentiality without sender authentication. DKG delivery keys are deleted after provisioning. Reuse the suite, never those keys. Separate [HKDF-SHA256](https://www.rfc-editor.org/rfc/rfc5869.html) labels derive a Bitcoin channel root from existing recovery seed material and per-participant, per-room X-Wing and ML-DSA-65 seeds. Room scope commits to network, wallet, account, key generation and membership version. Replacements require identical recovery material. Compromising it exposes historical messages. No forward secrecy.
2. The public directory contains only participant IDs and scoped channel public keys. Each participant verifies their own entry and compares SHA-256 over the same sorted list and scope before pinning. With correct independent comparison, a directory substitution must reconcile every honest participant's locally derived entry and digest. This argument assumes collision resistance, authentic comparison, correct roster membership and trusted software. A silent comparison through the same relay would be insufficient. Local DKG or archived membership is checked at confirmation. The policy safety number remains a separate check.
3. A fresh random 256-bit content key and 96-bit IV encrypt one JSON payload with [AES-GCM](https://csrc.nist.gov/pubs/sp/800/38/d/final). Each recipient, including the sender, gets a separate HPKE encapsulation of that key. Associated data binds the protocol version, scope, roster, sender, phase and session. HPKE info also binds the recipient. [ML-DSA-65](https://csrc.nist.gov/pubs/fips/204/final) covers the header, IV, ordered recipient boxes and encrypted content before decryption. Under signature unforgeability a changed route or box requires a new valid signature. Each authorized participant can still disclose content or equivocate. This is a project argument, without a formal group security proof.
4. Installed @hpke/core 1.10.1, @hpke/hybridkem-x-wing 0.7.1 (KEM 0x647a), @noble/post-quantum 0.7.1 and @noble/ciphers 2.4.0. [X-Wing draft 11](https://datatracker.ietf.org/doc/draft-connolly-cfrg-xwing-kem/11/) is a design reference, with no claim of final RFC status or exact draft conformance. The installed suite uses X25519 and ML-KEM-768. Secret byte buffers are cleared where accessible. Library key objects and JS copies are subject to garbage collection.
5. Per-slot encrypted IndexedDB records retain digests and outgoing ciphertext for idempotent retries. Proposal slots are unique across authors. Other slots include author. Exact redelivery reproduces the same semantic result. Changed content conflicts, cross-session or cross-epoch substitution fails and repeated rows in a fetched room are rejected. Transport never confers spending approval. The existing live consent, full proposal digest, session burns, expiry, input reservations and native signature checks still apply. Deletion, split views or stale snapshots cannot be resolved by local replay checks alone.
6. Receive and change remain disjoint participant lanes. Encrypted allocation events bind policy, index and branch, plus the transaction digest for change. The worker checks the author's lane, merges receive maxima and preserves conflicting change evidence by refusing a different digest. Only the issuing party advances its receive cursor. Announcements precede display or proposal publication. Browser clients fetch the last 512 events and rescan before allocation or payment review. This bounded feed cannot ensure completeness. A relay can withhold events. Avoid simultaneous clones of one participant. Independent participants remain separated by their residue classes. Current backups carry the roster digest and allocation state. A restored anchor constrains an explicit new comparison. Older backups need independent re-verification.

### Upgrade and residual disclosure

Publish each channel public identity, compare the fingerprint outside the application, then confirm the funded policy. Legacy users privately republish their original enrollment and policy ID after checking the local pin. Authenticated copies can replace plaintext in the client view. New payments require every member's private confirmation. No automatic sweep, destructive rewrite, key rotation or retroactive secrecy. Previous plaintext and old clients remain risks. Retain the old group, backups and signed transaction evidence. Reconcile previously signed or pending payments before starting a fresh session. Ordinary signing does not resume legacy plaintext rooms.

The service routes by wallet, account, membership, device, sender, phase and session. It learns packet lengths, recipient count, timing and access patterns. Bitcoin lookup and broadcast services can still correlate addresses and transactions. An authorized member can read all group packets. Updated ordinary RPC methods reject raw payments, xpubs and mixed objects. The compatibility server can still receive old-client plaintext. Only the trusted client can ensure that encryption occurred.

The existing migration inventory independently reconstructs policies and validates exact source and destination transactions. It cannot do that with opaque enrollments. Each participant may explicitly release their own enrollment and policy ID through the separate migration path. This permanently reveals the xpub to the coordinator. The coordinator validates device signatures and the original policy proofs. Migration-specific messages remain visible. No automatic release. Any missing participant can block that process. Ordinary owner policy confirmation still locks membership. Raccoon remains enforced by Chamelo. Bitcoin verifies classical native spending conditions.

### Reproduction and evidence

```powershell
 $env:BITCOIND_BIN="$env:LOCALAPPDATA/QD-Wallet/integration-tools/bitcoin-core/bitcoin-32.1/bin/bitcoind.exe"
& $env:BITCOIND_BIN --version | Select-Object -First 1
pnpm --filter @qd/web exec vitest run src/lib/bitcoin-worker.test.ts --reporter=verbose
pnpm --filter @qd/wallet-core exec vitest run test/qd-shares.test.ts -t "X-Wing"
pnpm --filter @qd/rpc exec vitest run test/api-client.test.ts
pnpm --filter @qd/wallet-core typecheck
pnpm --filter @qd/rpc typecheck
pnpm --filter @qd/web typecheck
Push-Location services/wallet-api
go test ./internal/bitcoinshared ./internal/nativecustody
Pop-Location
```

- Eight worker cases passed with Core enabled. Three independently keyed worker instances exchanged serialized encrypted enrollment records. Two replacements imported separate encrypted backups, recovered a later allocation by encrypted replay, compared the same roster and exchanged the proposal, approvals, all three Raccoon rounds and native partials through serialized packets. Real DKG and signing. Separate storage adapters in one Node process, without a running HTTP service.
- Stock Bitcoin Core 32.1.0 mined the deposit at branch 0 index 7, 100 maturity blocks and one confirmation of the spend. The recipient received 55,000 sat. Change matched branch 1 index 1. Fee 406 sat, 189 vB. Transaction 226e5b476eb9a93db5611a968733338fba881dbccda7704e749e9a92ab70d2eb. Initial block 4748502e1077f7663ca7743a7e405eca3efc21c403a2cfca1b46378d27eaa76b. After adding backup fingerprint enforcement the same non-witness transaction was mined independently in block 41ae759d90d3f3fadaa1fc9335df3c0aa146f1b14f3866d113bd056e3bdc8594. Local regtest only, Testnet4 wallet context, address HRP converted for the fixture.
- Negative tests covered changed author, payload, recipient order, phase, epoch, outsider seed, directory substitution, changed same-slot value and recovered roster mismatch. Same-packet retry was idempotent. Five targeted X-Wing cases and 13 RPC cases passed. Both Go packages and all three typechecks passed. TestPrivateBitcoinInventoryNeedsSignedDisclosures rejected absent, partial and forged releases. Device-bound relay tests used local HTTP handlers. No PostgreSQL qualification claimed.
- Subsequent targeted runs passed the ninth case for encrypted legacy re-publication preserving policy ID and address, then the change allocation and recovery cases after peer synchronization was extended. Includes a wrong-lane announcement and another participant's conflicting change proposal. Web typecheck passed again. These last UI and peer changes were tested separately from the Core run.
- Remaining acceptance work includes multiple real browser profiles with Web Workers, IndexedDB, a real relay and PostgreSQL, stale backup and interrupted delivery cases, transport size and performance under large rosters, and independent cryptographic review. The regtest does not qualify public network operation or browser security.

Final working file SHA-256 values

```text
7502B90D5359CD627CFFFC8CD49BB6397274B9B66EDB25BDE5BCEFBEE0879C13 apps/web/src/lib/bitcoin-private.ts
80E49FF3FC5A4476863C0AAB8F940B31888289EA2B042CFBD887D737E7430494 apps/web/src/lib/key-worker.ts
7EF17F48B235F8FEC742334D622C912EDC49CBD889659AC814E6545452C3D13D apps/web/src/lib/bitcoin-worker.ts
D43602C4D277357C3D8DA7462CA713BF96175C81B6BA8C7FCE89479776CE780E apps/web/src/lib/bitcoin-channel.ts
53A7A42A4EE1DE300084D723E192EA9A0C7F445F6CDF4CDC03A24CB59D5C4C04 apps/web/src/lib/vault-protocol.ts
154FFD7E4B169FE31A8515D02CE320243D53D100FFED464C86B44BB6869742AA apps/web/src/features/shared/bitcoin-shared.tsx
8C05C619FE7ECECA0E31184111CBB91303560246DDE19E26FFBB650A80CD023C apps/web/src/features/shared/native-migration.tsx
7013063A094B80E24A4C4040BE919F1C14214510D76D51189954D50208AFB0D7 apps/web/src/lib/bitcoin-worker.test.ts
4CB603C6A97C4B309C67DAA63B92E4291319D3B218EB1E724F769146DE2181A0 packages/bitcoin/test/shared-fixture.ts
EA2B6FAD11E4F5A8A033CCCA8B53BCF4F2D3FC51D0675EBA8955F83E362BB22D packages/wallet-core/src/qd-shares/bitcoin-channel.ts
A78668E2B54A363283DAA89EA0E0577D9C9FC240FF412E0CBB2616477F1CE492 packages/wallet-core/src/qd-shares/envelope.ts
30B898708FB9119306D4A3DC88A92D65C700FFEAE9C0F9C721F175D2CB178CFA packages/wallet-core/src/qd-shares/index.ts
1D65E6136B2459D1739214D3A26A07025BAE9596D2C0CCDC3D857B2A2E4F4684 packages/rpc/src/api-client.ts
1E2C360B3D6075A405CCF4AC95639C867189A7A371FCD17A23C984D2E7E09167 packages/rpc/test/api-client.test.ts
CF06A79E36DC7777B61F472992DEE70B48486C973822C617E9E25993C5EA4CEB services/wallet-api/internal/bitcoinshared/relay.go
C6A7A8680459348A4959E6D753C548829B91F22E991D051EB2E8EF3F341E4DEF services/wallet-api/internal/bitcoinshared/relay_test.go
DA15BBCAF838C5B9E6022AEE182E057C1CAADBDF1C4D9A33605FC4D982114828 services/wallet-api/internal/nativecustody/migration_inventory.go
FD9166DD865D9C0A67F1CA3D410BDD179C57D2B0247F69DD56A065BD2C6D1D3B services/wallet-api/internal/nativecustody/migration_test.go
```

## 14 December 2026 — Browser to PostgreSQL Bitcoin qualification (BTC-PQ-008)

Adhil contributed the distributed ceremony. Chamelo contributors supplied the vault, channel, shared signing, recovery, API and history code. Codex added the browser driver, local Core bridge and read-only PostgreSQL inspector and ran the tests on uncommitted worktree 26a8208eeda2f93f6d5897c79651c24cb7da8442. No changes to wallet algorithms, native scripts, DKG parameters, network checks or consensus.

### Execution boundary

Playwright 1.63.0 launched Chromium 153.0.8010.12 headless. One browser, three independent non-persistent contexts with distinct origins' storage partitions, IndexedDB, device keys, backend accounts, cookies and dedicated Web Workers. Two signer contexts closed and two fresh contexts recovered the accounts and seats. A sixth context registered an unrelated user. Each used the actual application vault client, worker, RPC client, DKG operations and Bitcoin libraries bundled with Vite 8.3.8. The driver called them directly, without Next.js page navigation, React polling or manual button input. No route interception, synthetic blockchain responses or substitute relay. The driver compared all participant fingerprints in lieu of humans comparing them out of band.

The Go wallet-api ran on loopback with real migrations and PostgreSQL 17.12. Core 32.1.0 ran disconnected in regtest with txindex. The driver used Core cookie RPC directly to obtain parent bytes and amounts, fund, broadcast, mine and inspect UTXOs. The application retains its Testnet4 PSBT domain. Only the address HRP was converted for the miner. The Go Esplora service rejects a regtest genesis for Testnet4 (services/wallet-api/internal/blockchain/btc/identity.go). No spoofed genesis. The ordinary discovery, live fees, Esplora broadcast and rendered UI remain unqualified. Fixed 2 sat/vB input. Core detail with prevouts fed the real classifyBitcoinTransaction function and saved-payment reconciliation. Recovery used encrypted Bitcoin backups plus the disposable phrase and password transported in process memory through local browser automation. No backup-only recovery claim. Do not enable Playwright tracing or use funded credentials.

### Evidence

The first complete run mined funding 3db5a58754aabbd364d04a2865c47ee86470e17792997f7109d90b0bb5b818fc, payment 21afc10d3edd069bc62eda50c8ccd7a2b182a04bc576d50343a5b0c1e79ac39f and recovered payment c6d88f667edb10862f34b25df29bfad6c1668064ecd88adfc17ac4a356a9721c. DKG 1181 ms. PostgreSQL had 36 relay records including three public identities, zero retained private DKG envelopes and two historical device keys. When extending capture, an unbounded Playwright response wait stalled after funding 5ff18973f853a52c2e9b1265d30eaacead9fdd063217968b75c1f20a764981bf and spend d870d0b917c20b743dcff3c1f3009c6a02273ed418b81ccd2ba11b43aacf4f7a. Stopped that runner. Restricted body reads to DKG-phase and Bitcoin HTTP 200 responses with a four-second bound. No wallet failure established.

Final instrumented run on the same private regtest chain, new random accounts. The coinbase of 2,500,000,000 sat matured after 100 additional blocks. Funding tx 8725b62596bc0d60e66e27c9f4e52ddfc3401fb219778f762d57e27d9da73b78.

| Stage | Transaction | Block | Recipient sat | Change sat | Fee sat |
|---|---|---|---:|---:|---:|
| Original quorum | 3c668eb2527807b4d7fc4c333c0d0ee22b120780789a73c1ae33293724c0ccfa | 3c23008f6b5f6b6aeb88df5df8f2432ba47d27f059fefbd8f9173fe442de2ec5 | 55000 | 2499944594 | 406 |
| Two recovered signers | 804558a5c0d45db03e9e8b99013db75f4c115b3ace4ad91d5c16786d00332abc | 7db61280792e514fa64953465bf7f4f6cdbb8ca39aaebc92da8cdb94dd65063a | 65000 | 2499879188 | 406 |

Core gettxout verified each consumed outpoint disappeared, the exact recipient and change scripts, and confirmation. scantxoutset independently returned 120000 sat to the recipient. Conservation check 120000 + 2499879188 + 812 = 2500000000. The restored first signer matched the earlier final transaction and classified both outflows excluding change, with two history records after the second confirmation.

Changed ciphertext and cross-session delivery, one consent alone, reused one-shot confirmation, amount substitution and the previous payment's Raccoon approval on the second payment all failed. The old approval was rejected by both the native-signing worker and direct cryptographic verifier. Negative inputs were supplied locally using actual downloaded packets. No malicious server was deployed. The unrelated authenticated account received HTTP 404. The worker reports generic INTERNAL for several rejections, so those checks show refusal, without a distinct error taxonomy. Confirmation reuse returned CONFIRMATION_REUSED.

### Preliminary measurements

Windows x64, Core i5-12500H, Node 26.13.0, Go 1.27.4, software on one laptop. DKG start through all participants reporting complete took 971 ms over 13 iterations before the terminal check. Derivation of the same reserved branch-zero output took 4.6, 5.0 and 4.8 ms. No reservation or relay time included in derivation.

| Measured interval | Original ms | Recovered ms |
|---|---:|---:|
| Three Raccoon rounds, concurrent signers, relay delivery, combine and verify | 838 | 2225 |
| Separate verifyBitcoinApproval calls per participant | 20.6 / 19.0 | 74.8 / 73.0 |
| Proposal creation through confirmation and saved record check | 2584 | 6760 |

Execution includes automated negative probes, RPC, local mining and relay requests. Excludes setup, recovery, initial coinbase maturity, subsequent classification and human wait. Timing uses Date.now for orchestration and performance.now for local operations. This single instrumented pair cannot establish a recovery penalty. Earlier uninstrumented payment intervals were 1614 and 1572 ms.

438 browser API requests observed. DKG phase request bodies 536123 bytes and captured response bodies 4629625 bytes. Bitcoin relay 36 POST bodies totaling 931215 bytes and captured responses 12923289 bytes including repeated reads. No missing targeted response bodies. Counts exclude HTTP framing and headers. Polling amplification warrants separate measurement before production use.

Zero exact matches for participant xpubs, the two recovery phrases and passwords, proposal PSBTs, recipient string, approval signatures, partials and raw spends in scanned browser request bodies, decoded relay payloads, selected responses and API/PostgreSQL logs. This is a bounded marker scan, not a proof of non-disclosure. Logs exposed HTTP route IDs, status and timing. Packet metadata exposes group membership, phase, session, ordering and size. Across all three groups, the read-only pgx inspection decoded 95 Bitcoin rows (9 public identities and 86 private packet structures), 2410261 serialized JSON bytes, 768684 retained DKG payload bytes, nine provisioned participants without envelope ciphertext, four historical device keys and zero private DKG envelopes. No evidence of automatic migration disclosure. No assertion about historical snapshots, unrelated columns or compromised clients.

### Reproduction

Use two PowerShell 7 terminals from the release root, the installed tools and free loopback ports. Use a new private run directory for each isolated campaign. Keep all data local. Do not reuse a production configuration. Terminal A runs the API in the foreground.

```powershell
$d = 'D:/chamelo-qual-1214-repro'
if (Test-Path $d) { throw 'Choose an unused directory' }
New-Item -ItemType Directory $d,"$d/core" | Out-Null
$bin="$env:LOCALAPPDATA/QD-Wallet/integration-tools/postgres17/package/native/bin"
$btc="$env:LOCALAPPDATA/QD-Wallet/integration-tools/bitcoin-core/bitcoin-32.1/bin"
Set-Content "$d/pw" ([guid]::NewGuid().ToString('N')) -Encoding ascii
& "$bin/initdb.exe" -D "$d/db" -U qual -A scram-sha-256 "--pwfile=$d/pw" -E UTF8 --locale=C
& "$bin/pg_ctl.exe" -D "$d/db" -l "$d/pg.log" -o "-p 25432 -h 127.0.0.1" start
Start-Process "$btc/bitcoind.exe" -WindowStyle Hidden -ArgumentList "-datadir=$d/core -regtest -listen=0 -connect=0 -dnsseed=0 -discover=0 -server -rpcport=28443 -dbcache=32 -txindex=1 -printtoconsole=0"
Set-Location services/wallet-api
$env:CGO_ENABLED='0'
go build -o "$d/api.exe" ./cmd/wallet-api
$env:STORE='postgres'
$env:APP_ENV='development'
$env:HTTP_ADDR='127.0.0.1:28181'
$env:METRICS_ADDR='127.0.0.1:28182'
$env:ALLOWED_ORIGINS='http://127.0.0.1:23100'
$env:ENABLE_SHARED_WALLETS='true'
$env:ENABLE_DKG='true'
$env:MIGRATE_ON_START='true'
$env:COOKIE_SECURE='false'
$env:DEV_CREDENTIAL_RATE_BURST='200'
$env:PRICE_PROVIDER='static'
$env:DATABASE_URL="postgres://qual:$(Get-Content $d/pw)@127.0.0.1:25432/postgres?sslmode=disable"
Set-Location $d
 & "$d/api.exe" *> "$d/api.log"
```

Terminal B after /healthz is ready

```powershell
$d = 'D:/chamelo-qual-1214-repro'
Set-Location apps/web
node scripts/btc-qual-build.mjs $d
node scripts/btc-qual.mjs $d
Set-Location ../../services/wallet-api
go run ./scripts/bitcoinqualification $d
```

After inspection stop the foreground API with Ctrl+C. In terminal A use the following commands.

```powershell
& "$btc/bitcoin-cli.exe" "-datadir=$d/core" -regtest -rpcport=28443 stop
& "$bin/pg_ctl.exe" -D "$d/db" stop -m fast
```

All listeners were stopped after this campaign. Retained disposable local data outside Git at D:/chamelo-qual-1214-a. Only diagnostic error redaction and comments changed in the browser scripts after the final run. Syntax checked thereafter. SHA-256 of executed sources

```text
9EA353584432A414687BBE12DD827254C34185315ECF151D237F39486F311370 apps/web/scripts/btc-qual-browser.js
758CD930D3F141AD711AEFFCF8B43081740525728630FF0C4E036A26A14D60DE apps/web/scripts/btc-qual-build.mjs
0BBDB7E4A8FE6126C5C52964044AB11ECEF681F59C897FDB885E3C1B38E71F70 apps/web/scripts/btc-qual.mjs
2ED45858A8C8D1B606C9E7881C4A9745D9AE0C7C6319446089E22E7F1EC244E9 services/wallet-api/scripts/bitcoinqualification/main.go
EA2B6FAD11E4F5A8A033CCCA8B53BCF4F2D3FC51D0675EBA8955F83E362BB22D packages/wallet-core/src/qd-shares/bitcoin-channel.ts
7EF17F48B235F8FEC742334D622C912EDC49CBD889659AC814E6545452C3D13D apps/web/src/lib/bitcoin-worker.ts
D43602C4D277357C3D8DA7462CA713BF96175C81B6BA8C7FCE89479776CE780E apps/web/src/lib/bitcoin-channel.ts
CF06A79E36DC7777B61F472992DEE70B48486C973822C617E9E25993C5EA4CEB services/wallet-api/internal/bitcoinshared/relay.go
C53CA950C2590290A18AFBD4A6476FFA74085EA633025E622C0625D01F2867E5 packages/rpc/src/shared-dkg.ts
```

## 14 December 2026 — Shared Bitcoin relay transport comparison (BTC-PQ-009)

The instrumented control reproduced BTC-PQ-008 within 188 bytes. Of 12,923,101 response bytes, repeated GET rows within the same Chromium profile accounted for 9,733,235 reserialized bytes. Successful POST echoes added 934,440 bytes. The signing rounds themselves contained 186,628 raw Raccoon bytes across both spends. Adhil's DKG and Chamelo's crypto and wallet code were reused. Codex instrumented the browser harness, changed the Go and RPC transport and ran this comparison. Base 26a8208eeda2f93f6d5897c79651c24cb7da8442 with existing uncommitted research changes.

### Matched local runs

Same laptop, installed tools, loopback PostgreSQL 17.12, Go 1.27.4, Chromium 153.0.8010.12, Playwright 1.63.0 and unmodified offline Core 32.1.0 as BTC-PQ-008. Fresh profile contexts, wallets, keys, DKG and replacement profiles each run. Shared disposable database and regtest node, separate wallet scopes. No intercepted or mocked requests. The driver exercised real browser modules and Go endpoints, using direct Core RPC for chain operations. No Next.js screen automation, Testnet4 upstream or user idle time. Each measurement is one complete run. Body bytes exclude headers, URLs including new cursor parameters, TLS, CORS and lower network layers. A repeated GET row means a message ID already downloaded by that profile. Counts exclude other profiles' necessary copies. Repeat bytes use JSON.stringify of each repeated row without array delimiters. Unchanged counts include empty fetches.

| Bitcoin response category | Before bytes | After bytes | Calls before → after | Rows before → after | Repeated rows before → after |
|---|---:|---:|---:|---:|---:|
| Enrollment, directory and policy | 1,553,751 | 674,329 | 15 → 15 | 108 → 45 | 63 → 0 |
| Allocation history | 168,731 | 143,524 | 7 → 7 | 13 → 11 | 2 → 0 |
| Payment sessions | 10,266,179 | 1,442,115 | 48 → 36 | 308 → 42 | 266 → 0 |
| POST receipts | 934,440 | 2,664 | 36 → 36 | — | — |
| Total | 12,923,101 | 2,262,632 | 106 → 94 | 429 → 98 | 331 → 0 |

Relay responses fell **82.49%**. Including unchanged 931,202-byte uploads, Bitcoin body traffic fell 76.95%. Unchanged signing reads fell from 22 to 10. Four unchanged enrollment reads remained. The harness asks for multiple phases from the same transcript and repeatedly reads earlier messages. These are explicit driver requests, not a measurement of React polling intervals. Neither the recent-proposal list nor on-chain wallet history downloads contributed to this measured total. A sliding history window can require resets in longer runs.

### Payload accounting

The 36 posts comprised three public identities (9,504 decoded X-Wing and ML-DSA public key bytes) and 33 encrypted messages. Both runs had identical upload sizes. For three recipients, each private packet adds 3 × (1,120 encapsulation + 48 wrapped key) + 3,309 signature + 12 IV + 16 tag = 6,841 bytes before encoding. The following stages are cumulative. 279,306 private JSON bytes before encryption plus 225,753 private crypto overhead and 9,504 public key bytes give 514,563 bytes. Inner JSON, field names, roster digest, identity labels and encoding bring this to 691,774. Outer base64url brings this to 922,375. Signed HTTP request JSON adds 8,827 bytes. No secret keys, messages or ciphertext bodies written by instrumentation.

| Upload category | Raw round bytes | Plain JSON bytes | HTTP body bytes |
|---|---:|---:|---:|
| Directory | — | public keys | 17,847 |
| Enrollment | — | 22,395 | 77,655 |
| Policy | — | 237 | 38,250 |
| Allocations | — | 454 | 38,728 |
| Proposals | — | 2,510 | 29,738 |
| Consents | — | 648 | 51,700 |
| R1 | 57,472 | 76,732 | 186,940 |
| R2 | 71,812 | 95,852 | 220,928 |
| R3 | 57,344 | 76,556 | 186,624 |
| Native partials | — | 3,772 | 57,254 |
| Final txids | — | 150 | 25,538 |

Separately, DKG phase uploads were 536,123 bytes each. HTTP 200 response bodies fell from 4,631,241 to 1,777,474 bytes (61.62%). DKG message GETs delivered 468 → 93 rows and 3,085,614 → 951,516 decoded payload bytes. Of those, 2,294,514 → 160,416 bytes repeated by profile, endpoint path and payload hash. This metric can count identical independent contributions and is distinct from relay row IDs. The DKG phase also reads generation summaries. Late arrivals sorted by party or set can force complete refreshes. No ceremony math or key material changed.

### Implementation and safety

- Opt-in sync=1. After normal device, membership and recipient filtering, the Go handler computes a SHA-256 cursor over a domain-separated scope and the ordered JSON rows including delimiters. A returned count and digest must match the exact current prefix. Only the suffix is sent on a match. Otherwise base zero replaces the snapshot. This handles changed rows, late insertion, deletion, expiry, epoch changes and window shifts. A cursor is neither an authentication credential nor a proof of relay completeness. No database migration.
- The RPC client combines simultaneous reads for the same authenticated path and reconstructs the full transcript. An in-memory 32-entry cache with an estimated 8 MiB payload budget is replaced on login, logout and authentication renewal. It excludes legacy plaintext Bitcoin rooms and DKG private envelopes. It retains encrypted packets, channel public identities and public DKG transport rows. No decrypted wallet cache. Errors propagate instead of serving stale data. Existing signatures, recipient checks, replay guards, human verification requirements and transaction commitments still apply. Old callers receive full snapshots and POST echoes. Updated callers request ID receipts only after the server accepts the original signed submission.
- The server still loads, orders and hashes the authorized rows. No reduction in database read cost is established. An adversarial relay can still withhold or delay messages. A bounded client cache may evict large rooms. Query parameters expose progress to intermediaries that log URLs. Client-side verification of reconstructed transcripts still costs CPU.

### Timing and correctness

| Interval, ms | Before | After |
|---|---:|---:|
| DKG, 13 iterations | 982 | 1,083 |
| Address derivation, three profiles | 4.5 / 4.8 / 4.7 | 4.6 / 4.3 / 4.1 |
| Raccoon rounds through verification, original / recovered | 710 / 595 | 640 / 607 |
| Verification only, first spend | 23.7 / 23.8 | 17.4 / 18.0 |
| Verification only, restored spend | 14.8 / 14.9 | 15.2 / 14.7 |
| Proposal through confirmation, original / recovered | 1,839 / 1,736 | 1,733 / 1,685 |

Wall times include the same negative probes as BTC-PQ-008. Latency results are mixed. No statistical speedup claim. Both runs showed one confirmed 55,000 sat payment, two fresh restored signers spending its change for 65,000 sat, 406 sat fee per spend, 4,999,879,188 sat remaining and a 120,000 sat recipient UTXO total. Saved history contained both payments. Tampered packets, session rebinding, confirmation reuse, insufficient consent, amount substitution, prior Raccoon authorization and a nonmember failed in both runs. Zero unread targeted responses and zero known plaintext marker matches. Read-only PostgreSQL inspection across both groups found 72 relay records and zero retained private DKG envelopes.

| Run | Funding txid | First spend | Restored spend |
|---|---|---|---|
| Control | c4b2154b44786dc764f93795072584d8b0dcc545f1395bc3792b6cd29a4ed227 | 940b12bd8ee791ae78c40e0b4940acc5fa4b5702dfe687842288046576cb7530 | 91eb08fd70955d45da46f375028b435ed849d21620117895403f6696b1d3c942 |
| Incremental | 9ddc55e22a3558702bb62935ee872ccdba43ba8c73c2a2c0ae32a4beef6e4d0d | 8490ec885245527d35ca68967d97e4e7241c5ebd2a9f82d3959eefa06df8f04a | b24a83f7afbabf2e7042a5cdbce09b3762e9d0bb120abda260e675986588d9b4 |

### Reproduction

Use the BTC-PQ-008 PowerShell setup in a new disposable directory. For the control run use the pre-optimization API and RPC client with the instrumented btc-qual scripts. For equivalent full reads in a separate test copy use direct GET returning messages for both RPC list methods, no synchronization or coalescing, and omit receipt=id on POST. For the optimized run rebuild the Go binary and browser bundle from the updated sources. The measured runs kept the same node and database between API starts. Run the following from the release root with $d matching the setup.

```powershell
pnpm --filter @qd/rpc exec vitest run test/api-client.test.ts test/message-sync.test.ts test/shared-dkg.test.ts
pnpm --filter @qd/rpc typecheck
pnpm --filter @qd/web typecheck
Push-Location apps/web
node scripts/btc-qual-build.mjs $d
node scripts/btc-qual.mjs $d
Pop-Location
Push-Location services/wallet-api
go test ./internal/bitcoinshared ./internal/sharedwallet ./internal/platform/httpx
go run ./scripts/bitcoinqualification $d
Pop-Location
```

19 RPC tests passed, including simultaneous reads, snapshot replacement, invalid prefixes, revoked access, exclusions and mixed server versions. Both typechecks and all three Go packages passed. TestMessagePrefix covers unchanged, appended, changed, reordered, truncated and cross-scope snapshots. Services stopped. Local aggregate output retained at D:/chamelo-qual-1214-transport/baseline.log and after.log. Final SHA-256 values follow. Only import and comment placement in the RPC client changed after measurement.

```text
511C7A104107083082C34023D84E6794797F38D2B85165BC14FF88EBFE1392EB apps/web/scripts/btc-qual-browser.js
CE36DCDB432B8E5212709E7D48128EDDB17C63A39430BD82691A620B1671014C apps/web/scripts/btc-qual.mjs
125EF71545B812BB5A48168219755D1C9A911897EF05FA915724C41610FCD9E1 packages/rpc/src/api-client.ts
B1AC9A9BD098A4E2BB63A6B1723D1A57BC605DB501A3DFF305E8982A90540165 packages/rpc/src/message-sync.ts
EB00B84BB6D98737581BF1F672B42C659374E4D0271158F070CF449E48DAB0C7 packages/rpc/test/message-sync.test.ts
DAE26E9E15A3947B50B7C18D408EB2FED2878C7A65D295CC3A66900E18E51C92 services/wallet-api/internal/bitcoinshared/relay.go
7B406651813DE1D62B6E0CBEEF1A103EDDE9541374AF78F927359213DA5F5F6A services/wallet-api/internal/sharedwallet/keygen_handlers.go
4C81BAFA6A3D0610C1D03B36AC13696A7BA6E8D7D3379D13400E06C69A13BD4F services/wallet-api/internal/platform/httpx/messages.go
F65971E6809FE5D48EF343FB4F0BC51054288BF17C6802C5C21324927C905322 services/wallet-api/internal/platform/httpx/messages_test.go
```

## 14 December 2026 — Local release integration (INT-001)

Qualified code and test revision `75cecdfaeb49d2d0f768dab99dc50a152b5459b3`. The following documentation commit records the result. Base `a95025670fca0a5246cc02dca69dba6043638476`. The historical index was committed unchanged as `78b0f791b33001ac1723d29f89cbcfdaf068beae` with parents `26a8208` and `dab0126`. Later unpublished work was grouped by release scope. Adhil's DKG and shared infrastructure remain in ancestry, along with his wallet home and animated branding through `8b91f6c` and `3cca219`. Chamelo contributors retain original authorship. Codex assisted with integration, conflict resolution and qualification for Chandanapt.

The receive-sheet conflict combined the responsive QR layout, copy action and path disclosure with pre-funding aliases and existing-account linking. The web lock was regenerated from main without the mobile workspace. Android, experimental Hedera Raccoon vault code, local keys, operational backups and raw browser traces stay outside this release. No migration SQL differs from main. No cryptographic parameters or consensus rules changed.

**Local reproduction.** Windows x64, Node 26.13.0, pnpm 9.15.0, Chromium 153.0.8010.12, PostgreSQL 17.12, Bitcoin Core 32.1 regtest. Use fresh disposable databases and profiles. Retain test output privately.

- Frozen install, `pnpm -r --workspace-concurrency=2 typecheck`, `ANVIL_RPC_URL=http://127.0.0.1:8545 pnpm -r --workspace-concurrency=1 test` on local chain 31337. 762 passed, 40 skipped. Web production export and CSP generation passed with localhost:8080 and local and shared wallet features enabled. Rechecked web types after fixture edits.
- From apps/web run `pnpm exec playwright test -c playwright.usability.config.ts -g "asset inspection|shared setup"` with QD_UI_E2E=1 and QD_E2E_API_PORT=8080. Four desktop and mobile viewport checks passed, including ERC-20 controls, payment rejection, alias QR and simulated Mirror Node funding. Nine landing motion checks passed with playwright.motion.config.ts. Use playwright.shared.config.ts with account-recovery.spec.ts and shared-wallet.spec.ts, local Anvil and the in-memory Go API. Password and phrase restoration passed. The five-participant test initially deleted the legacy database and the share correctly survived. Updated the isolated test to require and remove just qd-vault/kv/qdShareStore, leaving replay records and the vault intact. The targeted rerun passed 3-of-5 provisioning, wrong-password rejection and encrypted share restoration.
- From services/wallet-api run `go vet ./...` and `go test -race -p 1 ./...` with TEST_DATABASE_URL set to the isolated database. 27 packages passed on host Go 1.27.4. With GOTOOLCHAIN=go1.26.12 and CGO_ENABLED=0, `go build -p 2 -trimpath ./cmd/wallet-api` and `go test -v ./internal/platform/db` passed. The migration tests covered legacy version 18 refusal, recovery upgrade and address-network coexistence through version 21. Local compiler build only, no container or deployment validation.
- `go run golang.org/x/vuln/cmd/govulncheck@v1.11.0 ./...` flagged GO-2026-7052, GO-2026-7051, GO-2026-7049 and GO-2026-7038 on host 1.27.4. Do not distribute that binary. The release compiler 1.26.12 passed the scan and was verified with go version -m. OSV 2.7.1 passed with the existing exception. `pnpm audit --prod` reported one low elliptic advisory GHSA-848j-6mx2-7j84. No new suppression. Gitleaks staged and range scans found no leaks. The publication review included a per-path content and hash inventory. These checks cannot prove absence of secrets.

**BTC-PQ-009 integration replay.** Reuse the preceding isolated harness with the pinned API and separate btcqa database (same database substitution in the local read-only inspector). Actual browser worker contexts, Go, PostgreSQL and Core RPC, with the runner coordinating local broadcast and mining. DKG 4,555 ms. Raccoon 3,948 and 2,629 ms. Payment timings 9,581 and 7,470 ms. Funding `ddd6913d2fe26a46cc16099c9de7b90a8516bcfa28f3158112df91c837b0a9d5`. Payments `37240c9d8fc06801ab29acc92b78a96a283d00cd4c4808fed67511f5add9d089` (55,000 sat) and after recovery `55eeb7f6bc2fc1358e999d170493d7d4a9cb694b21f5d8e2477759385a7468c8` (65,000 sat). Fees 406 sat each. Recipient 120,000 sat, final change 4,999,879,188 sat. Relay responses 2,262,641 bytes versus 2,262,632 in the optimized reference and 12,923,101 before optimization. No unread responses or sampled marker hits, 36 relay posts. Tampering, rebinding, insufficient participants, replay, substitution and nonmember probes failed closed. Several reported generic INTERNAL errors, limiting cause attribution. This single local run is not a throughput guarantee or public-network result. Live WalletConnect, public HTS and Hedera PQ qualification remain separate gates.
