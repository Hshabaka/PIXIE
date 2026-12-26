# PIXIE — Spec Registry (living reference)

Every component is registered here before it exists in code.
`tools/check.mjs` compares registry vs code and blocks on a
source file missing from this registry or a reverse dependency.

## Registry

| Place | Function | Interaction | Appears in | Affects |
|---|---|---|---|---|
| `core/page.mjs` | Page record shape, serialize/parse, file path | Programmatic | Sync engine | Every page file |
| `core/merge.mjs` | Three-way line/page merge, conflict detection | Programmatic | Sync engine | Offline edits, delete-vs-edit |
| `core/deletion-log.mjs` | Numbered delete/restore log, presence cards, cleanup rule, deactivate | Programmatic | Sync engine (later), Settings > Sync (later) | Permanent delete, restore, device list |
| `core/sync-engine.mjs` | Conditional-write push, pull, merge-or-conflict | Programmatic | All surfaces (later) | Every synced page |
| `data/memory-store.mjs` | Provider contract reference store for tests | Programmatic | Tests | Test fidelity to OneDrive contract |
| `tools/check.mjs` | Publish gate: registry, import direction, secret scan, English-only | CLI | CI | Every change |
| `tests/sync.test.mjs` | Sync foundation tests, synthetic data | CLI | CI | Sync core |

## Consistency rules

- One definition per rule; a second copy is a bug.
- No silent overwrite, delete, or conflict choice. Ever.
- Dependencies point down only: Theme, UI, Features, Core, Data.
