# PIXIE

A personal knowledge app built piece by piece, foundation first.
Plain files the user owns, in the user's own OneDrive app folder.
No server copy, no lock-in, designed to live for ten years.

## Status

Sync-content phase. The live-proven sync core and OneDrive adapter
now carry a multi-page sync session, a two-input-line test surface,
and a structured User/Login/Settings foundation. Shape and full UI
come later. The web surface has a minimal installable/offline PWA
shell. Dropbox mirror code is prepared but not live until a scoped
Dropbox app key is configured; OneDrive remains the only reference.
Android and a generated local single-HTML surface remain planned.
See `SPEC.md` for the registry and `docs/DECISIONS.md` for the
binding decisions.

## Rules

Every change follows the mandatory quality gate in
`docs/QA-QC.md` and the standards in `docs/STANDARDS.md`:
`npm run verify` green, `SPEC.md` and `CHANGELOG.md` updated in
the same change, no silent skips.

## Layout

- `core/` — model and single-source rules. Never imports UI.
- `features/` — isolated page/session/settings behaviour.
- `ui/` — test surface and settings rendering/actions.
- `theme/` — functional tokens; visual design comes later.
- `data/` — provider contract and stores. Files are the truth.
- `docs/` — architecture, decisions, QA/QC, standards.
- `tests/` — synthetic-data tests, run by `npm test`.
- `tools/check.mjs` — the publish gate.
