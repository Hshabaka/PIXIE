# PIXIE — Spec Registry (living reference)

Every component is registered here before it exists in code.
`tools/check.mjs` compares registry vs code and blocks on a
source file missing from this registry or a reverse dependency.

## Registry

| Place | Function | Interaction | Appears in | Affects |
|---|---|---|---|---|
| `core/page.mjs` | Page record schema 3 (schema 1/2 parse with root/default metadata): stable id/path, title, lines, tags, date, icon, color, parentId, order, tabId, links, taskDone, reminderAt, repeat, deleted flag in one plain page file, so rename/icon/move/reorder/tag/date/task edits share one conditional page write; definitions remain separate | Programmatic | Sync engine | Every page file |
| `core/page-tree.mjs` | Parent/child relation analysis: deterministic sibling order, cycle detection/effective-root break, missing/deleted-parent orphan issues without stored-link rewrite or cascade delete, descendant lookup | Programmatic | Sync session, test surface | Tree integrity |
| `core/merge.mjs` | Three-way line/page merge: different lines and tag/link set additions merge, independent scalar metadata merges, same-line/title/date/icon/color/parent/order/tab/task/reminder/repeat and delete-vs-any-content-or-metadata edit conflict visibly | Programmatic | Sync engine | Offline edits, delete-vs-edit |
| `core/deletion-log.mjs` | Pure cleanup eligibility, pending operations, deactivate rule | Programmatic | Lifecycle | Permanent delete, restore, cleanup safety |
| `core/lifecycle.mjs` | Presence cards, fresh revision-stat deactivation check, numbered delete/restore operations allocated from trash names + sequence only (persisted sequence revision, never every operation content), known-operation presence acknowledgement without watermark re-read, parallel scoped card/operation/snapshot reads, snapshot from reviewed state without redundant refresh, guarded cleanup with parallel conditional deletes and one pages/trash batch absence verify | Programmatic | Settings foundation, all surfaces | Devices, deletion log, snapshots, deactivation |
| `core/sync-engine.mjs` | Scoped delta Pull returning index revisions and delete/restore/newly-absent lifecycle signals only; ordinary remote edits carry no lifecycle signal; Push reuses the Pull index revision when it equals the exact base and reuses the exact held remote entry Pull already fetched for merge/conflict detection (conditional If-Match write guards races, mismatch re-reviews and merges/conflicts); never-synced local pages are pending upload, not held | Programmatic | Sync session, all surfaces | Every synced page, returning devices |
| `core/mirror.mjs` | One-way backup mirror from reference store to target, known folders only | Programmatic | Settings > Dropbox | Backup copy only; never sync decisions |
| `data/memory-store.mjs` | Provider contract reference store for tests | Programmatic | Tests | Test fidelity to OneDrive contract |
| `tools/check.mjs` | Publish gate: registry, import direction, secret scan, English-only | CLI | CI | Every change |
| `tests/sync.test.mjs` | Sync foundation tests, synthetic data | CLI | CI | Sync core |
| `data/provider-contract.mjs` | Provider contract incl. conditional remove, revision-mismatch error | Programmatic | Every store, sync engine, lifecycle | All synced files |
| `data/microsoft-auth.mjs` | Microsoft PKCE sign-in, token renewal, scope check | Programmatic | Sign-in surface, Graph client | OneDrive session |
| `data/graph-client.mjs` | Graph requests: 6s per-request timeout, refresh, bounded retry only for idempotent reads and identical conditional PUTs (never POST/DELETE allocation or remove), Retry-After, error detail, per-attempt reason/method/status/duration/outcome ledger retained on failure | Programmatic | OneDrive store | Every Graph call |
| `data/onedrive-store.mjs` | OneDrive app-folder store, persisted known folder IDs with stale-cache recovery, scoped children index and stat, content-only reads from a fresh listing, paths restricted to organized pages/tags/media/records/devices/trash/backups/cloud-files folders, known item-id conditional writes and create-only upload sessions without resolve listing (conflictBehavior=fail guards existence), small-edit conditional PUT fast path, QuickXorHash/SHA-1 verified writes (sha256Hash unsupported), named hash-absent read-back, conditional deletes | Programmatic | Sync engine, lifecycle, settings | All cloud files |
| `data/dropbox-auth.mjs` | Dropbox PKCE sign-in preparation; setup-required until public app key is configured | Programmatic | Settings > Dropbox | Dropbox mirror session |
| `data/dropbox-store.mjs` | Dropbox app-folder store, scoped listing, conditional verified writes/deletes | Programmatic | Mirror | Backup mirror files |
| `features/pages/page-library.mjs` | Page titles, previews, visible-page selection, new page IDs | Programmatic | Sync test surface | Page list |
| `features/pages/sync-session.mjs` | Multi-page local-first sync session, full request-audit budgets (Graph ledger; direct upload PUTs named separately): no-change 1; remote edit/tag/date 2; word/full-line/tag/date/rename/icon/move/reorder Push 3; remote relation Pull 2; cycle/missing/deleted-parent move held before write; warm create 3+1 direct; different-line merge 4; same-line/delete-vs-edit detection 3 and ordinary resolution 1 PUT inside fresh active window; warm delete/restore 6+1 direct (first delete 7+2 direct incl. sequence creation); remote delete/restore Pull 5; deactivated Push 2; returning cleaned-delete conflict 3 incl. changed-card refresh, explicit acceptance 3; measured ledger, named phases, failure state retained | Programmatic | Sync test surface, settings | Pages, conflicts, operations, presence |
| `features/pages/sync-status.mjs` | Single derived sync status for header pill, Home notice, and Diagnostics summary from activity (syncing/retrying/offline/failed) plus conflicts/held/dirty state | Programmatic | Sync test surface | Status consistency |
| `features/pages/sync-history.mjs` | Compact content-free recent-sync history (last 5): trigger (auto/manual/retry/online), time, outcome, total, pushed/fetched/held/conflicts, request-ledger summary; normalized on restore, no titles/ids/error text | Programmatic | Settings > Diagnostics | Sync evidence retention |
| `features/settings/settings-model.mjs` | Structured User/Login/Settings sections and one normalized persisted settings model; schema-1 stale 30s auto-sync default migrates to 2s unless explicitly chosen | Programmatic | Settings list | Device name, auto-sync, mirror behaviour |
| `ui/app.mjs` | Clear sync-test Home, top-right user connection menu, Settings left-tabs/right-content rendering/actions with snapshot/cleanup/device-active updates rendered from operation results instead of a second full refresh, bounded whole-sync auto-retry with next-attempt status and online resume, trigger-labelled sync attempts recorded into persisted recent-sync history under the latest detailed Diagnostics ledger | Title/Text plus compact Icon/Parent/Order relation test row + user menu + settings tabs | `index.html` | Sync testing and settings |
| `ui/sign-in.mjs` | Microsoft sign-in wiring, app-folder check, verified write check | Settings actions + status | `index.html` | Account and OneDrive connection |
| `ui/dropbox-redirect.mjs` | Dropbox redirect landing and code exchange | Redirect | `dropbox-redirect.html` | Dropbox mirror sign-in |
| `ui/redirect.mjs` | Microsoft redirect landing and code exchange | Redirect | `auth-redirect.html` | Sign-in completion |
| `theme/pixie-theme.css` | Single visual source: font, colors, icon size/stroke, spacing, radius, shadow, touch target, responsive mobile/laptop tokens; UI/Features/index hardcode no visual values (check-gated), manifest/icon colors must match Theme tokens | Stylesheet | Every surface | Whole appearance/shape readiness |
| `index.html` | Clear sync-test Home, user connection menu, Settings left tabs/right content; shape deferred | Browser | GitHub Pages, PWA shell | Sync testing and settings |
| `manifest.webmanifest` | Minimal installable PWA manifest | Browser | PWA surface | Installability |
| `service-worker.js` | Offline app-shell cache only; never provider data | Browser | PWA surface | Offline shell |
| `assets/pixie-icon.svg` | PIXIE PWA icon | Asset | Manifest, entry page | Install identity |
| `dropbox-redirect.html` | Registered Dropbox redirect page | Browser | Dropbox sign-in | Mirror sign-in completion |
| `auth-redirect.html` | Registered Microsoft redirect page | Browser | Microsoft sign-in | Sign-in completion |
| `tests/lifecycle.test.mjs` | Presence, cleanup, deactivation, concurrent append, returning-device tests | CLI | CI | Lifecycle safety |
| `tests/connect.test.mjs` | Sign-in, OneDrive adapter, persisted layout cache and scoped index request tests, synthetic data | CLI | CI | Connection phase |
| `tests/app.test.mjs` | Scoped delta sync, warm-Pull request count, presence heartbeat/name, watermark scope, responsive surface, settings model, mirror, Dropbox preparation, PWA shell tests | CLI | CI | Sync content and settings foundation |

## Consistency rules

- One definition per rule; a second copy is a bug.
- No silent overwrite, delete, or conflict choice. Ever.
- Dependencies point down only: Theme, UI, Features, Core, Data.
