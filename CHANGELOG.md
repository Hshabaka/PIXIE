# Changelog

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
