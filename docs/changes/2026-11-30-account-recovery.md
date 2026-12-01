# Account and shared-wallet recovery

Date: 30 November 2026. Design: [ADR 0025](../adr/0025-account-and-shared-wallet-recovery.md).

## What changed

Losing a browser or device no longer loses the account. On any new device a
user recovers **the same account** (same user id, devices, security log,
addresses and history) and **every shared-wallet seat**, with either:

- **the recovery phrase**: "Log in with password" → "Forgot password? Use your
  recovery phrase"; or
- **username + password**, if they chose a username when creating the wallet
  or later in Settings → Recovery.

Before, a new device key always created a new user, and the old account and
its shared-wallet seats were orphaned.

## How it works

- **Account key from the phrase.** The vault derives a P-256 key from the seed
  (HKDF, its own domain string) and enrols its public key. A new device proves
  the phrase with it and is added to the existing account. The client never
  registers silently any more: an unknown device first tries to recover the
  phrase's account, and creates a new account only when no account uses the
  phrase.
- **Seats move with the user.** After recovery the new device moves every seat
  to itself with a signature by the phrase key (a device session alone cannot).
  Earlier device keys stay in history; recorded votes stay valid; open key
  generations and signing sessions involving the member are ended. Other
  participants see "recovered on a new device".
- **Shares and native policies come back.** Each participant's own Raccoon
  share and every pinned Bitcoin or Hedera policy are escrowed, encrypted under
  phrase-derived keys the server never has, and restored with the same checks
  as backup files.
- **Password login (opt-in) uses OPAQUE.** The server never sees the password.
  Logging in only unlocks the phrase escrowed for the account, encrypted under
  a key from the password; the account is then still proven with the phrase
  key. Usernames only, no email or personal data. Unknown usernames look the
  same as wrong passwords; every attempt counts and five failures lock the
  username for 15 minutes, doubling up to 24 hours.
- **After recovering**, "Your account is back" lists what was restored and the
  other signed-in devices, signed out by default.

## Security trade-offs

- For a user who turns on password login, **the password is as powerful as the
  recovery phrase**: whoever has the username and password can recover the
  phrase and move funds. It is opt-in, needs at least 12 characters (score 3),
  and changing the wallet password updates it.
- A full server compromise (database **and** `OPAQUE_SERVER_SETUP`) would allow
  offline guessing of password-login users' passwords.
- `bytemare/opaque` (Go) has not been independently audited; that, the
  WebAssembly wrapper of `opaque-ke`, and legal review of storing encrypted
  phrases are open items before mainnet.

## Operators

- Migration `00018_account_recovery`: deploy once with `MIGRATE_ON_START=true`.
- Optional password login: `ENABLE_PASSWORD_RECOVERY=true` plus the
  `OPAQUE_SERVER_SETUP` secret from `wallet-api opaque-setup`. See
  [render-deploy.md](../operations/render-deploy.md#account-recovery-adr-0025).

## Tests

- Go: store contract on memory and Postgres; phrase recovery flows; seat
  re-link (memory and Postgres); escrow endpoints; OPAQUE registration, login,
  grants, lockout (including logins abandoned after the server's first reply);
  recovery-key vectors re-derived independently in Go; OPAQUE interoperability
  with the browser library (`OPAQUE_INTEROP=1`).
- TypeScript: recovery key vectors, share and policy escrow, password bundle,
  API client recovery methods, refactored native backup import/export.
- Playwright (`playwright.shared.config.ts`): password login and phrase restore
  on a new device join the same account, sign out the old device, and wrong
  passwords lock the username.
