# QD Wallet

A non-custodial, multi-chain wallet (Ethereum / EVM now, Monero and QD/MPC signing later) with a web client, a Go backend and shared TypeScript wallet libraries.

> **Status: V1 preview, testnet/local use only.** Not audited. Do not use with real funds.

- **Specification:** [docs/architecture/qd-wallet-v1-technical-spec.md](docs/architecture/qd-wallet-v1-technical-spec.md)
- **Decisions (ADRs):** [docs/adr/](docs/adr/README.md)
- **API contract:** [docs/api/openapi.yaml](docs/api/openapi.yaml)
- **Network registry:** [docs/api/networks.json](docs/api/networks.json) ([ADR 0015](docs/adr/0015-one-network-table-asserted-from-both-sides.md))
- **QD protocol analysis:** [docs/qd-protocol/](docs/qd-protocol/README.md)
- **Contribution and supervisor review pack:** [docs/contributions/](docs/contributions/README.md)
- **Enable another chain:** [docs/operations/enable-an-evm-chain.md](docs/operations/enable-an-evm-chain.md)
- **Shared wallets (50% approvals) and multi-user local testing:** [docs/architecture/shared-wallet-authorization.md](docs/architecture/shared-wallet-authorization.md) ([ADR 0017](docs/adr/0017-shared-wallet-approval-policy-separate-from-raccoon-threshold.md))
- **Shared-wallet key generation and share provisioning (trusted dealer):** [docs/architecture/shared-wallet-key-generation.md](docs/architecture/shared-wallet-key-generation.md) ([ADR 0018](docs/adr/0018-shared-wallet-trusted-dealer-keygen-and-hpke-share-delivery.md))
- **Distributed key generation (no dealer, testnet, `ENABLE_DKG`):** [ADR 0027](docs/adr/0027-distributed-key-generation-for-threshold-raccoon.md)
- **Shared-wallet signing and on-chain execution (QdAccount on Anvil):** [docs/architecture/shared-wallet-signing-and-execution.md](docs/architecture/shared-wallet-signing-and-execution.md) ([ADR 0019](docs/adr/0019-networked-threshold-raccoon-signing-and-qdaccount-execution.md))

## What works today

