# ADR 0025: Account and shared-wallet recovery

**Date:** 30 November 2026

**Status:** Accepted by the project owner on 30 November 2026 (decisions at the end). Step 0 (OPAQUE interoperability) is a hard gate for the password path.

## Problem

A user who loses a browser, clears its storage or moves to a new device loses
their QD Wallet account and their shared-wallet seats, although their funds are
safe behind the recovery phrase. Verified in the code on `main` (7d1b76c):

1. **The account is the browser.** The server identity is a random,
   non-extractable WebCrypto P-256 device key kept in IndexedDB `qd-device`
   (`packages/rpc/src/device-key.ts`, `apps/web/src/lib/api.ts`). Login signs a
   challenge with it. On 401/404 `ApiClient.authenticate()` silently calls
   `/v1/auth/register` (`packages/rpc/src/api-client.ts`), and `auth.Service.Register`
   always creates a new `users` row. A new device is a new user; the old user is
   orphaned with its devices, sessions, security log and seats.
2. **"Restore with recovery phrase" deliberately forgets the device**
   (`forgetDevice`, unlock page and settings). That exists so that a *different*
   wallet created later on the same browser cannot attach to the previous user
   (audit finding 4). Any fix must keep that property.
3. **Seats are per user, but bound to one device.** `shared_wallet_members` has a
   unique live row per `(wallet_id, user_id)` and also stores `device_id` and
   `device_public_key`. Everything a member signs is verified against that key:
   votes (`sharedwallet/service.go`, with `me.DeviceID != p.DeviceID` →
   `ErrWrongDevice`), key-generation registration and acknowledgement
   (`keygen.go`), Raccoon signing rounds, Bitcoin and Hedera relay messages
   (`bitcoinshared/relay.go`, `hederashared/relay.go`), and native-migration
   inventory, which re-verifies stored relay messages against the member's
   **current** key (`nativecustody/migration_inventory.go`).
4. **A participant's Raccoon share lives only in the browser** share store
   (`qd-shares/store.ts`) and in optional downloaded backup files
   (`qd-shares/backup.ts`). Native Bitcoin and Hedera enrolment keys are derived
   from the seed (`derivationIndex`), but the pinned native **policies**
   (members, descriptor, change cursor, saved signatures) are local only, with a
   password-protected `PolicyBackup` export.
5. `docs/architecture/shared-wallet-key-generation.md:100` documents the gap:
   re-linking a participant to a new device key does not exist.

Facts that make the fix smaller than it looks:

- `syncWithBackend()` (`apps/web/src/lib/sync.ts`) already reuses the user's
  existing server wallet, accounts and addresses. Once recovery returns the
  **same user**, those reconnect with no further work.
- Native policies hold seed-derived enrolment keys, **not** device keys, so they
  stay valid after recovery.
- Votes are verified once, at submission, and are not re-verified later. Votes
  and approvals already counted stay valid when a member's device key changes.

## Decision

### D1. An account is not a device

A user has 1..n devices. Recovery **adds a device to the existing user**. The
client never registers a user implicitly:

