# Multi-network browser test compatibility

Date: 3 December 2026.

## Confirmed failure

The supplied CI run completed with 18 passes, 48 skips and two failures. Both
failures were the desktop/mobile variants of the multi-network connectivity
test, waiting for a `Latest block` title that the simplified balance interface
no longer renders. This timeout did not establish an upstream outage.

## Focused correction

The test still checks the exact selectable network list, including the absence
of unconfigured EVM mainnets. For Base Sepolia, Arbitrum Sepolia and Polygon
Amoy, it now observes successful browser responses through the real backend
proxy for the expected chain ID, a positive block height and a valid native
balance. Observers are installed before selecting each network and scoped to
that network's chain ID. Failed HTTP/RPC responses and malformed results do not
satisfy the checks. A zero native balance is valid.

It also checks the selected network's visible balance panel and the absence of
loading and network-error messages. Each network has a named test step, making
future failures easier to identify. No interface, provider configuration,
transaction behaviour, security gate or skip condition was changed.

## Verification and limits

- Frontend typecheck passed.
- Both corrected browser cases passed: desktop and mobile, 41 seconds total.
- The run used the existing static frontend, a disposable in-memory backend,
  and the same public testnet provider addresses configured in CI. Public
  blockchain operations were read-only; no transaction was signed or broadcast.
- Diff whitespace checks passed. The complete CI suite was not rerun locally;
  the two previously failing cases were rerun directly.

The 48 skips in the supplied run belong to Bitcoin, individual-mainnet, motion,
usability and screenshot suites that require their separate opt-in settings.
They are neither failures nor passing coverage from that run. This correction
does not enable or bypass them. A fresh GitHub CI run remains necessary after
review and publication of the change; no commit or push was performed here.
