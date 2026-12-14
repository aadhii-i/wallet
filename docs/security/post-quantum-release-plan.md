# Chamelo complete delivery and post-quantum release plan

Date: 7 December 2026

Status: implementation in progress; not a declaration of production post-quantum safety.

## Scope and ownership

We are extending the QD-Wallet research construction into a usable wallet. We
must evaluate the complete custody path, including setup, signing, authentication,
recovery, native blockchain enforcement and software delivery. A working lattice
signature does not establish the security of every one of these paths.

The project owner has now authorized a separate, replaceable DKG implementation
for local development, to compare with Adhil's implementation before selecting
the final provider. Replacing trusted-dealer setup is a required delivery
milestone, not an optional demonstration. The active wallet must not silently
switch protocol or reinterpret existing shares while this work is underway.

Local implementation and compatibility work can proceed under this plan.
Cryptographic decisions must have a precise specification and supporting security
argument rather than being chosen to make tests pass. We will present migration
and activation consequences for review before changing how existing wallets
control funds. No design is certified merely because it is implemented locally.

Existing funds, receive addresses and encrypted backups must remain recoverable.
No security milestone authorizes a public transaction, deployment or push.

## Current custody boundaries

| Path | Current mechanism | Release assessment |
| --- | --- | --- |
| Individual EVM accounts | Conventional ECDSA | Not post-quantum custody. An application approval cannot change the chain's signature rule. |
| Individual Bitcoin | Conventional ECDSA/Schnorr as applicable | Not post-quantum custody. |
| Individual Hedera | Conventional native signatures | Not post-quantum custody. |
| Shared EVM smart account | On-chain Raccoon verifier, with no conventional owner key in the account | Candidate for post-quantum application-level custody, subject to protocol, contract, provisioning and recovery review. This is not a security certification. |
| Shared Bitcoin | Native multisignature plus an off-chain Raccoon approval gate | Bitcoin enforces the native quorum, not Raccoon. The native quorum can use other signing software. Do not label this quantum-safe on-chain custody. |
| Shared Hedera | Native threshold keys plus an off-chain Raccoon approval gate | Hedera enforces the native key policy, not Raccoon. The same enforcement limitation applies. |
| Share delivery | HPKE X-Wing, HKDF-SHA256, AES-256-GCM | Hybrid share encryption is present; recipient identity, enrollment and substitution protection must be evaluated separately. |
| Device authentication and account recovery | P-256 signatures | These control-plane identities remain classical. Their compromise and migration need an explicit threat model; it does not by itself prove an attacker can forge a Raccoon transaction. |
| Local encrypted storage | Argon2id and AES-256-GCM | Existing protection is present, but password-change atomicity and lock/session cleanup have outstanding audit findings. |

These statements are based on the current implementation, not merely the roadmap.
Native chain consensus, transport providers, bridges, token administrators and
asset issuers introduce additional assumptions outside a wallet signature scheme.
Monero is not included in a post-quantum signing claim.

## Ordered milestones

We complete one focused milestone at a time and record its evidence. Passing
correctness tests is not a substitute for a cryptographic security argument.

