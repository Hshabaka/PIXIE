# PIXIE — Architecture

Design horizon: **ten years** of safe, simple maintenance.
Simplicity first: easy entry, easy control, complexity behind one
explicit status line, and no silent failures.

## Layers

Dependencies point down only:

```text
Theme / Assets
      |
      UI
      |
   Features
      |
     Core
      |
     Data
```

- **Data** — durable plain-file records. The files are the truth;
  every index is derived and rebuildable. Format changes are
  versioned and never downgrade existing data.
- **Core** — model, store, events, journal, and the single-source
  rules. Core knows no UI, no features, and no surface, and never
  imports them. Core is built and proven first.
- **Features** — isolated folders registered centrally. A feature
  talks to core only. Deleting a feature is deleting its folder
  plus its registry line; nothing else may break.
- **UI** — one shared shell and view codebase. Views read the
  store and dispatch registered actions; they never mutate data
  directly and never talk to a storage provider.
- **Theme / Assets** — colors, icons, fonts, spacing, and sizes
  owned once as tokens. One shape, differing only in color
  degrees, across themes.

## Surfaces

Web, single-file HTML, and Android are small adapters over the
one shared codebase — never forks. A change reaches every agreed
surface in the same change.

## Storage direction

OneDrive is the single reference store, limited to the
application's own app folder with least-privilege permission and
organized folders (see `ONEDRIVE-LAYOUT.md`). No second provider
in the sync path; a future second provider is a backup mirror
only, never a second reference.

## Construction rules

- Build piece by piece. Each piece is registered in `SPEC.md`
  before it exists, built in its correct layer, reviewed line by
  line, and verified before the next piece starts.
- No copied code from any previous project. Behavior and shape
  may be recreated; every piece is written fresh in its correct
  place.
- Impact analysis before code: state in user terms what else
  changes, and ask first when a side effect affects the user.
- Tracking is total: `SPEC.md`, `CHANGELOG.md`, and
  `docs/DECISIONS.md` are updated in the same change, item by
  item, so any successor understands everything from the
  repository alone.
