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

PWA/web, single-file HTML, and Android are small adapters over the
one shared Core/Features/UI codebase — never forks, with no
duplicated logic or state. Current order: minimal PWA shell with
the sync test/settings foundation, then Android, then generated
local HTML after its Microsoft `file://` session design is proven.
Shape and full UI come after sync content and settings stabilize.
The core surface is one responsive source: Home stays clear with
test input lines and one notification/status line; the top-right
user icon shows OneDrive/Dropbox connection state and opens
Settings; Settings keeps tabs on the left and selected content on
the right. Laptop uses a wide layout, mobile a compact touch
layout, with Theme-owned breakpoints and no per-device logic fork.

## Storage direction

OneDrive is the single reference store, limited to the
application's own app folder with least-privilege permission and
organized folders (see `ONEDRIVE-LAYOUT.md`). Normal sync is scoped
delta work over known folders/IDs/paths and cached revisions; it
never searches all OneDrive or scans the whole app folder on every
update. Known folder IDs are cached on the device, presence
heartbeats are throttled, watermark accounting reads the sequence
plus trash names, and a warm no-change Pull touches only the
`pages/` index. Dropbox is a one-way backup mirror only, never a second
reference and never part of conflict/deletion decisions.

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