| ID | Milestone | Completion evidence | Current status |
| --- | --- | --- | --- |
| PQ-01 | Align signature acceptance arithmetic | Exact integer norm checks; public boundary vectors shared with Go; deployed local verifier threshold check; existing signatures and transaction execution still work | Focused milestone passed on 7 December; 295 TypeScript tests passed, 13 optional tests skipped, Go verifier tests passed and all 12 workspace typecheck tasks succeeded. See the change record for scope and limitations. |
| PQ-02 | Resolve the research specification and parameters | One versioned specification for derivation, rounding, distributions, challenges, hints and norm bounds; independent assessment of correctness, failure probabilities and security estimates | Open. No parameter or algorithm changes approved by this plan. |
| PQ-03 | Replace trusted-dealer setup with dealer-free DKG | Independently generated shares; authenticated participant agreement; protocol-required consistency checks; compatible derivation/signing; recovery and adversarial tests; comparison with Adhil's provider | Required implementation milestone. Our provider remains replaceable; no live wallet activation until the integration and migration gates pass. |
| PQ-04 | Protect enrollment and recovery identities | Reviewed versioned post-quantum or hybrid authentication design; no silent fallback; old-device migration, revocation and downgrade tests | Design required before implementation. Existing P-256 identities are not replaced here. |
| PQ-05 | Complete custody recovery and local secret lifecycle | Atomic vault/share password updates; atomic recovery credential/bundle updates; lock/cancellation cleanup; restored participant actually signs with the original device absent | Open. Findings C-001, C-002, C-004, A-001 and I-001 from the December audit. |
| PQ-06 | Harden malicious and interrupted signing | Adversarial transcript, replay, concurrency, restart and membership-transition tests; independently reviewed attack model and side-channel handling | Partial protections exist; full malicious-security and side-channel assurance remain open. |
| PQ-07 | Verify contract and release artifacts | Fresh source compilation and artifact comparison; contract fuzz/invariant tests; native recovery/migration tests; dependency and build-provenance checks | Existing local tests are useful evidence; remaining audit gaps are not closed by PQ-01. |
| PQ-08 | Establish supported release scope | Per-chain capability labels, measured performance, funded testnet acceptance, recovery drills and independent cryptographic/contract review | Open. Shared mainnet safeguards remain in effect. |

## Complete project delivery sequence

The following sequence covers the product as well as the post-quantum module.
Each step produces implementation, meaningful tests and an updated change record.
Work already implemented is retained and verified rather than rebuilt.

### Step 0 - Preserve the current work and establish a baseline

- Record the exact local and remote source versions and current modified files.
- Preserve the uncommitted arithmetic fix, tests and audit evidence before any
  integration or branch change. A remote main branch does not back up local edits.
- Keep credentials, recovery phrases, local databases, private audit fixtures and
  generated binaries out of source-control checkpoints.
- Use an isolated local development branch/worktree for the DKG replacement and
  retain a known working baseline. Do not reset or overwrite current work.

Done when: the baseline is reproducible and the current local work has an explicit
checkpoint. GitHub comparison on 7 December found main at
`f411ce996d6be415e47f21171b16f83d55f756e4`, two merge commits beyond the local
committed HEAD, with no source-file differences. The latest arithmetic correction,
new tests, release plan and audit directory were still uncommitted at that check.
This planning update does not create a commit or push.

### Step 1 - Specify the security model and cryptographic contract

- Inventory each secret, signing authority, backup and recovery mechanism.
- Pin the Raccoon parameter/distribution version, encoding, norm predicate and
  derivation rules shared by TypeScript, Go and Solidity.
- Establish the argument for rerandomized-key bounds, rounding, failure
  probabilities, signature budget and intended security level. Record unresolved
  proof obligations explicitly and obtain specialist review.
- Specify the corruption model, identity authentication, communication assumptions,
  participant availability, abort behaviour and public-versus-confidential metadata.
- Separate stable account derivation from one-time signing-session state. Record
  that reuse of a stable public key does not provide per-transaction unlinkability.

Done when: there is one versioned implementation specification and a clear list
of justified assumptions and externally reviewed conclusions. PQ-01 arithmetic is
complete; it does not close this specification/security milestone.

### Step 2 - Repair existing storage and recovery safety defects

- Make local vault/share-store password changes atomic or crash-recoverable.
- Make server recovery credentials, encrypted bundle and activation one atomic
  operation, including memory and PostgreSQL implementations.
- Clear abandoned login/export-key and signing state; reject late asynchronous
  results after lock or cancellation; propagate lock across browser tabs.
- Exercise failures before and after every write and across restart. Prove an
  existing share still signs after the committed password change or recovery.

Done when: injected storage failures leave either the complete old state or the
complete new state usable, and lock/cancellation tests reject further signing.

### Step 3 - Build the replaceable DKG integration boundary

- Put DKG implementations behind a common ceremony/provider interface, separate
  from screens, transport and the existing trusted-dealer module.
- Define start, inbound-message processing, outbound messages, finalization,
  cancellation, timeout and explicit destruction of temporary material.
