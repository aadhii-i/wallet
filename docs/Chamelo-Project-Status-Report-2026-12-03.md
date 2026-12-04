# QD-Wallet — Project Development Progress Report

**Product name:** Chamelo

**Review date:** 3 December 2026

**Current stage:** Integrated research and engineering preview; not yet approved for production custody of real funds.

## 1. Project Overview

We are developing QD-Wallet, presented to users as **Chamelo**, to combine individual and shared cryptocurrency wallets with research into quantum-safe threshold signing. Our aim is to make multiple blockchains accessible through one understandable interface while giving shared-wallet participants a clear approval and signing process.

The project has progressed beyond its initial Ethereum Sepolia implementation. It now includes several EVM networks, Bitcoin, Hedera, native shared-wallet policies, device recovery, and a responsive interface. Monero remains a planned integration.

We distinguish between the security of our research protocol and the rules enforced by each blockchain. Threshold Raccoon provides a post-quantum signing component, but conventional blockchain signatures, device authentication, and other dependencies remain. We therefore do not describe the entire wallet as independently audited or universally quantum-safe.

This report describes the latest reviewed implementation and recorded verification results. A configured feature or passing local test does not establish a successful transaction on a public network.

## 2. Progress Since the Previous Review

Our initial work centred on creating an Ethereum Sepolia account, retrieving balances, preparing transactions, and signing locally. We have since developed a common wallet structure that supports different blockchain account models without presenting them as identical systems.

The main developments are additional EVM testnets and individual mainnets; Bitcoin SegWit and Taproot accounts with deterministic change addresses; Hedera account creation and linking; shared Bitcoin and Hedera spending; and stronger transaction review, recovery, and network checks. Shared wallets remain restricted to test networks.

Shared signing has also advanced beyond an isolated cryptographic demonstration. Separate browser participants can exchange signing messages, contribute threshold shares, and complete locally verified payment workflows. A shared EVM smart account has executed transactions through a Raccoon-verifying contract on a local blockchain.

We have integrated account recovery, encrypted share backups, and optional password recovery with the multi-chain work. The interface now uses Chamelo branding and explicitly separates Individual Wallet and Shared Wallet modes.

Within our team, Adhil led the shared-wallet foundation, group approvals, Raccoon provisioning and networked signing, EVM smart-account work, and subsequent recovery development. Our multi-chain workstream developed and integrated Bitcoin and Hedera functionality, additional network support, native shared-wallet protections, transaction hardening, and Chamelo presentation. The current result combines these contributions; it does not replace the shared-wallet foundation or imply that every component was developed independently by one contributor.

## 3. Blockchain Integrations

### Ethereum and other EVM networks

The configured EVM networks are Ethereum Sepolia and Ethereum mainnet, Base Sepolia and Base mainnet, Arbitrum Sepolia and Arbitrum One, and Polygon Amoy and Polygon PoS. A local development network supports repeatable contract testing. Polygon transactions use POL for network fees.

These networks share account derivation, receive addresses, balance retrieval, native-asset and token transaction preparation, signing, broadcasting, receipt tracking, and explorer-link support. Individual accounts intentionally use the same EVM address across these networks; the selected chain is checked and included in transaction signing.

Network differences still matter. Base estimates additional data-posting costs, Arbitrum uses its corresponding fee strategy, and Polygon has its own fee and minimum-tip handling. Transaction history is implemented, but its completeness depends on the available provider and indexing service.

Recorded evidence includes public testnet connectivity, block and activity reads, and fee simulations. Local contract transactions have also passed. These results do **not** establish a successful public send on every configured network. Base, Arbitrum, Polygon, and Ethereum each still require an explicitly approved, funded transaction verification cycle.

### Bitcoin

Individual Bitcoin wallets support mainnet and Testnet4, with native SegWit receiving and optional Taproot. Unlike EVM account balances, Bitcoin spending selects individual unspent transaction outputs. Our implementation retrieves these outputs, estimates fees, prepares a transaction for review, signs locally, and supports broadcasting and transaction tracking.

Fresh deterministic change addresses preserve the existing receive-address design. Remaining funds can return to a new internal address, and recovery discovery can find and spend change. Spending safeguards verify previous transaction information, expected scripts, amounts, and key ownership. Persistent input reservations reduce conflicting spends, including between browser tabs. Signed transaction bytes are saved before submission so an uncertain response can be retried without creating a different payment.

