# PIXIE

A personal knowledge app built piece by piece, foundation first.
Plain files the user owns, in the user's own OneDrive app folder.
No server copy, no lock-in, designed to live for ten years.

## Status

Design phase on the live-proven sync foundation. The sync core carries multi-page
sync, relations, tags, deletion lifecycle, Friday snapshot with
guarded automatic cleanup and retention (latest 4 weekly, then
monthly for 6 months), a live one-way Dropbox backup mirror, and
account-binding quarantine. OneDrive remains the only reference.
Hosting stays on free GitHub Pages. The indented outliner and
Settings are the current shape; relationship graph is secondary
and later. Android and generated local HTML come last,
after the app itself.
See `SPEC.md` for the registry and `docs/DECISIONS.md` for the
binding decisions.

## Rules

Every change follows the mandatory quality gate in
`docs/QA-QC.md` and the standards in `docs/STANDARDS.md`:
`npm run verify` green, `SPEC.md` and `CHANGELOG.md` updated in
the same change, no silent skips.

## Layout

- `core/` — model and single-source rules. Never imports UI.
- `app/` — composition root: constructs providers/features and injects facades.
- `features/` — isolated feature folders.
- `ui/` — Home outline and Settings rendering/actions; no provider access.
- `theme/` — the single visual token source.
- `data/` — provider contract and stores. Files are the truth.
- `docs/` — architecture, decisions, QA/QC, standards.
- `tests/` — synthetic-data tests, run by `npm test`.
- `tools/check.mjs` — the publish gate.

Every change also follows the mandatory mitigation plan in
`docs/MITIGATION-PLAN.md`, including its unknown-case protocol.
