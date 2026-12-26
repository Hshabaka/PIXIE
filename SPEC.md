# PIXIE — Spec Registry (living reference)

Every component is registered here before it exists in code.
`tools/check.mjs` compares registry vs code and blocks on a
source file missing from this registry or a reverse dependency.

## Registry

| Place | Function | Interaction | Appears in | Affects |
|---|---|---|---|---|
| `core/page.mjs` | Page record shape, serialize/parse, file path | Programmatic | Sync engine | Every page file |
| `core/merge.mjs` | Three-way line/page merge, conflict detection | Programmatic | Sync engine | Offline edits, delete-vs-edit |
| `core/deletion-log.mjs` | Pure cleanup eligibility, pending operations, deactivate rule | Programmatic | Lifecycle | Permanent delete, restore, cleanup safety |
| `core/lifecycle.mjs` | Presence cards, numbered operation files, operation watermark acknowledgement, proof snapshots, guarded cleanup | Programmatic | Proof surface, Settings > Sync (later) | Devices, deletion log, snapshots, deactivation |
| `core/sync-engine.mjs` | Cloud-review-before-upload push, pull, merge-or-conflict, absent-page guard | Programmatic | Proof surface, all surfaces (later) | Every synced page, returning devices |
| `data/memory-store.mjs` | Provider contract reference store for tests | Programmatic | Tests | Test fidelity to OneDrive contract |
| `tools/check.mjs` | Publish gate: registry, import direction, secret scan, English-only | CLI | CI | Every change |
| `tests/sync.test.mjs` | Sync foundation tests, synthetic data | CLI | CI | Sync core |
| `data/provider-contract.mjs` | Provider contract incl. conditional remove, revision-mismatch error | Programmatic | Every store, sync engine, lifecycle | All synced files |
| `data/microsoft-auth.mjs` | Microsoft PKCE sign-in, token renewal, scope check | Programmatic | Sign-in surface, Graph client | OneDrive session |
| `data/graph-client.mjs` | Graph requests: timeout, refresh, Retry-After, error detail | Programmatic | OneDrive store | Every Graph call |
| `data/onedrive-store.mjs` | OneDrive app-folder store, organized folders, verified writes and conditional deletes | Programmatic | Sync engine, lifecycle, sign-in surface | All cloud files |
| `ui/sign-in.mjs` | Sign-in, connect, and synthetic write-check surface | Buttons + status line | `index.html` | Connection proof |
| `ui/redirect.mjs` | Microsoft redirect landing and code exchange | Redirect | `auth-redirect.html` | Sign-in completion |
| `theme/pixie-theme.css` | Colors, fonts, sizes owned once | Stylesheet | Every surface | Whole appearance |
| `index.html` | Connection-phase entry page | Browser | GitHub Pages | Sign-in surface |
| `auth-redirect.html` | Registered Microsoft redirect page | Browser | Microsoft sign-in | Sign-in completion |
| `ui/proof.mjs` | Synthetic proof: returning-device review, presence, operations, snapshot, deactivate, cleanup | Buttons + text box + device list | `index.html` | Sync and lifecycle proof scenarios |
| `tests/lifecycle.test.mjs` | Presence, cleanup, deactivation, concurrent append, returning-device tests | CLI | CI | Lifecycle safety |
| `tests/connect.test.mjs` | Sign-in and OneDrive adapter tests, synthetic data | CLI | CI | Connection phase |

## Consistency rules

- One definition per rule; a second copy is a bug.
- No silent overwrite, delete, or conflict choice. Ever.
- Dependencies point down only: Theme, UI, Features, Core, Data.
