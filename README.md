# PIXIE

A personal knowledge app built piece by piece, foundation first.
Plain files the user owns, in the user's own OneDrive app folder.
No server copy, no lock-in, designed to live for ten years.

## Status

Foundation phase. The live-proven sync core carries multi-page
sync, relations, tags, deletion lifecycle, Friday snapshot with
guarded automatic cleanup and retention (latest 4 weekly, then
monthly for 6 months), a live one-way Dropbox backup mirror, and
account-binding quarantine. OneDrive remains the only reference.
Hosting stays on free GitHub Pages. Shape comes next after the
foundation review (indented outliner primary, relationship graph
secondary, later); Android and generated local HTML come last,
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
- `features/` — isolated feature folders plus the central registry.
- `ui/` — test surface and settings rendering/actions; no provider access.
- `theme/` — functional tokens; visual design comes later.
- `data/` — provider contract and stores. Files are the truth.
- `docs/` — architecture, decisions, QA/QC, standards.
- `tests/` — synthetic-data tests, run by `npm test`.
- `tools/check.mjs` — the publish gate.

Every change also follows the mandatory mitigation plan in
`docs/MITIGATION-PLAN.md`, including its unknown-case protocol.
