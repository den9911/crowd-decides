# ADR-0001 — Incremental evolution, preferences and caching

Status: **Proposed** · 2026-12-16. Owner review required before implementation decisions are finalized.

## Context

The working Node.js 24 / SQLite app has a separate static Pages preview, a full-reload language switch and a deterministic locale generator. The current branch is green. The owner prioritizes responsive controls, EN/RU/KO, System theme by default and maintainable code without regressions.

## Decisions and alternatives

### A. Modular monolith
Retain native ES modules, built-in HTTP and SQLite; incrementally separate domain rules, presentation and effects only with tests. Keep current transaction ownership/session boundaries.
- Benefits: no runtime dependency or deployment expansion, reversible small changes.
- Costs: no framework-provided component lifecycle; explicit cleanup and testable boundaries are required.
- Alternatives: SPA rewrite (large parity risk); microservices (unnecessary operational complexity); immediate TypeScript conversion (consider checkJs/JSDoc first).
- Revisit: measured maintenance cost or load shows a specific constraint.

### B. Stable shell, keyed locales
Prefer in-place locale changes with version-keyed, deduplicated loading and latest-request-wins. Keep early theme application and never couple language to theme. Migrate from generated source substitution in tested slices; maintain fallback EN and preserve user-entered content.
- Benefits: immediate feedback, retained focus/data, less network work.
- Costs: introduce state/lifecycle discipline; require translation parity tests.
- Alternatives: optimize existing reload first as a transitional solution; full SPA rewrite rejected.
- Failure mode: keep previous locale visible, show retry, never partially translate user data or repeat a vote.

### C. HTTP caching before offline
Content-addressed public static assets may use immutable caching, entry HTML remains revalidated, private/dynamic API stays no-store. Keep version compatibility and verify updates. No service worker until a genuine offline requirement.
- Benefits: eliminates warm asset transfer/revalidation for immutable URLs without offline state complexity.
- Costs: manifest/build changes, version rollout and deployment rollback tests.
- Alternatives: blanket long max-age on unversioned paths (stale assets); service worker (offline/private data and invalidation risks).
- Failure mode: preserve prior version assets during rollout as deployment allows; on missing assets fail gracefully and retry current shell.

### D. SQLite until evidence
Maintain SQLite with measured query plans, transactional invariants and restore drills. PostgreSQL evaluation only after sustained write contention or multi-instance needs. MySQL/MariaDB remain possible relational alternatives; ClickHouse would be an analytics store, not a ballot transaction replacement.
- Benefits: low operations overhead, existing test/backup compatibility.
- Costs: bounded write concurrency and single-node deployment constraints.
- Revisit: documented benchmark exceeding latency/error targets despite query/index optimization, or validated multi-writer deployment requirement.

## Review and validation

Before accepting, review priorities with the owner, capture baseline and test each proposed decision independently. Acceptance metrics and work IDs are in the [roadmap](../ROADMAP.md). Preserve prior release compatibility and use reversible changes; do not mark any task complete based on this ADR alone.