- Bind every session to the suite/version, wallet, membership epoch, participant
  identities/indices, threshold, public parameters and transcript digest.
- Return one private result per participant. A DKG result must never be a central
  array of all private shares disguised as distributed setup.
- Validate provider compatibility semantically: secret and noise distributions,
  sharing/reconstruction scheme, public-key relation, derivation, signing masks
  and encoding. Matching TypeScript field names is insufficient.

Done when: both our provider and Adhil's can be tested through the same contract,
and incompatible protocol outputs are refused without fallback.

### Step 4 - Select and implement the complete dealer-free protocol

- Select a precisely identified published lattice-compatible protocol after Step
  1's compatibility assessment. Implement the complete specified rounds rather
  than inventing a polynomial-exchange shortcut.
- Define distributed generation of public parameters, secret/error material,
  confidential chaincode and pairwise signing/authentication material. The final
  distributions must satisfy the selected signing protocol's requirements.
- Implement the selected protocol's verification, complaint/consistency and
  qualification rules, transcript agreement, timeout and abort handling.
- Use authenticated, encrypted participant communication. A central relay can
  transport messages but must not generate or learn all private contributions.
- Require a fresh ceremony after an unsafe interruption unless the selected
  protocol explicitly specifies a secure resumable state. Never resume random
  values or masks by guesswork.
- Start with 2-of-3 and 3-of-5 groups, then evaluate other supported sizes under the
  protocol's stated corruption/availability limits. Do not assume every threshold
  and every network failure is supported.

Done when: independent processes complete the real protocol, each retains only
its permitted private material, and the stated adversarial tests and external
review support the claimed security model. If no compatible construction is
established, select a reviewed protocol/signing migration instead of weakening
the checks or relabeling an insecure implementation as complete.

### Step 5 - Connect DKG to stateless derivation and threshold signing

- Derive matching account public keys and each participant's own signing share
  without synchronized evolving derivation state.
- Generate a fresh signing session for each attempt; persist reuse protection
  and bind the approved transaction, account, chain and membership epoch.
- Compare valid signer subsets and adversarial transcripts across TypeScript,
  Go and the EVM verifier. Test malformed, reordered, duplicated and replayed
  messages, inconsistent views, unavailable participants and coordinator restart.
- Require final signature verification before storage, native signing or execution.

Done when: DKG-generated shares actually derive and sign through the networked
workflow. A local all-shares simulation alone does not satisfy this gate.

### Step 6 - Upgrade device enrollment and recovery authentication

- Specify a versioned post-quantum or hybrid identity mechanism and authenticate
  DKG participant encryption keys and ceremony acknowledgements under it.
- Define enrollment roots, backup/restore, revocation, old-device transition and
  explicit downgrade rejection. Do not rely on classical P-256 as the sole
  authority while claiming the identity path is quantum-resistant.
- Keep storage encryption, signature authentication and transport protection as
  separate mechanisms with separate evidence.
- Resolve cross-host/mobile recovery identity compatibility without dropping
  identity checks or silently changing the meaning of existing records.

Done when: web and supported mobile enrollment/recovery use the agreed policy,
legacy migration is tested and an attacker cannot select a weaker version.
This step is a prerequisite for activating a DKG ceremony claimed to resist a
quantum attacker; early local DKG tests may use explicit test identities only.

### Step 7 - Complete shared-wallet backup and membership transitions

- Back up only the participant's permitted share plus required context/policy
  data, encrypted and integrity protected. DKG does not make backups unnecessary.
- Restore on a fresh device with the original device absent; complete actual
  local shared signing and native transaction acceptance where available.
- Separate new DKG, refreshing shares, resharing and changing the public key.
  Implement each only when the selected protocol supports it with defined rules.
- Reuse the approved old-roster migration lifecycle: freeze spending as required,
  reconcile signed operations, migrate funds/update native keys, verify chain
  results, then activate the new roster. Handle partial completion and late funds.
- Existing trusted-dealer keys do not become dealer-free by being placed behind
  a new interface. A retained dealer copy cannot be revoked by ordinary resharing;
  a new key and chain-appropriate migration are required to remove that exposure.

