# Monero research entry

**Status: research/source mapping incomplete.** [ADR 0006](../../adr/0006-monero-via-client-side-wallet-monero-ts.md) is a proposed client-side wallet spike; [ADR 0007](../../adr/0007-monero-key-derivation-from-the-bip-39-root.md) records a separate derivation proposal. These decisions alone do not prove completed synchronization, transfers, recovery or shared signing.

The proposed client-side direction seeks to avoid central custody/disclosure of wallet material; a server wallet service has different custody/privacy assumptions. A complete comparison must cite pinned Monero/CryptoNote protocol sources and actual integration code/tests.

No native Raccoon-enforced spending, full post-quantum Monero protection or post-quantum privacy guarantee is established here. Exact native signature/key-image assumptions, quantum threat mapping, deterministic recovery, device synchronization performance and protocol-level alternatives remain open research work. They were not investigated or implemented during the Docker inspection.

Central claim XMR-001 records this evidence gap. This entry preserves scope honestly; it is not a completed Monero feasibility or security report.
