# Research evidence register

Continuous log · [December 2026](monthly/2026-12/README.md)

Use the [standing policy](RESEARCH-POLICY.md), [claims-evidence matrix](claims-evidence.csv), [BibTeX bibliography](references.bib) and [citation verification record](bibliography-verification.md) for future Chamelo development.

This is an initial central index, not a completed audit of all project claims. Current coverage: the approved Docker-startup safety stop, environment alternatives, existing Hedera compatibility evidence, selected DKG limitations and major chain custody boundaries. Add claim IDs/evidence as later phases complete; do not reclassify experiments as proofs.

| Chain | Research entry | Existing decision/evidence |
| --- | --- | --- |
| Ethereum and EVM networks | [EVM](blockchains/evm.md) | ADR 0019, QdAccount/verifier and Phase 2 reference execution |
| Bitcoin | [Bitcoin](blockchains/bitcoin.md) | ADR 0022/0024, native multisignature plus application approval |
| Hedera | [Hedera](blockchains/hedera.md) | ADR 0023, Phase 1/2 and Phase 2B qualification |
| Monero | [Monero](blockchains/monero.md) | ADR 0006/0007; proposed integration, no native Raccoon claim |

Shared protocol context: [cryptographic specification](../security/cryptographic-specification/00-EXECUTIVE-SUMMARY.md), [Adhil integration record](../changes/2026-12-08-adhil-dkg-integration.md) and [release roadmap](../security/post-quantum-release-plan.md). Historical alternative-provider planning is preserved as history; it is not current authorization to implement another DKG.

Implementation references in the CSV are relative to the repository root. Evidence links identify the particular report/run; source hashes and pending-merge context are recorded in that run's evidence. Published source citations are in the bibliography; project-local reports remain distinct from external research.
