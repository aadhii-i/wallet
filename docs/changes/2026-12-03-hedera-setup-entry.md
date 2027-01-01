# Visible Hedera account setup

Date: 3 December 2026.

## User-facing change

When the selected individual wallet account has no Hedera account linked on the selected ledger, Home now shows **Set up your Hedera account** with a **Create or link account** button. This opens the existing receiving/setup panel.

The panel presents **Create a new Hedera account** before the existing-account link form. Creation is no longer labelled only as an advanced option. Payer credentials remain hidden until the user opens that option. The account ID link option and public-key guidance remain available.

The prompt uses the selected HD account and ledger's existing address lookup. Linking a Mainnet account therefore does not mark Testnet as set up. Once a link exists for the selected account and ledger, the Home prompt disappears. Existing ownership/readiness checks still control receiving details.

## Security and contribution boundary

This is a discoverability change to our individual Hedera UI. It does not alter Adhil's shared-wallet design, cryptography, account derivation, ownership verification or transaction submission. Opening setup creates nothing on-chain. The existing funded-payer requirement, network-specific fee review, explicit approval checkbox and confirmation remain in force. No payer key is shown on Home.

## Validation

The production export/type check passed. All four targeted browser cases passed: the usability journey on desktop and phone, and the individual-network/ownership journey on desktop and phone. They verify opening setup from Home, keeping payer credentials collapsed until requested, hiding the Home prompt after linking, and showing setup for the other unlinked ledger. The same network journey verifies existing EVM receiving and rejects mismatched Hedera ownership. Fixtures intercept network responses; no public Hedera account creation or HBAR spending is part of this change.

## 11 December 2026 — Payer-free onboarding and deployment inspection

The faculty Render deployment publicly served the individual payer key form at `/home` and `/assets`. Both referenced `/_next/static/chunks/1uknzhx1lagx4.js` with SHA-256 `c66823d78d82c429ac6a831ed26edf84fcccdd9214c3863365e77c6a19c4fcf9`. That chunk contains the payer input and creation payload. The worker-related chunk `0tb78r1w_4q2b.js` contains the payload field and account-create operation. The public responses exposed no Git SHA. The active Render deploy metadata and its private settings and logs were unavailable for inspection. [Faculty deployment](https://qd-wallet-beta.onrender.com/home)

The inspected release implementation took the key as a password input and held it in React state, included it in the local Worker request, and signed the account-create body in that Worker. The SDK submission carried signed transaction bytes. The backend registration request used the new account ID, network and derived public key. The examined path had no payer key write to persisted Zustand metadata, IndexedDB, or the backend register handler. Clearing references after signing does not guarantee erasure of JavaScript strings or protect against browser code with access to the form. The inspected deployment Dockerfile provided API origin and feature flags as public build inputs. Targeted literal and public-variable scans of the examined bundles, deployment sources and reachable Git history found payer identifiers and fixtures but did not establish a live hardcoded credential. Private hosting logs, settings, past deployment artifacts and tester-device state remain unverified.

The corrected flow displays the ECDSA alias derived from the existing HD account key. No transaction is initiated by opening Receive. An external sender funds the address on the selected ledger. The browser polls that ledger's Mirror Node, distinguishes a 404, a funded hollow account, and a completed account, and validates the ID, alias and completed key. The first outgoing transfer uses the new account's numeric ID as payer and the derived key's complete compressed ECDSA prefix to complete the account. Explicit legacy links retain precedence per HD index and ledger. Recovery derives the same alias without creating or overwriting a saved link. Balance remains unavailable until a matching account and usable balance are reported. Existing research payer configuration is outside this onboarding path. [HIP-32](https://github.com/hiero-ledger/hiero-improvement-proposals/blob/main/HIP/hip-32.md) · [HIP-542](https://github.com/hiero-ledger/hiero-improvement-proposals/blob/main/HIP/hip-542.md) · [HIP-583](https://github.com/hiero-ledger/hiero-improvement-proposals/blob/main/HIP/hip-583.md)

The Render-style production static export and CSP generation passed. Offline tests inspect the full key prefix and validate receipt parsing, recovery, alias mismatch, key mismatch and separate Mirror Node lookups. The opt-in disposable testnet case is `apps/web/src/lib/hedera-alias-live.integration.test.ts`. It requires `HEDERA_ALIAS_LIVE=1` plus the protected research test environment's `HEDERA_PAYER_ID` and `HEDERA_PAYER_KEY`. Record the funding and outgoing transaction IDs only after authorized submission and successful receipts. No public testnet receipt is available from this change yet.

Desktop and mobile Chromium passed the existing-wallet ledger isolation and ownership journey and the recovered-wallet receive journey. The latter displayed the alias QR before funding, had no payer input, then detected the fixture's hollow account on a subsequent poll. Playwright used a loopback build and intercepted Hedera responses. The Go account and Hedera service tests also passed. Legacy recovery uses the backend's existing registered addresses as candidates, verifies each unique candidate against the restored key and its own ledger, and retains any existing local link.

The approved browser qualification has a `preview` mode for the loopback application and genuine read-only Testnet Mirror Node, and a `submit` mode that additionally covers funding, the first send, ledger balances, history and recovery. Run it with `playwright.hedera-individual.config.ts` against a build with the loopback API origin. In submit mode the external disposable payer funds 1 test HBAR with a 2 test HBAR fee cap. The browser sends 0.1 test HBAR with a 0.01 test HBAR fee cap. Combined fees are bounded by 2.01 test HBAR and the initial funding debit by 3 test HBAR. Browser tracing, screenshots and video are disabled. No payer credential source was available, so the approved submit stage has no receipts yet.

The Render Dashboard redirected to sign-in. The currently deployed commit could not be read. A local scoped patch was checked against clean baseline `26a8208eeda2f93f6d5897c79651c24cb7da8442` using an isolated Git index. Its 22 files cover individual Hedera code and regressions. It must be checked against the actual production SHA before release. No commit, push, deployment or data migration was performed.

The genuine-Mirror browser preview passed on Chromium. The app created a new wallet, showed the locally verified alias QR and awaiting-funding state, and recovered the same unfunded alias in a clean browser context. This run used the real public Mirror Node without intercepting results or submitting a transaction.

An isolated source archive of the baseline with only the 22-file patch applied passed a frozen offline dependency install, production TypeScript check, static export and CSP generation. The generated JavaScript contained no payer-input markers. This build excluded the in-progress vault, DKG and research edits in the development worktree.
