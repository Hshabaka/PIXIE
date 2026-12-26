# PIXIE

A personal knowledge app built piece by piece, foundation first.
Plain files the user owns, in the user's own OneDrive app folder.
No server copy, no lock-in, designed to live for ten years.

## Status

Connection phase. Sync core plus Microsoft sign-in and the
OneDrive adapter, with a minimal connection-check surface.
Synthetic data only; no app UI yet.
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
