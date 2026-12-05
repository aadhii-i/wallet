# Architecture Decision Records

| ADR | Title | Status |
|---|---|---|
| [0001](0001-monorepo-tooling-pnpm-turborepo-go-module.md) | Monorepo tooling: pnpm + Turborepo + Go module | Accepted |
| [0002](0002-client-side-transaction-construction-and-signing.md) | Client-side transaction construction and signing | Accepted |
| [0003](0003-viem-without-wagmi-inside-the-wallet.md) | Viem without Wagmi inside the wallet | Accepted |
| [0004](0004-web-vault-argon2id-aes-256-gcm-in-indexeddb-inside-a-web-worker.md) | Web vault: Argon2id + AES-256-GCM in IndexedDB, inside a Web Worker | Accepted |
| [0005](0005-hosted-static-web-app-with-hash-based-csp.md) | Hosted static web app with hash-based CSP | Accepted (residual risk) |
| [0006](0006-monero-via-client-side-wallet-monero-ts.md) | Monero via client-side wallet (monero-ts) | Proposed — M5 spike |
| [0007](0007-monero-key-derivation-from-the-bip-39-root.md) | Monero key derivation from the BIP-39 root | Proposed — M5 spike |
| [0008](0008-device-key-authentication-cookie-sessions-for-web.md) | Device-key authentication; cookie sessions for web | Accepted |
| [0009](0009-rpc-proxy-with-allowlist-and-provider-pool.md) | RPC proxy with allowlist and provider pool | Accepted |
| [0010](0010-metamask-compatible-evm-derivation-path.md) | MetaMask-compatible EVM derivation path | Accepted |
| [0011](0011-prices-fetched-by-the-backend-for-the-whole-token-list.md) | Prices fetched by the backend for the whole token list | Accepted |
| [0012](0012-append-only-hash-chained-audit-log.md) | Append-only hash-chained audit log | Accepted |
| [0014](0014-qd-wallet-protocol-threshold-raccoon-with-stateless-derivation.md) | QD-Wallet protocol: Threshold Raccoon with stateless derivation | Accepted (research/testnet) |
| [0015](0015-one-network-table-asserted-from-both-sides.md) | One network table, asserted from both sides | Accepted |
| [0016](0016-per-chain-fee-strategies.md) | One fee engine, per-chain fee strategies | Accepted |
| [0017](0017-shared-wallet-approval-policy-separate-from-raccoon-threshold.md) | Shared-wallet approvals are a policy layer, separate from the Raccoon key | Accepted (research/testnet) |
| [0018](0018-shared-wallet-trusted-dealer-keygen-and-hpke-share-delivery.md) | Shared-wallet key generation by a trusted dealer, with HPKE X-Wing share delivery | Accepted (research/testnet) |
| [0019](0019-networked-threshold-raccoon-signing-and-qdaccount-execution.md) | Networked Threshold Raccoon signing, and execution through an on-chain Raccoon verifier (QdAccount) | Accepted (research/testnet) |
| [0020](0020-bitcoin-support-and-address-policy.md) | Bitcoin support and address policy | Accepted |
| [0021](0021-bitcoin-change-recovery-and-utxo-validation.md) | Recoverable Bitcoin change and verified spending inputs | Implemented; locally validated |
| [0022](0022-shared-bitcoin-native-multisig-and-raccoon.md) | Shared Bitcoin multisignature plus Raccoon approvals | Implemented research preview; release limits documented |
| [0023](0023-shared-hedera-native-threshold-and-raccoon.md) | Shared Hedera native threshold custody and Raccoon approvals | Implemented Testnet research extension |

ADR 0013 (threshold ECDSA for EVM EOAs) is still open. D1 showed that QD is a lattice scheme, not threshold ECDSA, so 0013 is only needed if ECDSA MPC accounts are still wanted.

- [0024: Native shared-wallet release hardening and coordinated migration](0024-native-shared-wallet-release-hardening.md) — approved lifecycle; local hardening implemented; release gates pending.
- [0025: Account and shared-wallet recovery](0025-account-and-shared-wallet-recovery.md) — recovery phrase or username + password (OPAQUE); accepted, implementation in progress.
- [0026: Bitcoin network readiness and confirmation handling](0026-bitcoin-network-readiness.md) — separate upstreams and fail-closed readiness; public-network verification pending.
- [0027: Distributed key generation for Threshold Raccoon](0027-distributed-key-generation-for-threshold-raccoon.md) — contribute-and-add DKG replacing the trusted dealer; implemented for testnet behind `ENABLE_DKG`, pending external review.
