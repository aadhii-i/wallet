# Exact Raccoon signature-size verification

Date: 7 December 2026

## Problem and change

The TypeScript verifier used floating-point accumulation to enforce the squared
norm limit, whereas Go and Solidity use exact integers. Public synthetic vectors
at B² - 1, B² and B² + 1 all produced the same floating-point norm at the limit.
The last vector incorrectly passed that size predicate. It is not a valid
signature: no forged challenge, transaction or unauthorized spend was established.

The TypeScript verifier now uses exact BigInt accumulation for the public norm
check and the existing pinned integer bound. Approximate norms remain diagnostic
only. This is an arithmetic correction, not a new cryptographic construction or
a claim that the configured bound has been independently justified.

There is no change to signing, derivation, session identifiers, key/share formats,
the Go/Solidity acceptance rule, contract bytecode, account addresses, dependencies,
custody policies or Adhil's DKG/membership work.

## Regression evidence

The new public fixture is shared between the TypeScript and Go tests. It covers
exactly below, at and above the threshold; negative modular residues; and hint
lifting, including wraparound. The Solidity integration test checks the deployed
local verifier's threshold against the exact TypeScript constant.

Verification completed locally on 7 December 2026:

| Check | Result |
| --- | --- |
| Cryptography unit tests, including the new boundary cases | 61 passed |
| Smart-account tests | 9 passed, including 8 on a disposable local Anvil; 1 vector-generation test intentionally skipped |
| Wallet-core tests | 143 passed |
| Bitcoin package tests | 37 passed; 3 optional Bitcoin Core cases skipped because a Core fixture was not enabled |
| Hedera package tests | 13 passed |
| RPC package tests | 32 passed; 9 optional service-integration cases skipped because their fixtures were not enabled |
| Go public verifier suite, including shared boundary vectors | Passed |
| Workspace typecheck | 12 tasks successful; 4 unchanged tasks reused the local cache |

Total TypeScript tests in these suites: 295 passed, 13 skipped. The optional
fixture skips are not successful transaction evidence. The Anvil checks use
committed contract artifacts, not a fresh Solidity compilation. They include a
local Raccoon-authorized transfer and replay/expiry/wrong-key rejection, not a
public testnet or mainnet transaction. No browser end-to-end run or frontend
production build was performed for this focused change.

An initial test-only typecheck failure from importing Node filesystem APIs into
the browser-oriented cryptography package was corrected by importing the shared
JSON fixture directly. The final typechecks pass; no dependency was added.

## Remaining work

- Independently review the modified construction's norm bounds, parameter choices,
  rounding and deterministic rerandomization. Correct arithmetic is not a proof
  of the scheme's security.
- Complete the separate authentication, recovery, DKG integration, malicious
  participant, side-channel and contract-review milestones in
  [the release plan](../security/post-quantum-release-plan.md).
- Native Bitcoin/Hedera signatures and individual conventional accounts remain
  outside an on-chain Raccoon security claim.
