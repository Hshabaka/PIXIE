# PIXIE

A personal knowledge app built piece by piece, foundation first.
Plain files the user owns, in the user's own OneDrive app folder.
No server copy, no lock-in, designed to live for ten years.

## Status

Lifecycle proof phase. Sync core, Microsoft sign-in, OneDrive
adapter, two-device proof, device presence, numbered delete/restore
operations, explicit proof snapshots, deactivation, and guarded
cleanup. Synthetic data only; no real-data app UI yet.
See `SPEC.md` for the registry and `docs/DECISIONS.md` for the
binding decisions.

## Rules

Every change follows the mandatory quality gate in
`docs/QA-QC.md` and the standards in `docs/STANDARDS.md`:
`npm run verify` green, `SPEC.md` and `CHANGELOG.md` updated in
the same change, no silent skips.

## Layout

- `core/` — model and single-source rules. Never imports UI.
- `data/` — provider contract and stores. Files are the truth.
- `docs/` — architecture, decisions, QA/QC, standards.
- `tests/` — synthetic-data tests, run by `npm test`.
- `tools/check.mjs` — the publish gate.
