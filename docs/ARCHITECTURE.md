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
- **Core** — model, page/tag/lifecycle rules, merge, and the
  single-source rules. Core knows no UI, no features, and no
  surface, and never imports them. Core is built and proven first.
- **Features** — isolated folders registered centrally in
  `app/registry.mjs`. A feature talks to Core only, never to a
  sibling feature; cross-feature ports are injected by the registry/
  composition root. Deleting a feature is deleting its folder plus
  its registry line; nothing else may break.
- **UI** — one shared shell and view codebase. Views receive
  feature facades from the composition root; they never mutate data
  directly and never import or talk to a storage provider or Core.
- **Composition (`app/`)** — the one wiring layer. It constructs
  providers, auth, mirror, and feature sessions and injects facades
  into UI. It holds no product rules of its own.
- **Theme / Assets** — colors, icons, fonts, spacing, and sizes
  owned once as tokens. One shape, differing only in color
  degrees, across themes.

## Surfaces

PWA/web, single-file HTML, and Android are small adapters over the
one shared Core/Features/UI codebase — never forks, with no
duplicated logic or state. Current order: PWA foundation, foundation
review, then shape (indented outliner primary, relationship graph
secondary, both later), and Android then generated local HTML last,
after the app itself. Hosting stays on free GitHub Pages (no custom
domain); the shared-origin trust boundary and account-binding
quarantine apply.
The core surface is one responsive source: Home is a clean
outline (quarter-circle elbow connectors, tag-colored row
dots, hollow selection circle right of each row, arrow beside
it, right-side tag/date/reminder/repeat metadata, centered
selected-row edit bar) with one notification/status line;
title/text/date/reminder edit only inside the focused page,
above its children. Outline parts are separate `ui/outline/`
components over `features/pages/outline-model.mjs`; icon
shapes live once in `ui/icons.mjs`; connector/dot/selection/
arrow/meta visuals are single Theme tokens. the top-right
user icon shows OneDrive/Dropbox connection state and opens
Settings; Settings keeps tabs on the left and selected content on
the right. Settings parts stay in their places: section registry
and persisted model in `features/settings/`, tab/status/control/
Deleted rendering in `ui/app/settings-render.mjs` (Tags panel in
`settings-tags-render.mjs`, Deleted list component in
`ui/settings/deleted-pages.mjs`), per-tab actions in
`ui/app/settings-*-actions.mjs` over the shared action runner,
input wiring in `settings-events.mjs`, tab icons in
`ui/icons.mjs`, and all Settings visuals in the one Settings
section of Theme. Status pills and switch labels derive from live
state at render; they are never hardcoded in `index.html`.
Advanced is one removable tab: removing it means its panel in
`index.html`, `settings-advanced-actions.mjs`, the Advanced
section row, and its named shared-service hooks (manual
snapshot/cleanup, app-folder/write checks in `app/sign-in.mjs`,
update check in `ui/app/update.mjs`, diagnostics/history in
`ui/app/status.mjs`, sync-delay input in `settings-events.mjs`). Laptop uses a wide layout, mobile a compact touch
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
reference and never part of conflict/deletion decisions. The weekly
snapshot runs Friday 09:00 local with catch-up; guarded cleanup runs
automatically after it; retention keeps the latest 4 weekly snapshots,
then one per month for 6 months, never deleting incomplete-deletion
coverage. A different Microsoft/Dropbox account quarantines local
state — no sync, mirror, automation, or erase — until an explicit
choice.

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

## The live graph's own parts

The Home graph keeps one responsibility per file. `features/graph/` holds the
data and the rules: `graph-edges` (nodes and the three edge kinds),
`graph-isolation` (what ISOLATE keeps), `graph-fit` (the frame), `graph-forces`
and `graph-sim` (the motion), `graph-root` (the anchor), `graph-tap` (what
counts as a tap on a real press), `graph-size` (when a canvas must be measured
again) and `graph-isolate-control` (the control's label and visibility).
`ui/graph/` holds the screen: `graph-view` mounts and remounts, `graph-canvas`
owns the mounted state, and `graph-draw`, `graph-hit`, `graph-input`,
`graph-keys`, `graph-loop`, `graph-surface` and `graph-snapshot` each do one
thing. A rule that a person can only discover by pressing is tested in
`tests/graph-interaction.test.mjs`, not in the harness that calls the parts
directly.