Done when: restoration and partial membership migrations are demonstrated, and
every old policy has an explicit retained-authority/recovery treatment.

### Step 8 - Finish each blockchain integration

| Integration | Required completion evidence |
| --- | --- |
| Ethereum and configured EVM networks | Individual address/balance/fee/send/history tests per network; shared DKG-derived smart-account creation, Raccoon verification, execution and replay rejection where deployed. Check chain-specific gas/deployment constraints. |
| Bitcoin | Receive/change discovery, UTXO validation and reservation, fee/dust/confirmation handling, native quorum, Raccoon-gated signing, broadcast reconciliation, backup restoration and old-policy migration. Preserve the native signature security boundary. |
| Hedera | Optional account setup when absent, creation/registration/ownership checks, balance/history/fees, frozen-body validation, native quorum plus Raccoon approval, transaction-result reconciliation, key rotation and recovery. Preserve the native signature security boundary. |
| Monero | Complete a separate feasibility/implementation gate for noncustodial derivation, synchronization, signing, balances/history, privacy, recovery and device performance. Its ADR remains a proposed spike; it is not assumed complete or natively Raccoon-compatible. |

Done when: each supported network has its own acceptance evidence. Shared EVM
code paths do not establish live success on every EVM network. Local tests, public
testnet transfers and mainnet readiness must be reported separately. Public
transactions require separate authorization and funded test accounts.

### Step 9 - Make the web product complete and understandable

- Keep individual and shared wallet entry points clear and preserve individual
  workflows while changing shared provisioning.
- Provide usable ceremony progress, participant status, abort/retry, recovery,
  account-setup and transaction-review screens on phone and laptop layouts.
- Show accurate chain capabilities, fees, signer requirements, pending execution
  and recoverable failure states. Do not imply all-chain native post-quantum custody.
- Verify keyboard/accessibility, mobile sizing, reduced-motion behaviour and
  absence of secret material in analytics, errors, console output and screenshots.

Done when: real users can create, recover and transact with the supported flows
without needing protocol/debug information to interpret the interface.

### Step 10 - Complete backend, contract and release hardening

- Repair readiness checks and verified RPC/CSP behaviour without loosening origin,
  provider, chain-validation or SSRF protections.
- Test database restart/transaction failure, concurrency, idempotency, session
  expiry, rate limits and backup restore using disposable environments.
- Freshly compile contracts, compare artifacts, fuzz verification/execution
  invariants and check malicious calls, replay, gas and partial-failure cases.
- Run dependency/security scans, review exceptions and produce reproducible build
  and deployment evidence. Review production configuration read-only before
  proposing changes; this plan does not authorize Render/Neon changes.
- Measure DKG latency/bandwidth/storage, signing time, recovery time, browser/device
  memory and contract gas under representative conditions.

Done when: relevant security/functional gates pass and independent protocol and
contract review findings are resolved or explicitly block release.

### Step 11 - Add the native Android application

- Proceed after the custody/protocol/storage interfaces stabilize. Keep web intact
  and add a separate mobile workspace, reusing compatible platform-neutral packages.
- Validate real native cryptographic support, worker/WASM replacements, secure
  randomness and Android Keystore-backed encryption with an isolated signing path.
- Use real API/device enrollment and cross-platform shared signing; no simulated
  wallet features. Test physical-device recovery, lifecycle interruption and
  web-to-Android participant interoperability.

Done when: physical-device acceptance and mobile security review pass. The prior
Android audit is a planning input; it is not evidence that the mobile app exists.

### Step 12 - Review providers and release in stages

- Compare our and Adhil's DKG using the same protocol-compatibility, adversarial,
  performance, maintainability and recovery matrix. Select on evidence, not names.
- Swapping a provider is straightforward only when the suite, distributions,
  output semantics and security assumptions match. Otherwise make an explicit
  versioned migration; never reinterpret old shares.
- Release in order: local acceptance, internal testnet, externally reviewed public
  testnet beta, then specifically approved mainnet scope. Keep unsupported native
  post-quantum claims and incomplete Monero/mobile features out of release scope.
