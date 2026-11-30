# ADR 0025: Bitcoin network readiness and confirmation handling

Date: 27 November 2026. Status: implemented; validation and release gates are
recorded in the [change record](../changes/2026-11-27-bitcoin-readiness.md).

## Problem

The individual wallet could select Bitcoin mainnet while the server served only
Testnet4. A derived address alone did not demonstrate that its selected network
could be monitored or used for spending. Fee failures could also produce a
floor-only quote, and personal transaction tracking treated one reported
confirmation as final regardless of the network's configured confirmation depth.

## Implementation

Each configured Bitcoin network has a separate Esplora service. Operators may
configure mainnet and Testnet4 together, either alone, or neither. The legacy
single-network setting remains supported. Conflicting definitions of the same
network stop startup; an unconfigured network never borrows another network's
upstream. Remote upstreams require HTTPS. Only loopback development connections
may use HTTP. URLs can contain credentials and must not be logged.

Before serving Bitcoin operations the API compares the upstream genesis hash
with the selected network. Ordinary reads share a short identity cache; explicit
identity requests and broadcasts recheck it. A failed check invalidates previous
success. This is an upstream sanity check, not independent verification of chain
consensus, history completeness or unspentness.

The individual receive sheet and header expose addresses only after verifying
network identity and a current, usable fee quote. A failed check shows a retry
action. QR generation is scoped to the current address, so a late result cannot
show an earlier account's QR code. Sending rechecks readiness before signing;
the data source and API recheck identity before forwarding signed bytes. Existing
review, raw previous-output validation, input reservations, atomic signing and
saved-byte retry remain in place.

Fee quotes must include positive upstream estimates and a positive chain tip.
Positive fractional rates are rounded up; the operator's floor can raise a valid
rate. Missing, zero, malformed or excessive rates cannot become a usable quote.
Rates above the operator ceiling return an unavailable response rather than a
silently reduced fee. Frontend checks also reject expired or future-dated quotes.

Confirmed transaction lookup computes depth from the current tip and reported
block height. Missing or inconsistent height, or a different transaction ID,
fails lookup. The personal adapter waits for the registry's finality policy:
six confirmations on mainnet and three on Testnet4. A failed lookup is not the
same as an absent transaction. Cancelling a status wait does not imply that the
already submitted payment was cancelled.

## Compatibility and release boundary

Existing receiving and change derivation paths, encrypted vault format,
participant enrollment, Raccoon approvals and native custody are unchanged.
Shared Bitcoin remains Testnet4 only. Its migration reader receives only the
Testnet4 service even when mainnet is configured for individual wallets.

This milestone does not introduce independent light-client validation, native
post-quantum Bitcoin signatures, distributed key generation or threshold ECDSA
MPC. Bitcoin still enforces its conventional native signatures. The existing
shared Raccoon approvals remain an additional off-chain layer.

Local simulation and Bitcoin Core regtest do not demonstrate a public-network
payment. A funded Testnet4 receive/send/change/restore journey and independent
security review remain release gates before recommending use with real funds.

Reference: [Esplora API](https://github.com/Blockstream/esplora/blob/master/API.md).