- `authenticate()` becomes refresh → login → throw `NEEDS_ACCOUNT` (no register).
- Registration happens only in the explicit **Create new wallet** flow.
- **Import with recovery phrase** first tries recovery (D2). Only a 404 ("no
  account for this phrase") registers a new user and enrols the phrase.

This keeps audit finding 4 closed, because the account is found from the
phrase, never from the browser.

### D2. Seed-derived account recovery key (path A)

**Derivation** (inside the vault worker, so the seed never leaves it):

```
seed      = BIP-39 seed (64 bytes, empty passphrase, as the wallet uses today)
okm       = HKDF-SHA256(ikm = seed, salt = "QDWallet",
                        info = "QDWallet-AccountRecovery|v1|p256", L = 48)
d         = (OS2IP(okm) mod (n − 1)) + 1        # n = P-256 order (FIPS 186-5 A.4.1 style)
recovery  = P-256 key pair from d
```

P-256 because the server already verifies P-256 P1363 signatures for device
keys. The key is never a chain signing key and never reused for anything else.
Signatures are deterministic (RFC 6979, `@noble/curves`) in IEEE P1363 form.
Fixed test vectors (BIP-39 test mnemonic → `d`, SPKI, a signature) go into
`wallet-core` tests and a Go test that verifies the same signature.

**Enrolment.** `POST /v1/recovery/seed` (authenticated) with the recovery SPKI
and a recovery-key signature over
`QDWallet-RecoveryEnroll|v1|{origin}|{userId}|{deviceId}|{sha256(spki)}|{issuedAt}`.
The server stores `recovery_methods(kind='seed', public_key, verified_at)`, with
`public_key` unique across live rows. If the key already belongs to **another**
user the server answers 409 `RECOVERY_KEY_IN_USE`, which the client turns into
"this phrase already has an account: recover it instead" (this also fixes beta
users who already created a duplicate account by importing).

**Recovery.**
1. `POST /v1/auth/recover/challenge {recoveryPublicKey, devicePublicKey}` → a
   challenge with `purpose='recover'`, bound to both keys and the origin.
   Message: `QDWallet-Recover|v1|{origin}|{challengeId}|{nonce}|{issuedAt}|{sha256(deviceSpki)}|{sha256(recoverySpki)}`.
2. `POST /v1/auth/recover {challengeId, recoverySignature, deviceSignature,
   platform, label, revokeOtherDevices}`. Both signatures must verify. The server
   finds the user by the live recovery key, creates the device, revokes the other
   devices and their sessions in the same transaction when `revokeOtherDevices`
   is set, records `account_recovered` (warning) and an audit entry, and returns a
   session plus the list of the user's other devices.
3. Unknown recovery key → 404 `NO_ACCOUNT_FOR_PHRASE`. Knowing a phrase already
   means full control of its funds, so this is not a meaningful oracle. The route
   sits behind the existing credential rate limit (10/min per IP).

### D3. Password recovery with OPAQUE (path B)

**Libraries (subject to the Step 0 gate):**

| Side | Library | Why |
|---|---|---|
| Browser | `@serenity-kit/opaque` 1.1.0 (MIT) | Wraps the Rust `opaque-ke` crate (RFC 9807), compiled to WebAssembly; maintained |
| Go API | `github.com/bytemare/opaque` v0.18.0 | RFC 9807, configurable suite and KSF; maintained |

Rejected: `@cloudflare/opaque-ts` 0.7.5 (last release February 2022, a
pre-RFC draft); `@dotrino/opaque` 0.1.x (weeks old, unvetted); any home-made
Argon2id-plus-pepper scheme.

**Step 0 result (30 November 2026): passed.**
`internal/recovery/opaque_interop_test.go` (run with `OPAQUE_INTEROP=1`) drives
the real browser library through `apps/web/scripts/opaque-interop.mjs` against
the Go server: registration completes and the client sees the server's real
public key; login with the right password verifies on the server with equal
session keys on both sides; the export key is identical at registration and
login; a wrong password and a mismatched server identity are both rejected.
Facts fixed by the result:

- **Context is empty.** The browser library exposes no context parameter, so
  the Go configuration keeps `Context: nil`. Domain separation comes from the
  identities: client = username, server = the web origin's host.
- **The KSF runs only on the client.** Use `memory-constrained`
  (Argon2id, RFC 9807's memory-constrained setting) as a fixed v1 constant.
  `rfc-recommended` needs about 2 GiB of memory, which browsers and phones cannot
  provide.
- **OPRF keys are derived from the global seed and the user's id**, never the
  username, so changing a username later does not change the OPRF key.
- **Audit status:** `bytemare/opaque` states it has not been independently
  audited. That must be addressed, along with the WebAssembly wrapper, before
  mainnet.
- Still to verify in step 9: the WebAssembly module loads under the per-page CSP
  in a real browser.

**Step 0 gate (as specified):** a cross-implementation test registers with the TypeScript client
against the Go server and logs in, in both directions, with an identical
configuration (ristretto255-SHA512 OPRF, 3DH, SHA-512, Argon2id KSF with fixed
parameters, context `QDWallet-OPAQUE-v1`, server identity = the web origin,
client identity = the normalised username). If that cannot be made to pass with
the libraries as published, **stop and report**; no fork, no own implementation.

**Server secret.** OPAQUE needs a long-term server key pair and OPRF seed:
new secret env var `OPAQUE_SERVER_SETUP`, generated once with a new
`wallet-api opaque-setup` command and kept with `JWT_SIGNING_KEY`. Production
refuses `ENABLE_PASSWORD_RECOVERY=true` without it. Losing it disables password
recovery for every user (the phrase path still works) and requires
re-enrolment; it cannot be rotated without re-registration.

**Records.** `opaque_records(user_id PK, username citext UNIQUE,
registration_record, created_at, updated_at)`. The identifier is a **username
only**: no email, phone or other personal data is collected. Rules: 3–32
characters, `[a-z0-9_.-]`, case-insensitive, not reserved. A password alone
cannot identify an account: OPAQUE runs against one account's record, one guess
would otherwise test every account and defeat per-account lockout, and a
password-derived lookup key would put crackable password hashes in the database.
Unknown usernames get a **fake record** response
(RFC 9807 §10.9) so enumeration is not possible. The KE2→KE3 server state is a
60-second row in `opaque_login_states`, encrypted under a key derived from
`OPAQUE_SERVER_SETUP` (annotated `-- encrypted-envelope`).

**Lockout.** `recovery_attempts(username, failures, locked_until)` in Postgres,
not in memory, because the free instance restarts and the in-memory limiter
would reset: 5 failures → 15 minutes, then doubling up to 24 hours. Every
login is counted when it **starts** and the count is cleared only by a
successful login, because a client learns from the server's first reply (KE2)
whether its password was right: counting only at the final step would let an
attacker test guesses offline by never sending it. Plus the
per-IP credential limiter. `password_recovery_failed` and
`password_recovery_succeeded` security events for real users.

**Bundle.** The OPAQUE export key (client-side only) gives
`KEK = HKDF-SHA256(exportKey, info="QDWallet-RecoveryBundle|v1|kek")`. The
bundle `{v:1, entropy}` (the BIP-39 entropy) is sealed with AES-256-GCM, AAD =
`QDWallet-RecoveryBundle|v1|{userId}|{username}|recovery`, and stored in
`recovery_bundles(user_id PK, version, nonce, ciphertext, updated_at)`.

**Recovery.** OPAQUE login → a one-use, 5-minute *recovery grant* that can only
read the bundle → the client decrypts the entropy, rebuilds the vault with a
password the user sets, derives the recovery key and continues exactly as path A.
**The password path never grants account access by itself**; it only unlocks the
phrase, and the account is still proven with the phrase-derived key.

**Password rules.** The recovery password defaults to the wallet password.
Today the wallet only requires 8 characters with a score ≥ 2
(`checkPasswordStrength`). Enrolment requires **≥ 12 characters and score ≥ 3**;
a weaker wallet password must be changed first. Changing the wallet password
re-registers OPAQUE and re-wraps the bundle in one step.

**CSP.** The OPAQUE client is WebAssembly, so the pages that load it (recover,
enrolment, settings) get `'wasm-unsafe-eval'` in `script-src`, added per page in
`scripts/csp.mjs`. Other pages keep today's policy. This allows WebAssembly
compilation only, not JavaScript `eval`.

**Opt-in.** Password recovery is never enabled silently. See the threat model
for why.

**Onboarding (project-owner design).**

- **Welcome screen:** **Create a new wallet** and **Log in with password**. The
  separate "I have a recovery phrase" button is removed.
- **Create a new wallet:** the password step gains an **optional username**
  field. Filling it in enrols password recovery with the wallet password, and
  then the password must meet the recovery rule (≥ 12 characters, score ≥ 3); the
  strength meter shows that bar while a username is entered. Leaving it empty
  gives phrase-only recovery; the username can be added later in Settings.
- **Log in with password:** username + password (path B). The screen links
  **"Forgot password? Use your recovery phrase"** to the existing phrase flow
  (path A), which also serves importing a phrase from another wallet.

### D4. Shared-wallet seats survive device loss

**Seat re-link.** Members stay bound to the user. Re-link moves every live
membership of the user to the calling device:
`POST /v1/shared-wallets/relink`, from a session whose device belongs to the
user, carrying a **recovery-key signature** over
`QDWallet-SeatRelink|v1|{origin}|{userId}|{newDeviceId}|{sha256(deviceSpki)}|{issuedAt}`.
A stolen device session alone therefore cannot move seats. In one transaction:

- update `device_id` and `device_public_key` on each live membership;
- append the old key to the new `shared_wallet_member_device_keys(member_id,
  device_id, public_key, bound_at, unbound_at)` history (backfilled by the
  migration with each member's current key);
- abort the member's in-flight work, which is short-lived and would otherwise
  fail on the new key: open key generations (`failed`, "participant re-linked"),
  open Raccoon signing sessions, and open native-migration sessions;
- record `shared_seat_relinked` (security event + audit log) and a wallet
  activity entry that every member sees: "Alice recovered her account on a new
  device".

Pending proposals stay open; the member votes with the new device. Votes already
recorded stay valid. Native-migration inventory verification changes to accept
the key that was bound when each relay message was created (key history).

**Share escrow.** After "Receive my share", and for existing shares at the next
unlock, the vault encrypts the participant's share with
`escrowKey = HKDF-SHA256(seed, salt="QDWallet", info="QDWallet-ShareEscrow|v1")`
and uploads it. Format `qd-wallet-share-escrow` v1
(`packages/wallet-core/src/qd-shares/escrow.ts`): the backup files'
AES-256-GCM construction and AAD binding of the share context, without their
Argon2id header (the key comes from the phrase, not a password). Restore runs
the same context and fingerprint checks (`assertShareMatches`). It is a
separate format rather than a third backup-file key kind, because the
backup-file header requires password-KDF parameters that an escrow does not
have. Stored in `share_escrows(user_id, wallet_id, keygen_id,
party_index, envelope, created_at, PK(user_id, keygen_id))`; only the owner can
read or replace their own rows.

**Policy escrow.** The pinned Bitcoin and Hedera policies and their local state
go to `policy_escrows` under
`HKDF(seed, info="QDWallet-PolicyEscrow|v1")`, reusing the existing
`PolicyBackup` validation on import (which already refuses to reset the change
cursor or revive consent; ADR 0024).

**Recovery order on a new device:** path A or B → new device and session →
`syncWithBackend` → fetch escrows → decrypt and verify shares and policies →
seat re-link → shared wallets usable. Downloaded backup files keep working.

**Deviation from the brief:** shares are **not** copied into the
password-wrapped bundle. The password path yields the entropy, the entropy yields
the escrow key, and so the same shares are reachable through one copy. That
avoids re-encrypting the bundle (and asking for the password) every time a share
is received.

### D5. Old devices and sessions

The recovery screen lists the user's other devices and defaults to **Sign out
all other devices** (revokes devices and refresh tokens). Settings gets
**Recovery methods**: phrase-recovery status, password-recovery status and
username, enrol, change password, last recovered (time and device), and the
device list.

### D6. Existing accounts

After unlock, the client enrols the phrase automatically when the account has no
`seed` method; a 409 offers "Switch to your original account" (path A). It
backfills share and policy escrows. Accounts without a username see a
dismissible "Set a username to log in with your password on other devices"
prompt, which returns after 7 days.

## Threat model

| Threat | Today | With this design |
|---|---|---|
| **Database stolen** | public metadata | Also: recovery public keys (useless), OPAQUE records (no offline guessing without the OPRF key in `OPAQUE_SERVER_SETUP`), bundle and escrow ciphertexts (need the password plus the OPRF key, or the phrase) |
| **Database and server secrets stolen** (full server compromise) | public metadata | Offline Argon2id guessing against password-recovery bundles becomes possible. **Weak passwords would expose phrases.** Mitigated by the 12-character/score-3 rule, the Argon2id cost and opt-in |
| **Password phished** (plus username) | local vault only, needs the device | **Equivalent to the phrase for users who enabled password recovery:** the attacker can recover the phrase and move funds. Mitigations: opt-in with a plain warning, security event, other devices notified. No second factor: the project owner chose username + password only |
| **Phrase stolen** | funds lost | Funds lost, and the attacker can also take the account and re-link seats. Other members see the re-link event |
| **Device session stolen** | act as user on that device | Unchanged, and it **cannot** re-link seats or read escrows usefully (re-link needs the phrase key; escrows need the phrase) |
| **Malicious server** | could refuse service; serves the JavaScript | Cannot read bundles, escrows or passwords; cannot forge recovery or re-link (needs the phrase key). A substituted escrow fails AEAD and fingerprint checks. Serving malicious JavaScript remains the inherent web-wallet risk |
| **Phishing site** | — | Recovery and re-link signatures bind the origin, so they cannot be replayed to the real site. A password typed into a phishing site is lost, as with any password |
| **Account enumeration** | — | OPAQUE fake records; the phrase path only answers for someone who holds the phrase |

## Custody and legal note

The server will store, **only for users who opt in to password recovery**, an
encrypted copy of their recovery phrase, plus phrase-encrypted copies of every
user's own shares and native policies. The operator cannot decrypt any of them.
The wallet remains non-custodial in the technical sense, but before mainnet this
must be reviewed with legal advice (India VDA/FIU context; see the deployment
plan), together with the trade-off that password recovery makes the password
phrase-equivalent.

## Rejected alternatives

- **Device key derived from the phrase.** Every device would share one
  extractable key: no per-device revocation, and it breaks the non-extractable
  property.
- **Password-derived key without OPAQUE.** A stolen database alone would allow
  offline guessing.
- **Server-held decryption key or HSM escrow.** Custodial.
- **Social or guardian recovery.** Useful later, as an extra method.
- **Raccoon resharing to replace a lost share.** Needs the threshold online and a
  new protocol; escrow is simpler. Still the right tool for removing a member.
- **Email magic links or email/phone identifiers.** Excluded by the project owner: no personal data is collected.

## Implementation plan

Branch `feat/account-recovery` from `main`. Each step is one or more reviewable
commits with tests. Before every push: `pnpm build`, `pnpm test`,
`pnpm typecheck`, `go test ./...`, and the e2e suite.

0. **Gate: OPAQUE interop.** Add both libraries; a Go test plus a Vitest test
   exchanging recorded messages (register and login both ways), and a check that
   the WebAssembly module loads under the per-page CSP. Stop and report if it
   fails.
1. **Schema (migration 00018) and stores.** `recovery_methods` kinds
   `seed`/`password`, `public_key` (unique live), `last_used_at`; `challenges.purpose`
   and `recovery_public_key`; `shared_wallet_member_device_keys` (with backfill);
   `share_escrows`; `policy_escrows`; `opaque_records`; `opaque_login_states`;
   `recovery_bundles`; `recovery_attempts`. Memory and Postgres stores in parity,
   with store tests.
2. **Server path A.** Enrolment, recover challenge, recover (with device revoke),
   events and audit; handler and flow tests; OpenAPI.
3. **wallet-core.** Recovery-key derivation with test vectors (also checked in
   Go); escrow-key derivation; the `'recovery-phrase'` backup kind; vault-worker
   operations `recoveryKey`, `signRecovery`, `escrowShares`, `restoreEscrows`.
4. **rpc client.** New endpoints; `authenticate()` without implicit register;
   `recoverWithPhrase()`.
5. **Web path A.** Import tries recovery first; Recover account screen (Phrase
   tab); post-recovery device list; unlock-time enrolment with 409 handling;
   `forgetDevice` kept.
6. **Seat re-link.** Endpoint with recovery-key signature; atomic rebinding;
   key history; in-flight aborts; history-aware native-migration verification;
   member activity entry; tests.
7. **Escrow.** Upload after accepting a share; backfill at unlock; restore after
   recovery; policy escrow; tests.
8. **Server path B.** OPAQUE registration and login endpoints, fake records,
   lockout, grant, bundle storage, `OPAQUE_SERVER_SETUP` and
   `ENABLE_PASSWORD_RECOVERY` with production validation, the `opaque-setup`
   command; tests.
9. **Web path B.** Enrolment prompt with strength rule; change password with
   re-wrap; Recover account (Password tab); per-page CSP.
10. **Settings → Recovery methods** and member notifications.
11. **E2E** (the five scenarios in the brief) and **docs**: OpenAPI, this ADR's
    status, `docs/changes/<date>-account-recovery.md`,
    `docs/architecture/shared-wallet-key-generation.md` (remove the line-100
    limitation), `docs/operations/render-deploy.md`. Then a pull request into
    `main`.

**Operator steps before merging:** generate `OPAQUE_SERVER_SETUP` with
`wallet-api opaque-setup`, set it and `ENABLE_PASSWORD_RECOVERY=true` in Render,
and deploy once with `MIGRATE_ON_START=true`, then set it back to `false`.

## Decisions (project owner, 30 November 2026)

1. **Password recovery is opt-in**: enabled by choosing a username.
2. **Recovery password = wallet password**, with a 12-character, score-3 minimum
   when a username is set.
3. **Shares are reachable through one copy** (phrase-encrypted escrow), not also
   inside the password bundle.
4. **Username only** as the recovery identifier. No email or other personal
   data. Set optionally while creating the wallet, or later in Settings.
5. **Onboarding:** "Create a new wallet" and "Log in with password", with
   "Forgot password? Use your recovery phrase" on the login screen.