| Area | Status |
|---|---|
| Spec, ADRs, API contract, schema | ✅ |
| Wallet core: BIP-39, BIP-32/44, encrypted vault, HD signer | ✅ tested against official vectors and viem |
| Ethereum: balances, fees, send, receive, history, tracking | ✅ verified end-to-end on Anvil. 🚧 Ethereum Sepolia connected (see [Networks](#networks)) |
| Multi-chain EVM: Base, Arbitrum One, Polygon PoS and their testnets | ✅ Ethereum Sepolia, Base Sepolia, Arbitrum Sepolia and Polygon Amoy are selectable and read live blocks through the RPC proxy. 🚧 The four mainnets are declared but gated ([runbook](docs/operations/enable-an-evm-chain.md)) |
| Per-chain fee strategies | ✅ Ethereum fee-history tiers, the OP-stack L1 data fee (Base), `eth_gasPrice` (Arbitrum), the Polygon minimum tip ([ADR 0016](docs/adr/0016-per-chain-fee-strategies.md)). Unit-tested against a fake node. 🚧 The first quote against a live rollup is still to come |
| Web wallet (Next.js) | ✅ onboarding, backup, import, unlock, accounts, networks, send/receive, activity, security, settings |
| Shared wallets: approvals | ✅ independent participants, invitations, immutable proposals, device-key-signed approvals, atomic threshold evaluation, ⌈N/2⌉ participant approval (backend + client, tested) |
| Shared wallets: key generation | ✅ trusted-dealer T-of-N Threshold Raccoon, HPKE X-Wing share delivery to each participant's device, encrypted share storage |
| Shared wallets: EVM execution | ✅ networked three-round Threshold Raccoon signing between participants' devices, coordinator combine + verify, execution through an on-chain Raccoon verifier and smart account, receipt-confirmed. Tested end to end on Anvil, not on a public testnet |
| QD/MPC signing | 🚧 D1 resolved ([analysis](docs/qd-protocol/README.md), [ADR 0014](docs/adr/0014-qd-wallet-protocol-threshold-raccoon-with-stateless-derivation.md)). `packages/qd-crypto` protocol done |
| Mobile (Expo) | ⏳ not started |
| Monero | ⏳ blocked on the ADR 0006/0007 spike |
| Security architecture (KMS, policies, recovery) | ⏳ partial (KeyManager interface, audit log, security events) |
| Production infra | ⏳ CI + compose only |

## Layout

```
apps/web                 Next.js static wallet UI (KeyWorker holds keys)
services/wallet-api      Go modular monolith: auth, RPC proxy, history, tracking, audit
packages/wallet-core     Mnemonic, vault, derivation, Signer/HDSigner, confirmation tokens
packages/blockchain      Chain-agnostic adapter interface, networks, assets, amount maths
packages/evm             EVM adapter (viem)
packages/transaction     Send state machine, risk checks, error mapping
packages/rpc             Typed API client, device-key auth, proxy transport
packages/shared-types    Wire types (mirror openapi.yaml)
packages/ui              Design and motion tokens
packages/qd-crypto       QD-Wallet: post-quantum threshold (Threshold Raccoon) signing, stateless derivation
```

## Networks

| Network | Id | RPC / data source | Activity history |
|---|---|---|---|
| Ethereum Sepolia | `11155111` | Alchemy | Alchemy |
| Arbitrum Sepolia | `421614` | Alchemy (public RPC as a second upstream) | Alchemy |
| Base Sepolia | `84532` | public (`https://sepolia.base.org`) | none |
| Polygon Amoy | `80002` | public (`https://polygon-amoy.drpc.org`) | none |
| Localhost (Anvil) | `31337` | local node | local scanner |

Mainnets (Ethereum, Base, Arbitrum One, Polygon PoS) are declared in the registry but gated.

The browser never sees provider URLs or keys. It talks to wallet-api's authenticated RPC proxy, which reads its upstreams from the server environment (`EVM_RPC_<chainId>`). wallet-api disables any upstream whose `eth_chainId` does not match its configured chain. The network selector lists only chains the API can reach (`GET /v1/networks`). To add a chain, follow [docs/operations/enable-an-evm-chain.md](docs/operations/enable-an-evm-chain.md).

**Notes**

- The Alchemy app used here answers `403` for Base Sepolia and Amoy, so those two run on public endpoints. Balances, fees and sends work, but **Activity stays empty**. Enabling those networks on the Alchemy app and adding `HISTORY_PROVIDER_84532` / `HISTORY_PROVIDER_80002` fixes that.
- Verified live: each chain passes the `eth_chainId` check, is listed by `GET /v1/networks`, appears in the selector and reports a block number (`apps/web/e2e/multi-network.spec.ts`). Not yet verified: a fee quote against a real rollup, the remaining gate in [ADR 0016](docs/adr/0016-per-chain-fee-strategies.md).
- Sepolia: the Receive screen links to the [Alchemy Sepolia faucet](https://www.alchemy.com/faucets/ethereum-sepolia) and transactions link to [sepolia.etherscan.io](https://sepolia.etherscan.io/). The other three show no faucet link because no faucet URL has been verified; use the provider's own faucet.
- Sepolia history: `HISTORY_PROVIDER_11155111=alchemy` is enabled, and `GET /v1/activity` answers 200. The server always serialises `flags` as an array (this fixed a `Cannot read properties of null` crash).
- Fixed: native transfers to new accounts failed out of gas. The EVM adapter hardcoded 21,000 gas for recipients without contract code, but a transfer that creates a new account costs about 207,000 gas on Sepolia. The adapter now always calls `eth_estimateGas`, adds a 20% margin and floors the result at 21,000. A failed estimate stops the send. Regression tests: `packages/evm/test/evm.test.ts`. A successful live send is still to be confirmed.

## Quick start (no Docker)

Requirements: Node 22+, Go 1.26+, [Foundry](https://getfoundry.sh) (`anvil`).

```bash
corepack enable && pnpm install          # or: corepack pnpm@9.15.0 install
make anvil                               # terminal 1: local chain (chain id 31337)
make api                                 # terminal 2: wallet-api, in-memory store
cp apps/web/.env.example apps/web/.env.local
make web                                 # terminal 3: http://localhost:3000
```

Import the Anvil test phrase `test test test test test test test test test test test junk` to get funded accounts, or create a wallet and run `make fund ADDRESS=0x…`.

With Docker: `cp .env.example .env && make up` starts Postgres, Redis, Anvil, wallet-api, the OTel collector, Prometheus and Grafana.

### Testnets locally

```bash
cp .env.example .env     # gitignored; never commit it
# set your own key in .env, for example:
# EVM_RPC_11155111=alchemy=https://eth-sepolia.g.alchemy.com/v2/<YOUR_ALCHEMY_API_KEY>
# HISTORY_PROVIDER_11155111=alchemy
make api                 # terminal 1: picks up the .env values
make web                 # terminal 2: http://localhost:3000
```

In the app, choose **Ethereum Sepolia** in the network selector. Under the balance you should see `Ethereum Sepolia · #<latest block>`, which updates every ~15 s. To get test ETH, open **Receive**, copy the address and use the faucet.

## Tests

```bash
make test-ts                                            # unit tests (all TS packages)
ANVIL_RPC_URL=http://127.0.0.1:8545 pnpm -r test        # + Anvil integration
make test-go                                            # Go unit tests
pnpm --filter @qd/web build && make e2e                 # Playwright (desktop + mobile)
E2E_API_URL=http://localhost:8080 make e2e              # include the full-stack suite
```

Playwright configs in `apps/web`:

| Config | Covers |
|---|---|
| `playwright.config.ts` | static build on `:3100`, including the production CSP check. wallet-api only answers CORS for `ALLOWED_ORIGINS` (default `http://localhost:3000`), so add `:3100` to it or backend calls are blocked |
| `playwright.local.config.ts` | the same suite against the dev server on `:3000`. Only `serves strict security headers` fails there, because it asserts the production CSP |

```bash
make web                                                # terminal 1: :3000
pnpm --filter @qd/web exec playwright test --config=playwright.local.config.ts --project=desktop
```

Known issue: none for the unit-test run. `apps/web` has a `vitest.config.ts` limited to `src/**`, so `pnpm -r test` does not pick up the Playwright specs in `e2e/`. There is no lint script yet.

Go tests need a Go 1.x toolchain. Without one, run them in a container:

```bash
MSYS_NO_PATHCONV=1 docker run --rm -v D:/wallet:/src -w /src/services/wallet-api \
  golang:1.26.12-bookworm sh -c 'go vet ./... && go test ./...'
```

## Security model

Keys are generated and used only on the device, inside a dedicated Web Worker. The recovery phrase is encrypted with Argon2id + AES-256-GCM and never leaves the browser. The device builds every transaction, decodes the review screen from the exact bytes being signed, and signs only with a single-use confirmation token bound to those bytes. The backend authenticates devices with non-extractable P-256 keys, proxies RPC so provider keys stay private, and cannot move funds. The known residual risk of a hosted web wallet (malicious code delivery) is documented in ADR 0005.

Signature scope: Ethereum transactions are signed with the conventional BIP-32/44 secp256k1 ECDSA signer (`HDSigner`, path `m/44'/60'/0'/0/n`, MetaMask-compatible) inside the KeyWorker. The Threshold Raccoon signer in `packages/qd-crypto` is **not** used for ordinary Ethereum transactions, because a Raccoon signature is not valid for an ordinary Ethereum account. Shared wallets hold funds in a `QdAccount` smart contract that verifies Raccoon signatures on chain (`contracts/`, ADR 0019). Personal accounts are unaffected.

## Local development notes

- Reloading the page **locks the wallet** by design: unlocked keys live only in worker memory.
- On Windows with a 32-bit MinGW gcc, run Go with `CGO_ENABLED=0` (go-ethereum falls back to its pure-Go crypto). The `-race` detector needs cgo and runs in CI instead.
