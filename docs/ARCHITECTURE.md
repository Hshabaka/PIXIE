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
  its registry line; nothing else may break. Feature models that
  UI renders from (page scope, nav model, settings/theme models,
  sync status/history) are pure: no DOM, no storage, no network.
- **UI** — one shared shell and view codebase. UI imports Features
  (pure models and feature facades such as the local-state
  `browserStorage` adapter) and UI components only; it never
  imports Core or Data, never calls fetch, and never touches
  `localStorage`/`sessionStorage` directly — the mitigation gate
  fails on each. Storage providers, auth, mirror, the account
  gate and the guarded operation runner reach UI only as ports
  injected by the composition root through `ctx`. UI never
  mutates stored records directly; it asks the session facade.
- **Composition (`app/`)** — the one wiring layer. It constructs
  providers, auth, mirror, and feature sessions and injects facades
  into UI. It holds no product rules of its own.
- **Theme / Assets** — colors, icons, fonts, spacing, and sizes
  owned once as tokens. One shape, differing only in color
  degrees, across themes. Colour/icon ids have one source
  (`core/visual-tokens.mjs`); `features/theme` re-exports them for
  UI pickers and derives the accent subset, and Theme holds one
  ramp value per accent/surface id that selectors and swatches
  read. Paper/Sepia redefine the accent ramp darker so accent
  text, icons and focus meet WCAG AA; `tools/theme-gate.mjs`
  proves every accent/surface pairing, that no token is unused,
  and that density/spacing/zoom reach layout.

## Composition and the shared ctx

Each composition root (lifecycle, sync engine, OneDrive store,
pages sync session, tag session, UI app) builds one mutable state
object and one shared `ctx`, then installs one responsibility
module per file in a fixed order. That order and every hidden
dependency are declared, not implied: each module carries a
`ctx-contract: requires=... install-requires=... provides=...`
line beside its install/helper entry, each root carries
`ctx-root: initial=... provides=...`, and
`tools/ctx-contracts.mjs` re-derives the truth from code —
drift, an undeclared ctx property, a duplicate provider (a wrap
that also requires the property is the one allowed override), or
an install-requires read before its provider is installed all
fail `npm run check`.

## Surfaces

PWA/web, single-file HTML, and Android are small adapters over the
one shared Core/Features/UI codebase — never forks, with no
duplicated logic or state. Current order: PWA foundation, foundation
review, then shape (indented outliner primary, relationship graph
secondary, both later), and Android then generated local HTML last,
after the app itself. Hosting stays on free GitHub Pages (no custom
domain); the shared-origin trust boundary and account-binding
quarantine apply.
The core surface is one responsive source. Navigation today is a
sidebar (Home, folders with child counts, Tasks/hashtags, account
row opening Settings; a drawer on mobile, foldable on wide
screens) plus a small bottom bar, over a Home line list and a
focused page view; the nav model is derived from live pages and
tag definitions (`features/pages/nav-model.mjs`, rendered by
`ui/app/nav-render.mjs`). The planned shape phase (indented
outliner primary, relationship graph secondary) is not shipped:
no outline/graph files exist yet. Icon shapes live once in
`ui/icons.mjs`; connector/dot/selection/arrow/meta visuals are
single Theme tokens. Settings is a popup with tabs on the left
and selected content on the right. Settings parts stay in their
places: section registry and persisted model in
`features/settings/`, tab/status/control/Deleted rendering in
`ui/app/settings-render.mjs` (Tags panel in
`settings-tags-render.mjs`, Theme panel in `theme-tab.mjs`,
Deleted list component in `ui/settings/deleted-pages.mjs`),
per-tab actions in `ui/app/settings-*-actions.mjs` over the
shared action runner, input wiring in `settings-events.mjs`, tab
icons in `ui/icons.mjs`, and all Settings visuals in the one
Settings section of Theme. The saved theme is applied by a
render-blocking module load in `index.html` before first paint,
so a light surface never flashes the dark default. Status pills
and switch labels derive from live state at render; they are
never hardcoded in `index.html`.
Advanced is one removable tab: removing it means its panel in
`index.html`, `settings-advanced-actions.mjs`, the Advanced
section row, and its named shared-service hooks (manual
snapshot/cleanup, app-folder/write checks in `app/sign-in.mjs`,
update check in `ui/app/update.mjs`, diagnostics/history in
`ui/app/status.mjs`, sync-delay input in `settings-events.mjs`).
Laptop uses a wide layout, mobile a compact touch layout, with
Theme-owned breakpoints and no per-device logic fork.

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
