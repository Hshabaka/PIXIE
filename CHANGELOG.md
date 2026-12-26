# Changelog

## 0.1.0 — 2026-12-26

- What: fresh repository. Binding rules first (QA/QC, standards,
  architecture, spec registry), then the sync foundation: page
  record, three-way merge, numbered deletion/restore log with
  device presence and cleanup rule, conditional-write sync engine,
  provider contract with in-memory reference store.
- Why: foundation before UI, so the interface is built on proven
  sync instead of the reverse.
- Layer: Core and Data only. No UI, no real account, synthetic
  data only.
- User impact: none yet; nothing is published.
- Tests/QA: `npm run verify` (unit tests + check gate).