Shared Bitcoin wallets use native multisignature spending with independently controlled participant keys and a strict-majority policy. Raccoon approval is an additional application-level requirement before honest participants release native signatures. Bitcoin itself checks conventional multisignature signatures; it does not verify Raccoon.

Offline Bitcoin Core testing has demonstrated actual local validation, mining, and spending for the implemented paths. This is stronger evidence than a mocked provider response, but it is not a confirmed public Testnet4 or mainnet transaction.

### Hedera

Hedera requires a numeric network account in addition to a derived cryptographic key. We implemented creation through a funded payer and linking of an existing account after comparing its network-reported key with the wallet-derived public key. Individual mainnet and testnet account links are kept separate.

The wallet supports HBAR balances, transaction preparation, local signing, submission, receipt checking, history, and explorer links. Creation includes funding and fee review. If creation succeeds but registration fails, the resulting account identifier is retained so the user can retry linking without unnecessarily creating another account.

The latest interface shows **“Set up your Hedera account”** when the selected individual wallet has no linked Hedera account on that network. Users can create or link an account directly. Payer credentials are requested only when the creation path needs them.

Shared Hedera wallets use a native threshold key containing independent participant keys. Participants validate the complete policy, review the same transaction body, obtain Raccoon approval, and collect native signatures. Hedera enforces its conventional threshold-key signatures, not the Raccoon approval itself.

Automated and local integration coverage exists, but public account creation and transfer acceptance still need funded verification. Hedera token services, NFTs, staking, and scheduled transactions are outside the implemented HBAR milestone.

### Monero

Monero currently has design and architectural investigation rather than a usable wallet integration. We have not established an implemented Monero account, synchronisation, balance, receive, or send workflow. Its privacy model, scanning requirements, recovery approach, and shared signing need a separate implementation milestone.

## 4. Wallet Architecture and Security Improvements

The application combines a responsive web frontend, reusable blockchain and wallet libraries, and a backend for coordination, account records, recovery material, and blockchain communication. A common interface delegates transactions to chain-specific implementations.

Individual and shared modes are explicit. A shared group can control an EVM smart account, a Bitcoin script address, and a Hedera account. These are separate spending accounts under one group; their addresses, balances, and signing rules are not interchangeable.

Individual keys derive deterministically from the recovery phrase. Local vault encryption uses a password-hardening function and authenticated encryption. Signing work is isolated in a dedicated worker, and transaction approval is tied to the reviewed transaction information. Automatic locking and reload behaviour reduce the time that unlocked secrets remain available. Browser memory handling cannot guarantee erasure of every temporary copy.

We strengthened network identity checks, account ownership checks, fee limits, pending-payment reservations, and recovery of uncertain submissions. Removal safeguards protect wallets with shared signing material or pending Bitcoin evidence. Default provider credentials remain behind the backend; advanced custom providers require explicit configuration.

Recovery can reconnect a new device to the same backend account and shared participant identity. Encrypted backups can restore retained Raccoon shares and native policy information. Independently generated Raccoon shares are restored from those backups; they are not recreated from the phrase alone. Interrupted signing rounds are invalidated rather than resumed with reused secret randomness.

Optional password recovery uses a password-authenticated protocol and remains disabled unless enabled by the operator. It can recover powerful wallet material and therefore requires careful deployment and independent review. The server can store an encrypted phrase bundle, so it would be inaccurate to claim that no representation of the phrase ever leaves the browser. A complete compromise of the recovery service and its secrets would also create password-guessing risks.

Chamelo now provides responsive onboarding, account and network selection, asset views, send review, receive, activity, security settings, and shared approvals. Landing-page motion includes reduced-motion, mobile, and rendering fallbacks. A native Android application and packaged browser extension are not yet delivered.

## 5. Research Implementation Progress

The Threshold Raccoon implementation includes trusted-dealer key generation, secret sharing, deterministic child derivation, three-round signing, signature combination and verification, serialisation, interoperability checks, and benchmarking infrastructure.

Networked signing between independent browser participants is implemented. The shared EVM path additionally demonstrates contract verification on a local blockchain. This is meaningful research progress beyond a single-process demonstration.

