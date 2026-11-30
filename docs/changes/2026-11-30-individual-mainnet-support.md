# Individual-wallet mainnet support — 30 November 2026

## Scope and contribution

We extended the individual wallet to include the mainnet counterparts of the
supported public testnets. The project owner approved individual wallets first;
shared EVM, Bitcoin and Hedera accounts retain their existing testnet restrictions.
Adhil's shared-wallet membership, Raccoon provisioning and relayer policies were
not changed.

Ethereum, Base, Arbitrum One, Polygon PoS and Bitcoin already had network
descriptors and shared adapter infrastructure. This milestone makes their public
upstreams available through an explicit operator opt-in and adds the missing
individual Hedera mainnet workflow. It does not attribute the earlier adapters
or shared-wallet foundation to this milestone.

| Test network | Individual mainnet | Implemented path |
| --- | --- | --- |
| Ethereum Sepolia | Ethereum | Existing EVM derivation, balances, fee review, native signing and submission |
| Base Sepolia | Base | EVM flow with the existing OP Stack L1 data-fee quotation |
| Arbitrum Sepolia | Arbitrum One | EVM flow with the existing Arbitrum fee strategy |
| Polygon Amoy | Polygon PoS | EVM flow using POL and the existing Polygon fee strategy |
| Bitcoin Testnet4 | Bitcoin | Existing SegWit/Taproot flow, fresh change and network-readiness checks |
| Hedera Testnet | Hedera | New ledger-scoped links, balances, history, account creation and native HBAR send routing |

Monero is still an incomplete integration. Adding a menu entry would not complete
its key management, synchronization or sending workflow, so no Monero mainnet
availability is claimed. Local development chains have no additional mainnet
counterpart.

## Configuration and operation

`ENABLE_PUBLIC_MAINNET_UPSTREAMS=true` supplies public defaults for the six
individual mainnets. The flag defaults to false in the backend; the example
environment and the saved local development launcher explicitly opt in. Operators
can override individual provider settings. The flag supplies defaults; setting it
false does not disable separately configured mainnet providers. Existing private
environment files,
authentication keys and the local store snapshot were preserved.

The defaults are Ethereum PublicNode, Base's public mainnet RPC, Arbitrum's public
RPC, Polygon's public dRPC endpoint, Blockstream's Bitcoin Esplora service and
Hedera's public mainnet mirror. Public services have rate limits and no guaranteed
availability. Dedicated providers, monitoring and deployment-specific security
configuration remain operational work. The example and local launcher use live
price retrieval; unavailable quotes must not be represented as verified prices.

EVM history needs a separately configured indexer/history provider. An enabled
RPC does not by itself deliver complete transaction history. Bitcoin uses its
Esplora history and Hedera uses the selected mirror. Explorer links follow the
selected network.

PostgreSQL deployments must apply migration 18 before serving the new address
records. It assigns existing Hedera records to Testnet and separates registrations
by ledger, allowing the same numeric account ID on both networks. Its rollback
refuses incompatible cross-ledger duplicates rather than deleting registrations.
The local development launcher still uses a memory store and a local snapshot;
this work did not connect or migrate a hosted Render database.

## Hedera behavior and signing safeguards

The receiving account ID, balance, ownership lookup, history, explorer and SDK
submission client now follow the explicitly selected ledger. Legacy account links
remain Testnet links; mainnet links are stored separately. No missing mainnet
service silently falls back to Testnet. Receiving a linked mainnet account is
blocked until the configured provider reports the expected account and derived
ECDSA key, a non-deleted account and a supported receiving policy.

Mainnet account creation starts with **zero initial HBAR funding**, with a maximum
creation fee of **1 HBAR** shown in the UI. It requires a funded payer. Mainnet
accounts need a subsequent reviewed funding transfer to pay their own fees.
Testnet retains its existing initial funding behavior. Native transfers have a
maximum transaction fee of **0.01 HBAR**; this is a cap/reserve, not a live exchange
rate based fee guarantee. A higher required fee must fail rather than silently
increase the cap.

Before signing, the worker reconstructs the complete permitted transaction and
compares it with the bytes to be signed. It checks payer, recipient, amount,
account-creation key, initial funding, node, fee cap and network memo, rejecting
hidden token transfers or altered fields. Confirmation hashes include the ledger.
The browser permits only explicitly listed SDK transport origins under its
content security policy. Account creation still accepts a payer key through a
masked input; that key originates in the UI, is passed to the worker and is cleared
after the operation. JavaScript cannot guarantee immediate erasure of every
temporary string or SDK copy.

These checks bind our application's review and routing. A network memo is not
a native Hedera ledger identifier or independent consensus proof. Mirror/RPC
providers remain trusted sources. Account registration checks the reported public
key; it is not an independent cryptographic proof of possession. Existing
deterministic keys remain the
same; this milestone introduces no new derivation scheme. Individual native
transactions use conventional blockchain signatures, not post-quantum signing.

## Verification and limits

The full workspace run passed **587 tests**, with **26 skipped**. All twelve
type-check tasks and the seventeen-route production build passed. Backend tests,
race checks on the affected account, chain and store packages, and static analysis
passed. The OpenAPI document parsed successfully.

Automated checks cover ledger isolation, exact large tinybar amounts, ownership
failures, configured-service routing, transaction-body mutation rejection and
network-bound confirmation. Offline EVM signing fixtures check each of the four
mainnet chain IDs and recover the expected sender. A disposable local PostgreSQL
database successfully applied all migrations through version 18 and retained
separate registrations for identical Hedera account numbers on both ledgers.

Browser checks use an isolated API, a published test mnemonic and intercepted
chain responses. They verify mainnet selection and receive addresses, Hedera link
isolation and hiding a receiving QR when ownership becomes invalid. They run at
laptop and phone screen sizes. The tests also reach the mainnet HBAR send review
and stop before confirmation.
These are simulated workflows, not public transfers.

Read-only public probes on 30 November 2026 reached all four EVM defaults and
obtained the expected chain IDs, positive current block heights and gas prices.
The Hedera mainnet mirror returned its node list. Bitcoin mainnet and Testnet4
probes matched their expected genesis hashes and obtained live fee data. These
observations describe availability at that time, not continuing uptime, complete
transaction readiness or successful transfers.

No public transaction was initiated, signed or broadcast for this milestone.
Funded frontend verification, failure/recovery exercises and independent security
review remain required. See the [current release checklist](../operations/wallet-release-checklist.md).
