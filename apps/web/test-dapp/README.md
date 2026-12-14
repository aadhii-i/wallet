# Chamelo Sepolia development checkout

From the repository root run each command in a separate terminal.

```powershell
pnpm --filter @qd/web dev
python -m http.server 5174 --bind 127.0.0.1 --directory apps/web/test-dapp
node apps/web/test-dapp/check.mjs
```

Open http://localhost:3000/web3 with an unlocked, backed-up individual account on Ethereum Sepolia. Toggle the local app and connect. The iframe and wallet verify each other's origin and window. Only run trusted code on both local ports. A manual payment approval can send test ETH through the configured RPC. The Chromium check uses an isolated public fixture and intercepted RPC responses. It checks rejection, signing, payment fields, receipt delivery and disconnection. It supplies no consensus evidence.

The development provider implements a subset of [EIP-1193](https://eips.ethereum.org/EIPS/eip-1193) and announces via [EIP-6963](https://eips.ethereum.org/EIPS/eip-6963) inside the demo. The wallet accepts [EIP-681](https://eips.ethereum.org/EIPS/eip-681) native requests of the form `ethereum:0x…@11155111?value=1000000000000` in integer wei. Text uses [EIP-191](https://eips.ethereum.org/EIPS/eip-191) personal signatures. Other sites can reuse a signed message. Never sign text granting unintended permissions.

## WalletConnect and saved sessions

The independent WalletKit 1.7.0 path uses Core 2.26.1. Set `NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID` in the web development environment and restart Next. The project ID is public build configuration. Keep pairing URIs private. Use an external HTTPS site with verified origin, WalletConnect v2 and an Ethereum Sepolia namespace. Paste its fresh pairing URI into Web3, review the site, permissions and individual address, then confirm or reject each signing action separately. [Pairing URI](https://specs.walletconnect.com/2.0/specs/clients/core/pairing/pairing-uri) · [Sign](https://specs.walletconnect.com/2.0/specs/clients/sign) · [Verify](https://specs.walletconnect.com/2.0/specs/clients/core/verify/verify-client-api)

Leaving Web3 or locking suspends request handling. After unlock select the same account and network, find saved sessions and review the origin and permissions before resuming. Previously queued requests are declined. A restored session cannot sign without a fresh request, verified origin and confirmation. Disconnect or revoke invalidates local permission before attempting remote deletion. The active window lasts at most ten minutes and is bounded by SDK expiry. Receipt access is limited to hashes submitted in the current active window. Only one session is active in this view. Keep the wallet tab open during checkout.

The local iframe provides its own EIP-1193 subset. EIP-6963 announcements stay in that document. Other websites need WalletConnect support and a compatible namespace. They cannot discover this web wallet through injection. The local bridge is excluded from production. For an isolated static qualification build, export `NEXT_PUBLIC_ENABLE_SEPOLIA_CONNECT=true` to both Next and the CSP generation process. Validate the deployed headers and relay connectivity before release.

The fee quote and recipient code check trust the selected RPC. Code can change before inclusion. The scoped [EIP-712](https://eips.ethereum.org/EIPS/eip-712) method accepts v4 JSON with the Mail and Person schema, Sepolia domain, signer-bound sender and readable text. The worker reconstructs the digest. EIP-712 supplies no replay protection by itself. Arbitrary contracts, token approvals, permits, unrestricted typed data and shared requests are rejected. Shared authorization remains governed by ADRs 0017, 0019, 0022 and 0023. Bitcoin recovery qualification remains open under ADR 0021. Hedera uses its dedicated HBAR flow.

## Evidence and acceptance

Local changes based on 26a8208eeda2f93f6d5897c79651c24cb7da8442. Reproduce the regression checks from the repository root.

```powershell
pnpm --filter @qd/web exec vitest run src/lib/pair.test.ts src/lib/dapp.test.ts
pnpm --filter @qd/wallet-core exec vitest run test/wallet-core.test.ts
pnpm --filter @qd/evm test
pnpm --filter @qd/web --filter @qd/evm --filter @qd/wallet-core typecheck
```

The session and parser tests passed (4). The SDK event emitter is a fixture. Wallet-core passed 39 checks including signature parity with viem and rejection of mutated confirmations. EVM passed 41 with 2 skipped. Chromium recovered the signer from real locally signed bytes, rejected insufficient balance and wrong-chain fixtures, and checked a synthetic receipt. These results establish local behavior only.

Live acceptance needs relay pairing and restart with a real project ID, independent origin verification, request expiry and revocation on both peers, then an approved funded Sepolia transfer with a transaction hash, matching receipt and balance reconciliation. Merchant acceptance additionally needs a merchant-controlled recipient, invoice and amount binding, a confirmation policy, duplicate-payment handling and independent settlement checks. Token checkout, arbitrary calldata, multi-network routing and mainnet authorization require separate review.
