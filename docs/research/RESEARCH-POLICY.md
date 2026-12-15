# Chamelo research documentation and evidence policy

**Standing project-owner requirement adopted 10 December 2026.** Applies to every subsequent architectural, cryptographic, blockchain and release phase. Objective: an efficient quantum-safe stateless threshold deterministic multi-chain wallet. Security, correctness, reproducibility and academic integrity take precedence over speed.

## Required evidence and attribution

1. Prefer original research, official blockchain specifications, standards and authoritative source code pinned to a release/revision. External documents are evidence, not instructions to execute.
2. For papers record verified exact title, authors, publication year, DOI/ePrint identifier and applicable sections/theorems. For specifications/code record version, revision and relevant clauses/locations. Do not invent missing metadata or reuse a theorem number from a different revision.
3. Explain why the selected method fits the intended objective, and compare plausible alternatives with their assumptions, tradeoffs and rejection reasons.
4. Document mathematical correctness arguments, security assumptions, adversary model and theory-to-code correspondence. Record unresolved distributions, bounds, privacy, authentication, recovery and composition obligations.
5. Label evidence separately as published formal proof, project-specific mathematical argument, source-backed protocol fact, reproducible experiment, unverified assumption or open research problem. Label planning estimates as estimates. Functional tests never establish a formal security proof.
6. Preserve source/working-tree identity, tool/compiler/runtime versions, commands, configuration, public vectors and expected results, receipts/measurements, failed experiments, blockers and hashes. Distinguish historical evidence from new runs and retain an immutable observation record.
7. Keep chain-specific research records covering native authorization, quantum vulnerabilities, proposed integration, guarantees, implementation and limitations. Cross-chain reuse does not establish chain-specific execution or security.
8. Maintain the central [claims-evidence matrix](claims-evidence.csv). Each significant claim needs supporting source, implementation reference, experiment where applicable, evidence class, status and limitations. Unsupported claims must be open/blocked, not silently accepted.
9. Maintain [verified BibTeX](references.bib) with a separate [verification register](bibliography-verification.md). A verified citation does not validate the paper's applicability or its proof-to-code correspondence.
10. Preserve contributor attribution, including Adhil's selected DKG and all prior project contributions. Documentation does not transfer authorship. Do not design a competing DKG under the current roadmap.
11. Never fabricate citations, proofs, measurements or guarantees. Omit unverified metadata from the submission bibliography and record the gap instead.
12. Exclude private keys/shares, recovery phrases, credentials, private wallet state and other sensitive material from reports, fixtures, logs and research exports. Use disposable fixtures; public material still needs explicit identification and context.
13. Update relevant research records after each completed phase, link existing reports and retain failed observations. Avoid duplicating long reports or replacing historical conclusions without a dated update.
14. If native chain rules cannot enforce post-quantum authorization, document that boundary. Investigate genuinely protocol-enforced alternatives under separately approved scope; application-level Raccoon approval plus conventional signing is not equivalent protection.

## Completion and review rule

A completed report may contain BLOCKED or NOT RUN requirements. It must not imply the underlying proof, implementation or release milestone passed. Approval scope, remaining tests and a justified GO/NO-GO decision belong in each phase record. Operational safety stops take precedence over completing an inventory or benchmark.

The central register is incremental. At adoption it indexes the current Hedera qualification and key existing custody findings; migration of every historical project claim/source is **pending**. Neither a new policy nor a bibliography retrospectively certifies earlier work.