Important boundaries remain. A trusted dealer temporarily possesses the complete Raccoon secret during setup; distributed key generation has not been implemented. Networked threshold signing does not establish a fully distributed, independently audited MPC system. Fresh signing randomness and permanent session-burn records are required even though key derivation is deterministic.

Individual EVM payments still use conventional signatures. Shared Bitcoin and Hedera use Raccoon approvals alongside native signatures. A colluding native quorum could bypass the application approval gate using other software. These chains therefore do not become natively quantum-safe through our integration.

The stateless research objective concerns deterministic key management, not an absence of operational state. Policies, encrypted backups, transaction evidence, input reservations, and signing-session history must still be retained. Systematic performance measurements and independent cryptographic review remain outstanding.

## 6. Testing and Demonstrated Results

The latest recorded workspace verification passed **640 TypeScript unit-test cases**, with **26 skipped**, and completed all **12 workspace type-check tasks**. The frontend production-mode build passed and generated 20 routes. Skipped cases must not be counted as successful verification.

Recorded browser integration suites cover **60 distinct scenarios**, including onboarding, individual/shared navigation, recovery, payment review, native-chain interfaces, and landing-page behaviour. Four targeted desktop and phone cases also verified the latest Hedera setup presentation; these repeat existing scenarios and are not an additional four distinct end-to-end workflows.

Go backend checks, race-enabled tests, static checks, and disposable PostgreSQL migration tests passed in the recorded integration review. Local blockchain tests exercised EVM contract execution and Bitcoin consensus-backed spending. Browser storage testing also demonstrated that two tabs could not reserve the same Bitcoin input simultaneously.

A recovered-device acceptance test restored the shared participant and Raccoon share after closing the original device, then completed local shared EVM payments. A native Bitcoin policy created after recovery was also exercised. This does not yet prove recovery and spending from every previously active Bitcoin or Hedera policy.

The dependency review verified three targeted vulnerability fixes, a frozen dependency installation, and a passing OSV scan. One existing exception remains for an unfixed transitive elliptic dependency, expiring on **21 February 2027**. Its documented signing-path assumptions were rechecked, but the passing scan includes that exception and is not evidence of zero remaining risk.

These results combine unit tests, controlled browser tests, local networks, and recorded read-only public-network interactions. No public blockchain transaction was initiated during the latest integration and security reviews. Successful funded public transfers must be demonstrated separately.

## 7. Current Limitations and Future Work

Our next acceptance milestone is funded **public-testnet verification**: individual EVM sends on each network, Bitcoin receive/change/recovery/spending, and Hedera creation/linking/transfers. Shared quorum transactions need corresponding public-network verification. Individual mainnet configuration is implemented, but this does not make real-fund use ready for release.

Recovery work must prove restoration of already active native shared accounts, followed by successful signing from replacement devices. Coordinated membership migration also needs a complete two-group acceptance trial. Its implementation retains the old authority while Bitcoin funds move and the Hedera key changes, and activates the replacement only after required results are verified. Partial completion and late Bitcoin deposits need careful recovery testing.

Bitcoin follow-up includes broader recovery discovery, portable recovery of unbroadcast transactions, conflict and reorganisation handling, fee replacement and acceleration, user coin controls, and storage/performance evaluation. Current chain-state checks still trust upstream services; they are not independent full-node or proof-based verification.

Security priorities are independent review of the cryptography, native signing, password recovery, browser storage, and backend authorisation; distributed Raccoon key generation; and clearer evaluation under adversarial conditions. Hedera payer authorisation should also move toward safer external signing options. The current masked-key workflow does not eliminate all browser-memory exposure.

PostgreSQL migration tests do not establish that the hosted service is correctly connected, backed up, monitored, and recoverable. Production database operations, service secrets, key-management infrastructure, provider resilience, and incident response need deployment acceptance. We must also measure real-device latency, signing bandwidth, participant scaling, accessibility, battery use, and rendering performance before expanding to Monero and Android.

## 8. Conclusion

We have progressed from an Ethereum-focused implementation to an integrated multi-chain wallet with native shared accounts, networked Raccoon signing, deterministic Bitcoin change, Hedera account setup, device recovery, and a clearer Chamelo interface. Automated and local blockchain evidence supports substantial implementation progress. Our next major milestone is independently reviewed, recoverable shared signing demonstrated across funded public testnets, followed by measured performance and operational release validation.
