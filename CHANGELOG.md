# Changelog

## 0.3.0 — 2026-12-26

- What: two-device proof surface on the connection page: one
  synthetic shared page with pull, offline save persisted on the
  device (draft plus exact sync base), push with three-way merge,
  visible same-line and delete-vs-edit conflicts with both
  versions kept, explicit final-version choice, delete/restore
  mark, and local reset. Sync engine gained persistable state,
  held-pull reporting, and explicit conflict resolution.
- Why: live OneDrive connection is proven on the owner's account;
  the next gate is the same scenarios on two real devices before
  any app UI.
- Layer: UI proof surface over Core sync engine; no new provider
  behavior, synthetic page only.
- User impact: proof controls appear under the connection check;
  no real data is touched.
- Tests/QA: `npm run verify`, including offline-edit-survives-
  reload merge and pull-never-overwrites-unsynced-edit tests.
  Live two-device proof still requires the owner on both devices.

## 0.2.0 — 2026-12-26

- What: Microsoft sign-in (authorization code with PKCE, public
  client, `Files.ReadWrite.AppFolder` plus `offline_access`) and
  the OneDrive adapter: organized app-folder layout created by
  parent item id, conditional upload-session writes, read-back
  verification, Graph error code/message/request-id surfacing,
  one forced refresh after 401, bounded Retry-After handling.
  Minimal connection surface (`index.html`, `auth-redirect.html`)
  proving sign-in, folder layout, and one synthetic write.
- Why: prove the real connection chain before any app UI, with
  the documented provider contract encoded in tests.
- Layer: Data, plus a minimal UI surface and the theme tokens.
- User impact: sign-in and connection check only; no app data,
  nothing published yet.
- Tests/QA: `npm run verify` (unit tests + check gate). Live
  account proof still requires the owner's sign-in after publish.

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