- Preserve a rollback/recovery plan for code and a separate forward-recovery plan
  for irreversible chain operations. Rolling back the server cannot undo a native
  key rotation or invalidate already released blockchain signatures.
- Maintain implementation notes, test evidence and supervisor-ready contribution
  records for every milestone.

Done when: release criteria are met for the explicitly named chains and features,
required reviews are complete, and the project owner approves activation/deployment.

## Immediate execution order

1. Checkpoint current local work without publishing secrets or private fixtures.
2. Finish Step 1's cryptographic compatibility/specification work and Step 2's
   confirmed storage/recovery defects, one focused change at a time.
3. Build the Step 3 DKG boundary and pin the selected protocol before implementing
   its rounds in Step 4.
4. Complete identity authentication and DKG/signing integration gates before
   switching new-wallet setup away from the dealer; migrate existing groups later.

No implementation schedule is promised for the cryptographic protocol selection
or independent reviews. Estimates should follow the compatibility decision;
inventing a short delivery date would conceal the main dependency.

## PQ-01: exact arithmetic, not a new security bound

The browser previously accumulated squared signature coefficients as JavaScript
numbers. Each coefficient is exactly representable, but its square and the sum
are not necessarily exactly representable. A constructed public vector with norm
squared exactly one above the configured limit rounded down to the limit. The Go
and Solidity verifiers use exact integer accumulation and reject that vector at
the norm-check stage.

The browser now accumulates those public values with BigInt and compares against
the same pinned integer limit already used by Go and Solidity. The approximate
numeric helper remains available for benchmarks, not acceptance decisions.

This changes neither key derivation nor signing, wire formats, the configured
threshold, contract bytecode or account addresses. It makes the browser's size
predicate agree with the existing public verifier rule. Synthetic norm inputs
are not valid signatures and do not establish a forgery or unauthorized spend.

The mathematical justification for the threshold itself is still open. In
particular, a variance estimate for a rerandomized secret is not a complete proof
of the required tail bounds or unforgeability. A lattice security estimate alone
also does not replace the missing protocol argument.

## Questions the next specification review must resolve

1. Which exact construction and parameter version do all three verifiers implement?
2. How does bounded deterministic rerandomization change the secret distribution,
   correctness bound, signature budget and security reduction?
3. What justifies the chosen rounding moduli and canonical hint representation?
4. What privacy claim remains for stable account keys? Reusing one account public
   key does not provide the paper's session-key rotation privacy.
5. Which malicious-participant, compromise and side-channel assumptions are
   covered, and which still require a new protocol or external review?
6. What enrollment authority is required to replace an authentication or encryption
   key, including after a quantum compromise of a classical identity?

## Evidence and references

- Current implementation: `packages/qd-crypto/src`,
  `services/wallet-api/internal/qdraccoon`, `contracts/src/QdRaccoonVerifier.sol`.
- Implementation decisions: ADR 0014 and ADR 0019. Some historical roadmap/status
  statements in those records predate later implementation; inspect source for
  current functionality.
- Native custody decisions: ADR 0022, ADR 0023 and ADR 0024.
- Security and recovery findings: `docs/audits/chamelo-comprehensive-audit/2026-12-04/`.
  That bounded audit did not execute every requested scenario.
- QD-Wallet manuscript supplied by the project owner: Sections 4.3, 5 and 8.
  It uses trusted setup and a semi-honest/static-corruption model; DKG and fully
  malicious security are future work.
- [Threshold Raccoon, full paper hosted by a co-author](https://tprest.github.io/pdf/pub/threshold-raccoon-anonymous.pdf),
  Figure 3 and Section 6: combined Euclidean norm verification, distributed
  signing and the alternative use of pairwise MACs.
- [Public QS-STDW prototype](https://github.com/saumyashahi/qs-lstdw/tree/0f9c92d2c8aedcb7ec1cfa714ab21d28c2c38835).
  This was located during this review and is a candidate reference matching the
  paper's construction and parameter table. Its exact provenance/version relative
  to the supplied manuscript must be confirmed. Its existence supersedes an
  assumption that no public prototype can be found; its code is not automatically
  trusted, imported or executed. Reference agreement alone would not certify
  cryptographic security.
