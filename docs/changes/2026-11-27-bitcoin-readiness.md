# Bitcoin readiness — 27 November 2026

## Result and contribution boundary

We extended our individual Bitcoin integration with separate network routing,
receive/send readiness checks, live-fee enforcement and accurate confirmation
tracking. We preserve the existing receive/change derivation, vault, shared
wallet and Threshold Raccoon design. Shared Bitcoin remains limited to Testnet4.

The [design decision](../adr/0026-bitcoin-network-readiness.md) explains the
security boundaries. This is a local implementation milestone, not a production
security certification or evidence of a public-chain transfer.

## Configuration and operation

The server supports separate `BTC_MAINNET_ESPLORA_URL` and
`BTC_TESTNET4_ESPLORA_URL` settings. Empty settings disable those networks.
The previous `BTC_ESPLORA_URL` with `BTC_NETWORK` still configures one network.
Legacy and explicit settings may coexist for different networks; conflicting
settings for the same network are rejected. The environment example documents
public Esplora options. Private environment files are not changed by this work.

Upstream genesis mismatches or unavailable identity checks block all Bitcoin
operations. Individual receiving hides its address, copy and QR actions until
identity and current fee data pass. Readiness is checked again before signing.
Broadcasting requires a fresh identity check and never silently selects another
network. Private keys remain inside the local vault.

The API exposes only usable live fee quotes. Unavailable estimates, unusable
chain height and rates above the operator ceiling produce an unavailable
response. Confirmation tracking now uses the selected network's configured
depth rather than treating the first confirmation as final.

## Validation evidence

| Check | Observed result | Evidence boundary |
|---|---|---|
| Workspace automated tests | 555 passed; 26 skipped | Twelve task groups; opt-in integrations and utilities remain skipped. |
| Bitcoin Core consensus tests | 40 Bitcoin package tests passed with the isolated node enabled | Includes individual SegWit/Taproot change spending and shared native multisignature; regtest only. |
| Bitcoin browser workflows | 14 passed | Desktop and phone; both address types and networks; all Bitcoin responses intercepted. |
| Shared-wallet regression workflows | 4 passed | Three viewport mode-switch checks and a three-device Raccoon/native Bitcoin signing journey; Bitcoin chain responses simulated. |
| Type checking and production build | Twelve type-check tasks and seventeen exported routes passed | Software validation, not public-chain evidence. |
| Backend checks | API suite and static analysis passed; focused Bitcoin/configuration/native-custody race checks passed | Local automated tests. |
| Public read-only integration | Both mainnet and Testnet4 passed | The actual Go Esplora client verified genesis and obtained usable live fees and chain height. No signing or broadcasting. |

The browser journeys cover receiving, first-submission interruption, retrying
identical saved bytes, recovery into an empty browser profile, discovering
internal change and spending it with a new change address. Separate cases block
receiving for absent configuration, wrong network identity and fee outage.
Browser scenarios use synthetic funding only. Bitcoin Core tests use an isolated
regtest node. Neither category spends public-network coins.

The default parallel workspace run hit five-second timeouts in existing
cryptographic tests. The recorded successful complete run used one task at a
time, at most two workers and a twenty-second per-test budget. No cryptographic
assertions or application timeouts were relaxed. This is not a performance
benchmark; repeatable phone performance remains future work.

Read-only public Esplora probes on 27 November 2026 reached both mainnet and
Testnet4, matched their expected genesis hashes, and obtained positive chain
heights and positive fee estimates. These observations establish availability
at the time of the check, not continuous uptime, wallet transaction success or
independent consensus verification.

## Local development setup

The local API was restarted against the updated code with the existing store
snapshot and development authentication keys. Its runtime-only Testnet4 upstream
uses the verified public Esplora service. The local mainnet upstream remains
unset while the funded Testnet4 release check is pending, so its receiving
address stays blocked by readiness checks. The frontend runs at localhost port
3000. Private environment files remain unchanged. No public transaction was
initiated, signed or broadcast, and this milestone was not committed or pushed.

## Remaining work before a public release

We still need a specifically approved funded Testnet4 journey through the
frontend: receive, review fees, send, wait for confirmation, verify fresh change,
restore into a separate profile, and spend recovered change. Record actual
transaction evidence separately from automated results. No mainnet payment has
been performed for this milestone.

Independent security review remains necessary. Existing release follow-ups also
include explicit recovery for unusual high-index/internal-only funding,
portable recovery of personal unbroadcast signed payments, full conflict and
reorganization reconciliation, storage growth controls, coin selection controls
and fee replacement/child-pays-for-parent workflows. They are not delivered by
this change. A recovery phrase reproduces keys; it cannot reconstruct signed
bytes that never reached the network or a backup.

The configured Esplora operator remains trusted for reported confirmations,
unspentness and complete activity. A compromised browser or recovery phrase is
outside these safeguards. Native Bitcoin spending is not post-quantum secure.
