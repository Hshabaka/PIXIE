# Changelog

## 0.6.97 — 2027-01-02

- What: the full audit-fix release. Home/panels: one scope-visibility
  decision across Home/Folder/Hashtags/Hashtag/Tasks, scoped creation
  without jumping, legacy/emoji icons never crash rendering, rename
  and multi-tag picker lose nothing, mobile back, Settings preserves
  the open page, open-task counting with Mark done/Reopen, account
  avatar, visible sync status, delete Undo, working pin and folder
  collapse, keyboard opening, one responsive breakpoint, desktop
  three panes, editable page title, children under the page, search,
  and windowed lists at large counts. Tag-defined fields end to end:
  tag schema 2 field definitions in Settings, page schema 5
  fieldValues, generated page inputs, three-way merge and visible
  conflicts, values preserved when a field or tag is removed.
  Sync/data: cached absence re-proved fresh, future-field merge,
  large-upload final-fragment guard, monotonic watermark, weekly
  snapshot content verification, version-fence repairs, scoped pages
  delta index, debounced local persist, linear tag counting.
  Theme/architecture: Paper/Sepia accent contrast at WCAG AA with a
  theme gate, density/spacing/zoom reaching layout, no unused tokens
  or duplicated option lists, fake Icon set control removed, light
  flash prevented, browserStorage facade, declared ctx contracts
  with install-order gate, truthful registry/SPEC/docs, dead Dropbox
  duplicate removed, scoped waivers, PR claim-vs-diff checks,
  direct-push CI analysis, seeded check-gate tests.
- Why: the precise v0.6.96 audit reproduced list, loss, contrast,
  sync-accounting, scale and hidden-dependency defects; the owner
  ordered all of them fixed.
- Layer: Data, Core, Features, UI, Theme and enforcement, by owner
  decision recorded in docs/DECISIONS.md; each part stays in its
  registered layer and file responsibility.
- User impact: no silent loss in rename/tags/fields/merge; folders,
  tasks, search and three panes work as approved; large libraries
  stay bounded; ordinary sync budgets unchanged, 5000-page warm
  Pull index drops from 25 requests to 1 delta request.
- Tests/QA: regression tests for every reproduced defect; full
  verify and browser E2E at laptop, narrow-desktop, tablet, mobile
  and small-mobile on this head; CI on the PR and merge push.
- Evidence level: local unit, gate, simulator and browser evidence;
  live account/device confirmation remains for avatar initials and
  phone back behaviour. Graph remains unimplemented pending the
  owner's design verdict; snapshot content restore, Android and
  local HTML remain later recorded items.

## 0.6.96 — 2027-01-02

- What: the live line (`live-0.6.57`) becomes the official protected
  line by owner decision. CI now runs on pushes to `live-0.6.57` (the
  gate asserts the trigger), and the decision record supersedes the
  promotion-to-`main` plan. The old preview line is archived and
  closed, not merged forward.
- Why: two diverging lines meant the shipped code was not the guarded
  code; one official line removes the ambiguity.
- Layer: Docs and CI enforcement only; no app behaviour change.
- User impact: none visible; the same live build keeps shipping.
- Tests/QA: full verify and browser E2E on this head; CI on the PR
  and on the merge push to the live line.
- Evidence level: local unit, gate and browser evidence; GitHub CI,
  ruleset and Pages settings verified or handed to the owner where
  settings are owner-only.

## 0.6.95 — 2027-01-02

- What: four audit fixes. Typing in the opened page now saves on every
  input through the normal local persist and autosync path, preserving
  the title line; tapping a Home row actually opens its page, and using
  its tag picker no longer opens it behind the list. A nested folder is
  a valid navigation scope with its own children and title, and orphan
  or parent-cycle pages stay reachable as effective roots without
  rewriting stored parent links. The folder flag is registered in page
  schema 4 (schema 3 records carrying it as an extra parse unchanged)
  and merges three-way, including delete-versus-folder conflict. The
  live code line is promoted to `main` so branch protection and CI guard
  the shipped code; the superseded preview line stays on its branch.
- Why: the 0.6.94 audit found page writing was lost, nested folders
  bounced to Home, orphan pages vanished from navigation, the folder
  flag could drop silently in merge, and the shipped line was not the
  protected line.
- Layer: Core (page schema, merge), Features (nav model, page body),
  UI (home actions, home lines, page view, nav render), Docs.
- User impact: writing in a page is kept and synced; folders work at
  any depth; no live page is hidden by a missing parent; one official
  code line.
- Tests/QA: regression tests for body round-trip, nested folder scope,
  orphan/cycle reachability, and schema-4 folder merge; browser E2E
  types in the opened page, leaves, reopens, and verifies the uploaded
  lines at laptop, mobile and small-mobile.
- Evidence level: local unit, gate and browser evidence on this head;
  GitHub CI and merge evidence recorded in PR #98 and the promotion PR.

## 0.6.94 — 2027-01-02

- What: two batches in one version. First, the picker dropdown: the Settings
  drop lists open inside the popup's own box. The panel is as wide as its trigger or 176px, whichever is
  wider, clamped to the popup, so no label breaks per character; its height
  stops at the popup edge and the list scrolls inside it. The theme zoom row
  wraps and its range input can shrink, which removes the horizontal scrollbar
  the popup showed.
  Second, his phone review: a visible navigation toggle sits at the head of the
  work area on a phone and opens and closes the drawer, with the
  title still centred beside it; Settings is a split popup, the tab rail on the
  left and the content column on the right, on the phone and on a wide screen,
  so the panel is visible without scrolling past eight full-width tabs; on Home
  the input bar is the centred element and the list reads under it instead of
  the bar sitting at the bottom against the tab bar.
- Why: the two dropdown defects he saw on the live build, and his phone review
  of 0.6.93 (voice note 341005266).
- Layer: UI (ui/settings/picker.mjs, ui/app/nav-render.mjs, ui/app/elements.mjs,
  ui/app/static-icons.mjs, ui/icons.mjs, index.html), Theme (theme/pixie-theme.css).
- User impact: readable drop lists inside the popup; a phone can reach the
  sidebar; Settings reads at a glance; Home looks like a page with one centred
  input instead of a bar pinned to the bottom.
- Tests/QA: gate green (212 source files, layers clean); unit 298 pass; browser
  E2E green at laptop, mobile and small-mobile (133 checks each); captures at
  1280x800 and 390x844 for every fix.
- Evidence level: local unit, gate and browser evidence on this head.

## 0.6.93 — 2027-01-02

- What: the remaining seven items of the approved sheet. The collapsed rail is
  fixed (56px: pin and collapse side by side inside the rail, one centred icon
  axis, the hashtag dots and the Account avatar pinned at the bottom). Settings
  opens as a popup from the Account row with the eight tabs inside, a close
  button, Escape and outside-click; the Settings page and the bottom back bar
  are removed with their code. The new nav parts read theme tokens in every
  surface (light included) and the theme drop lists draw their colour swatches.
  The hashtag and Tasks pages carry a fixed, view-only header with no input
  bar. The sidebar's add-folder creates a real folder, pages list under their
  folder, and the pin is saved on the device. Tapping a page opens a clean
  writing view: page name, created date under it, its tags under the name.
- Why: the owner's remaining notes on the shell and navigation, approved as
  the proposal sheets (message 340142897).
- Layer: UI (index.html, ui/app, ui/nav, ui/home, ui/settings), Theme,
  Features (nav-model folder rule).
- User impact: one popup for Settings, a working folded rail, theme-driven nav
  in light mode, read-only hashtag and task pages, folders that can be added,
  and a page that opens to write in.
- Tests/QA: gate green; unit suite green; browser E2E green at laptop, mobile
  and small-mobile.
- Evidence level: local unit, gate and browser evidence on this head.

## 0.6.92 — 2027-01-02

- What: the shell loses its two chrome buttons. The panel glyph at the top
  left and the user avatar at the top right are gone with their code: the
  elements and their icon slots, the Settings opener handler and its focus
  return, the provider dots that lived inside the user button, the icon set
  entries only they used, and the Theme rules for the header buttons, the
  header actions row and the dots. Settings is reached from the sidebar's
  Account row, the way in on a phone is the list title (a real button now,
  labelled Open navigation), and the sidebar keeps its own pin and collapse
  controls.
- Why: the account lives in the sidebar foot, so two shell buttons above it
  were leftover chrome he marked red on the live build.
- What: the sidebar scrollbar is redesigned. It is 5px wide, has no track, and
  its thumb is transparent at rest; it takes the theme's scroll colour while the
  list is hovered or holds focus. Three tokens (size, thumb, hover thumb) carry
  it for the dark, slate and paper surfaces. Standard scrollbar properties carry
  it (thin, transparent at rest, coloured on hover or focus) and WebKit
  pseudo-element rules cover engines that lack them.
- Layer: Theme (scrollbar tokens and rules only).
- Affects: index.html, ui/app.mjs, ui/app/elements.mjs,
  ui/app/static-icons.mjs (renamed from user-dots.mjs, which no longer owns
  dots), ui/app/app-state.mjs, ui/app/status.mjs, ui/app/nav-render.mjs,
  ui/app/sync/events.mjs, theme/pixie-theme.css, service-worker.js,
  package.json, app/app-version.mjs, tools/capture.mjs, tests/app.test.mjs,
  tests/home.test.mjs, tests/e2e/harness.mjs, tests/capture/harness.mjs,
  SPEC.md, CHANGELOG.md, docs/DECISIONS.md, docs/FUNCTION-REGISTRY.md,
  docs/contracts.json.
- User impact: a clean shell with nothing floating over the list; Settings and
  the drawer open from the sidebar and the list title instead of chrome.
- Tests/QA: gate green; unit suite green; browser E2E green at laptop, mobile
  and small-mobile.
- Evidence level: local unit, gate and browser evidence on this head.

## 0.6.91 — 2027-01-02

- What: the shell gains a navigation layer on top of the existing pages and
  tags. Home is a permanent root list with one input bar; a sidebar holds
  Home, folders (any page that holds other pages, with counts and a dots
  menu for rename, move and delete), the Tasks row with All hashtags, and
  every hashtag that already exists in Settings with its colour dot and
  count. Tapping a hashtag filters the list; tapping it in Tasks filters the
  tasks. A page dropped on a folder moves into it. Mobile gets a bottom bar
  with Hashtags, Notes and Tasks, a dot under the active mode and the active
  name in stretched caps, with the same sidebar as a drawer.
- What else: the page record carries editedAt, stamped on create, on any
  visible edit, and on delete (with its cascaded children), so the meta line
  under a page name ("Folder · edited 2h ago") is a real synced value rather
  than a paint-time guess. The Home list, navigation column and mobile drawer
  were rebuilt to the measured mockup values in a pixel-fidelity pass, and the
  tag colour token map is restored for dots, swatches, chips and pills.
- What else: every folder and page row in the sidebar has its own dots menu
  (rename, change a folder's icon, delete), the tree lists the pages inside
  each folder, and holding a row picks it up to be dropped into a folder,
  between rows, or on Home. A move is one page write (parentId plus an order
  between its new neighbours) through the normal sync, backup and delete path.
- Why: his approved layout - a permanent Home list, folders and hashtags in
  one column, hashtag filtering, tasks by hashtag, and a three mode bottom
  bar on the phone. Pages, folders and tags stay the existing synced
  records, so nothing bypasses the sync and backup path.
- Layer: Features (nav-model, page-scope), UI (sidebar, bottom bar, hashtag
  list, nav-render), Theme (navigation rules), index.html.
- Affects: features/pages/nav-model.mjs, features/pages/page-scope.mjs,
  ui/nav/sidebar.mjs, ui/nav/bottom-bar.mjs, ui/nav/hashtag-list.mjs,
  ui/app/nav-render.mjs, ui/app/home-render.mjs, ui/app.mjs,
  ui/app/app-state.mjs, ui/app/elements.mjs, ui/app/user-dots.mjs,
  features/pages/page-edit-stamp.mjs, features/pages/page-meta.mjs,
  features/pages/sync-session.mjs, core/page.mjs, ui/home/home-lines.mjs,
  features/pages/nav-model.mjs, ui/nav/sidebar.mjs, ui/app/nav-render.mjs,
  tests/edit-stamp.test.mjs, tests/e2e/harness.mjs,
  ui/icons.mjs, index.html, theme/pixie-theme.css, service-worker.js,
  package.json, app/app-version.mjs, SPEC.md, CHANGELOG.md, docs/DECISIONS.md,
  docs/FUNCTION-REGISTRY.md, docs/contracts.json.
- User impact: one place to see folders, hashtags and tasks; Home stays empty
  until a page is typed; every folder, page and hashtag is the same synced
  record as before.
- Tests/QA: gate green; unit suite green; browser E2E green at laptop, mobile
  and small-mobile.
- Evidence level: local unit, gate and browser evidence on this head.

## 0.6.90 — 2027-01-02

- What: the shell is edge to edge. No outer page padding, no app card border
  or radius, no band above the title; the page fills the screen and respects
  the device safe areas. The top bar is gone: the title is a small muted
  label, the user button is a plain icon with no circle frame, and panel
  headings (Theme, Account, ...) are small muted labels instead of big titles.
- Why: his markups - no top bar, no big title, no framed icon, and no dead
  space above the header or around the app card.
- Layer: Theme only (body, main, header, title and panel-head rules).
- Affects: theme/pixie-theme.css, package.json, app/app-version.mjs,
  service-worker.js, CHANGELOG.md, docs/DECISIONS.md, tests/app.test.mjs.
- User impact: the interface fills the screen with no outer gap; same
  controls and 44px touch targets.
- Tests/QA: gate green; unit suite green; browser E2E green at laptop, mobile
  and small-mobile.
- Evidence level: local unit, gate and browser evidence on this head.

## 0.6.89 — 2027-01-02

- What: the top bar is smaller - shorter header, smaller title, 44px user
  button with a 20px icon inside - and the user icon is now exactly centred in
  its circle. It sat 3px high because the icon's slot was a text box with a
  line-height; the slot is a centred grid now and the icon is a block.
- Why: his note - smaller user icon and top bar, and make sure the icon is in
  the middle of the circle.
- Layer: Theme only (header and icon-button rules, header icon token).
- Affects: theme/pixie-theme.css, package.json, app/app-version.mjs,
  service-worker.js, CHANGELOG.md, docs/DECISIONS.md, tests/app.test.mjs.
- User impact: a slimmer header and a centred user icon; the button keeps its
  44px touch target.
- Tests/QA: gate green; unit suite green; browser E2E green at laptop, mobile
  and small-mobile.
- Evidence level: local unit, gate and browser evidence on this head.

## 0.6.88 — 2027-01-02

- What: the same compact pass applied to every Settings tab (Account, Tags,
  Deleted pages, Sync & backup, Automation, Advanced, Diagnostics): smaller row
  padding and margins, tighter panel padding, no fixed panel height so a short
  tab no longer sits in a tall empty card, and a tighter footnote. Row padding
  stays a Theme token, so the Density choice still scales it.
- Why: his note after the compact Theme tab - apply the same treatment to all
  the Settings tabs.
- Layer: Theme only (Settings spacing tokens and rules).
- Affects: theme/pixie-theme.css, package.json, app/app-version.mjs,
  service-worker.js, CHANGELOG.md, docs/DECISIONS.md, tests/app.test.mjs.
- User impact: every Settings tab is shorter and tighter; controls and their
  44px touch targets are unchanged.
- Tests/QA: gate green; unit suite green; browser E2E green at laptop, mobile
  and small-mobile.
- Evidence level: local unit, gate and browser evidence on this head.

## 0.6.87 — 2027-01-02

- What: the Theme tab is compact. All eleven drop lists sit in one tight
  three-column grid (two columns on a phone) with a short label over each,
  the zoom slider and Reset share one row under them, and the section
  headings, helper lines and the footnote are gone. The icon fields share the
  same grid so the row is full.
- Why: his notes after using 0.6.86 - make every list compact, delete any
  extra writing, use the icon space smartly, and show before/after pictures.
- Layer: Theme (compact Theme tab styles) and UI markup (theme panel).
- Affects: index.html, theme/pixie-theme.css.
- User impact: the Theme card is about half its height; same controls, same
  44px touch targets, no prose.
- Tests/QA: gate green; unit suite green; browser E2E green at laptop, mobile
  and small-mobile.
- Evidence level: local unit, gate and browser evidence on this head.

## 0.6.86 — 2027-01-02

- What: the Theme tab is all drop lists now - accent, surface, font, text
  size, text weight, line spacing, corners, density, shadow, icon stroke and
  icon size - each with more choices (13 accents, 6 surfaces including a true
  black one, 6 fonts, and four steps on the size, weight, spacing, corners,
  density, shadow, stroke and icon-size lists). The switch tokens follow the
  accent and the surface, so every toggle in Settings changes with the theme.
- Why: his notes after using 0.6.85 - theme everywhere (the switches ignored
  it), a black background option, dropdowns instead of pill rows, more theme
  variables, and more options in each.
- Layer: Features (theme model), UI (theme tab, picker swatch), Theme
  (variants, switch tokens, density and radius tokens).
- Affects: features/theme/theme-model.mjs, ui/app/theme-tab.mjs,
  ui/settings/picker.mjs, ui/app/elements.mjs, index.html,
  theme/pixie-theme.css, service-worker.js, package.json,
  app/app-version.mjs, tests/theme.test.mjs, tests/e2e/harness.mjs,
  tests/app.test.mjs.
- User impact: one Theme tab of dropdowns, a Black surface, and switches that
  take the accent colour like the rest of the app.
- Tests/QA: gate green; unit suite green; browser E2E green at laptop, mobile
  and small-mobile.
- Evidence level: local unit, gate and browser evidence on this head.

## 0.6.85 — 2027-01-02

- What: a Theme tab in Settings, on this device only. Colour: six accent
  colours and three surfaces (Charcoal, Slate, Paper). Type: System, Serif or
  Mono font, and three text sizes. Zoom: a ladder from 85% to 120% that scales
  the whole app, type and controls together, with minus, a slider and plus.
  Icons: three stroke weights and three sizes; a second icon set is shown
  dimmed because it needs a second shape drawn for every icon. Reset theme
  returns every choice to the default.
- What: every variant is a data attribute on the root element that the Theme
  stylesheet keys off; the tab only sets attributes and stores the choice
  under its own device-local key, so it never enters the synced settings blob
  and each device keeps its own theme.
- Why: he asked for a Theme tab (colours, font, zoom, icon styles) and
  approved the mockups; per device was his answer to the sync question.
- Layer: Features (theme model), UI (theme tab, elements, app wiring), Theme
  (variant blocks, token scale), Settings section list.
- Affects: features/theme/theme-model.mjs, ui/app/theme-tab.mjs,
  ui/app.mjs, ui/app/elements.mjs, ui/app/app-state.mjs,
  ui/app/settings-render.mjs, features/settings/settings-model.mjs,
  index.html, theme/pixie-theme.css, service-worker.js, package.json,
  app/app-version.mjs, tests/theme.test.mjs, tests/e2e/harness.mjs.
- User impact: the app's look can be changed from Settings without a rebuild;
  theme settings stay on the device they were chosen on.
- Tests/QA: gate green; unit suite green; browser E2E green at laptop, mobile
  and small-mobile.
- Evidence level: local unit, gate and browser evidence on this head.

## 0.6.84 — 2027-01-02

- What: the Tags card is compact, and the space it has is used. The header, the
  field and section labels and the two flag rows lose most of their vertical
  padding and the two appearance fields sit closer together. Task and Personal
  share one row - name, switch, name, switch - with no explanation lines under
  them. The Preview block is gone: the header chip already shows the tag's
  colour and name, so the row that repeated it had nothing left to say. The
  card's bottom is one zone: Save and Delete at the left, the folded "Tag
  rules" summary at the right, and the rules open as a small sheet under that
  row so nothing above it moves. An empty status line takes no room.
- Why: his notes on the published card - compact it, bring the lines and the
  buttons down, drop the two explanation lines, put Task and Personal on one
  line, and lift the rules row up beside the buttons.
- Layer: Theme, UI markup and the Tags render.
- Affects: index.html, theme/pixie-theme.css, ui/app/settings-tags-render.mjs,
  ui/app/tag-actions.mjs, ui/app/elements.mjs, and the version line in
  package.json, app/app-version.mjs, service-worker.js (shell cache),
  docs/contracts.json, tests/app.test.mjs.
- User impact: the same card in about half the height, with the actions and the
  rules where the eye expects them. No control changed size: every field and
  switch keeps its 44px touch target.
- Tests/QA: gate green; unit suite green; browser E2E green at laptop, mobile
  and small-mobile.
- Evidence level: local unit, gate and browser evidence on this head.

## 0.6.83 — 2027-01-02

- What: the Tags card in Settings is rebuilt to the design he approved. The card
  opens with the tag's own chip (its colour and name) and the page count, then
  reads in groups: the tag selector, the preview, the name, Appearance with the
  icon and the colour side by side, and "What this tag means" with two rows.
  Save changes is the filled button and Delete tag the quiet one. The status
  line and the standing rules are now one small grey foot: the status stays
  visible at footnote size, the rules fold behind a "Tag rules" summary.
- What: a tag definition gains two flags, Task and Personal, each a switch on
  that card. They are properties of the tag, not of a page: every page carrying
  the tag carries the meaning. A record written before the flags existed reads
  as neither, and the definition merge treats a flag edit like a name edit - one
  side changing it wins, and the flags never raise a false conflict because a
  flag is one bit.
- What: features/tags/tag-flags.mjs answers the filter question the flags exist
  for: which live pages match a chosen flag, or both together. Asking for both
  means the page carries a task tag and a personal tag, whether that is one tag
  or two. The count beside each switch is the same question asked once. No
  filter surface is drawn yet: this is the rule a filter will call.
- Why: his note on the Tags card (helper text smaller and tucked away, the card
  more professional) and his two flags, Task and Personal, filterable alone or
  together.
- Layer: Features (tag flags), UI (the card), Theme (the card's look).
- Affects: index.html, theme/pixie-theme.css, ui/app/settings-tags-render.mjs,
  ui/app/tag-actions.mjs, ui/app/elements.mjs, core/tag.mjs,
  features/tags/tag-flags.mjs, service-worker.js (SHELL), SPEC.md,
  docs/FUNCTION-REGISTRY.md, docs/contracts.json, tests.
- One test repaired, not changed in meaning: tests/lifecycle.test.mjs anchored
  the weekly-snapshot window to a fixed 2026-12-25, so once real time moved past
  that week the second run made a second snapshot and the test failed on a
  correct build. The anchor is now one hour before the run, which keeps the
  window and the assertion about a duplicated week intact.
- User impact: the Tags card reads cleaner and shorter, and a tag can now say it
  is a task tag and/or a personal tag. Nothing else on the screen changed and no
  existing tag behaves differently.
- Tests/QA: gate green with 196 registered source files, layers clean; 276 unit
  tests pass; browser E2E green at laptop, mobile and small-mobile.
- Evidence level: local unit, gate and browser evidence on this head.

## 0.6.82 — 2026-12-29

- What: the last file that both drew something and controlled something is
  split, on his yes. ui/app/status.mjs (219 -> 128) now only says what the app
  says about a sync: the derived status, the diagnostics line, the Recent-syncs
  history, and the view chrome that carries them. The attempt itself moved to
  the new ui/app/sync/attempt.mjs: the single-flight guard with its generation,
  the queued work drained after an attempt, and the retry timer with its
  backoff. Nothing draws in the new file and nothing in status.mjs starts or
  schedules work.
- Why: his rule - no file both draws how something looks and controls sign-in,
  sync or storage. This was the one remaining file where a look and a control
  shared a file.
- Layer: both files are UI; the new file imports Features only, and ui/app.mjs
  installs it right after status.
- Affects: ui/app/status.mjs, ui/app/sync/attempt.mjs, ui/app.mjs,
  service-worker.js (SHELL), SPEC.md, docs/FUNCTION-REGISTRY.md,
  docs/contracts.json. Behaviour is unchanged: the same guard, the same queue
  order, the same backoff delays, and the retry countdown still repaints the
  status through ctx.renderSyncState.
- One test adjusted: tests/mitigation-gate.test.mjs padded ui/app/status.mjs
  with 300 filler lines to trip the 450-line ceiling; the file is now shorter,
  so the padding is 600. The gate's ceiling itself is unchanged.
- User impact: none visible. Sync behaves exactly as before.
- Tests/QA: check green with 194 registered source files, layers clean;
  265 unit tests pass; browser E2E 105 checks green at laptop, mobile and
  small-mobile on this head.
- Evidence level: local unit, gate and browser evidence on this head; nothing
  published, live stays 0.6.65.

## 0.6.81 — 2026-12-29

- What: two files still mixed how something looks with what it does, which is
  the mix his rule forbids. Fixed by moving the drawing, not by splitting jobs.
  ui/app/settings-actions.mjs (203 -> 128) no longer builds device rows; the
  row markup and the synced-ago label moved to ui/app/settings-render.mjs,
  which is the file that already owns how Settings looks and already set the
  device buttons' state. The action runner now only runs operations.
  ui/app/persistence.mjs (166 -> 132) no longer draws the restore notice or
  the account-quarantine banner; both moved to ui/app/home-render.mjs, the
  file that draws the screen those notices sit on. Persistence now only
  persists, restores and runs guarded operations.
- Why: one job per file. A storage file that also draws, and an action file
  that also draws, cannot answer "what does this file do" in one line.
- Affects: ui/app/settings-render.mjs, ui/app/settings-actions.mjs,
  ui/app/home-render.mjs, ui/app/persistence.mjs, docs/SPEC.md,
  docs/FUNCTION-REGISTRY.md, docs/contracts.json.
- Layer: all four files stay in the UI layer; nothing moved across a layer.
- User impact: none visible. Settings and Home look and behave exactly as
  before; only which file the code lives in changed.
- Tests/QA: check green with 193 registered source files, layers clean;
  265 unit tests pass; browser E2E 105 checks green at laptop, mobile and
  small-mobile on this head.
- Evidence level: local unit, gate and browser evidence on this head; nothing
  published, live stays 0.6.65.

## 0.6.80 — 2026-12-29

- What: the split work re-reviewed against his rule - one job per file, one
  layer per file, size a target and never a reason to fragment one job. Five
  files that had been cut only to fit 100 lines are whole again:
  data/graph-client.mjs 88 -> 297 (token acquisition, request policy, the
  ledger record, the error shapes and one attempt are one job: the Graph
  client); features/pages/sync-session.mjs 88 -> 222 (page operations, state
  export/import, the status view, the wiring and the install order are the
  session, not five jobs); ui/app/sync/run.mjs 99 -> 249 (the sync entry
  point with its guards, chosen push, resolve and after-sync);
  ui/app/settings-render.mjs 97 -> 169 (the settings surface with its tab
  strip, automation line and lazy refreshes); ui/app/settings-actions.mjs
  44 -> 202 (the settings action runners with the device rows).
  Also merged back: features/pages/sync/push-depth.mjs and push-result.mjs
  into push-dirty and push-one; data/graph/ledger.mjs and http-error.mjs into
  graph-client; data/oauth/token-store.mjs into auth-common.
- Kept as separate jobs, because they are different questions: provider
  errors, paths, error bodies, sanitizing and limits; the OAuth token
  request, renewal and redirect flow; the Dropbox transport, listing and the
  read and write halves; the OneDrive chunk loop and the write proof; the
  cleanup round's inputs, eligibility and removals; the push decision path
  and the dirty-page order; the app element map, the UI state and the ctx.
- Why: he said 100 lines is not a requirement, one job per file is, and no
  job may be spread over five files to hit a number. The report per file says
  each file's one job.
- Layer: no file changed layer; check green on the layer direction.
- User impact: none. Nothing was published and no behaviour changed: the same
  265 unit tests and 105 browser checks pass on the same code, now grouped by
  job rather than by line count.
- Binding rule recorded: AGENTS.md, section "How code is divided", carries his
  five points - read the rules and the function registry first, one job per
  file, one layer per file, size is a target and one job is never fragmented
  for it, and every change names what it depends on and affects.
- Tests/QA: 265 unit tests pass; check green with 193 registered source files;
  browser E2E 105 checks green at laptop, mobile and small-mobile.
- Evidence level: local unit and gate evidence on this head; browser E2E re-run
  on the pushed head.

## 0.6.79 — 2026-12-29

- What: data/onedrive/upload.mjs 193 -> 52, split by responsibility, no
  behaviour change.
  data/onedrive/upload-chunks.mjs (94) owns the chunk loop: the progress
  callback, the final-chunk guard, the bounded per-chunk timeout, the retry
  ladder and the resume through the session status.
  data/onedrive/upload-verify.mjs (70) owns the write proof: the local digest,
  Microsoft's returned QuickXorHash or SHA-1, and the read-back fallback when
  no usable hash comes back.
  upload.mjs keeps the upload address guard, the status probe and the install.
- Why: the split rule applied to the resumable upload path.
- Layer: Data (OneDrive). No import path changed for callers.
- User impact: none visible. A large upload, a resumed upload and a lost
  final-chunk response behave exactly as before - the contract tests that drive
  all three pass unchanged.
- Tests/QA: 265 unit tests pass; check green with 217 registered source files;
  browser E2E 105 checks green at laptop, mobile and small-mobile.
- Size against live 0.6.65: two new modules, no file removed, no public import
  changed.
- Evidence level: local unit and gate evidence on this head; browser E2E re-run
  on the pushed head.
- Tried and reverted: moving the upload address guard and the status probe into
  their own module too. The contract test showed the resumed-session case then
  allocated a second upload session, so that extraction was reverted rather
  than shipped with a subtle change in the upload path. It stays in upload.mjs
  until it gets its own pass.

## 0.6.78 — 2026-12-29

- What: the Graph client and the sync session taken to their seams, no
  behaviour change.
  data/graph-client.mjs 231 -> 88: graph/policy.mjs (34) owns the three
  request policies - trusted URL, which requests may be replayed, and the
  backoff; graph/ledger.mjs (27) owns the ledger entry and its cap;
  graph/http-error.mjs (38) owns the error shapes for a failed response, a
  transport failure and a timeout; graph/attempt.mjs (90) owns one bounded
  attempt. graph-client keeps the token source, the retry loop and the client.
  features/pages/sync-session.mjs 222 -> 88: sync/page-ops.mjs (42) owns the
  page operations; sync/state-io.mjs (50) owns export and import;
  sync/status-view.mjs (40) owns what the UI and the tests read;
  sync/wiring.mjs (28) owns the tag session and the measured wrappers;
  sync/modules.mjs (30) owns which modules install and in what order.
  sync-session keeps the options, the state, the ctx and the facade.
- Why: the split rule applied to the two files that carry the Graph wire and
  the session surface.
- Layer: Data (Graph) and Features (pages/sync). No import path changed.
- User impact: none visible. Requests, retries, the ledger, the tag session and
  every session method behave as before.
- Tests/QA: 265 unit tests pass; check green with 215 registered source files;
  browser E2E 105 checks green at laptop, mobile and small-mobile.
- Size against live 0.6.65: nine new modules, no file removed, no public import
  changed.
- Evidence level: local unit and gate evidence on this head; browser E2E re-run
  on the pushed head.

## 0.6.77 — 2026-12-29

- What: ui/app/sync/run.mjs 249 -> 99, split by responsibility, no behaviour
  change.
  ui/app/sync/entry.mjs (9) decides whether a sync may start, may only be
  queued, or cannot run.
  ui/app/sync/push-selected.mjs (75) owns pushing the page the user chose.
  ui/app/sync/resolve.mjs (68) owns resolving a held page, queued behind a
  running attempt instead of overlapping it.
  ui/app/sync/after-sync.mjs (42) owns what a finished sync still owes - the
  device name, the pending tag and acknowledgement follow-ups, and when the
  next auto sync is due.
  run.mjs keeps syncNow: the guards it applies, the guarded run, and the two
  record paths.
- Why: the split rule applied to the sync entry point, where the coalescing and
  the follow-ups were interleaved in one function.
- Layer: UI (app/sync). No import path changed for callers.
- User impact: none visible. Manual and automatic sync, the queued follow-up,
  the retry and the history entry behave as before.
- Tests/QA: 265 unit tests pass; check green with 206 registered source files;
  browser E2E 105 checks green at laptop, mobile and small-mobile.
- Size against live 0.6.65: four new modules, no file removed, no public
  import changed.
- Evidence level: local unit and gate evidence on this head; browser E2E re-run
  on the pushed head.

## 0.6.76 — 2026-12-29

- What: the two largest data files taken to their seams, no behaviour change.
  data/auth-common.mjs 262 -> 82: data/oauth/token-store.mjs (18) owns where
  tokens live and when they are fresh; token-request.mjs (92) owns the one
  token POST both providers use and the checks that keep a stale renewal from
  relabelling a newer session; renew.mjs (73) owns the shared renewal, the
  lock manager and the single flight; redirect-flow.mjs (60) owns sign-in start
  and the redirect that comes back. auth-common keeps the epoch, the
  generation, sign-out and the public surface, under the same exported names.
  data/dropbox-store.mjs 253 -> 82: dropbox/listing.mjs (71) owns metadata,
  layout creation and the folder listings; dropbox/objects.mjs (85) owns the
  read side with its revision and stability guards; dropbox/objects-write.mjs
  (99) owns upload, write and remove with their read-back proofs. The mirror's
  own recursive listing stays in dropbox-store.mjs, because the M08 tripwire
  names that file as its only allowed home - I did not widen a mitigation rule
  to fit a refactor.
- Why: the split rule applied to the two files that carry sign-in and Dropbox
  I/O, with the epoch and generation passed as accessors so a stale renewal
  still cannot resurrect a newer session.
- Layer: Data (OAuth, Dropbox). No import path changed for callers.
- User impact: none visible. Sign-in, silent renewal, sign-out, reads, writes
  and deletes behave as before.
- Tests/QA: 265 unit tests pass; check green with 202 registered source files;
  browser E2E 105 checks green at laptop, mobile and small-mobile.
- Size against live 0.6.65: seven new modules, no file removed, no public
  import changed.
- Evidence level: local unit and gate evidence on this head; browser E2E re-run
  on the pushed head.

## 0.6.75 — 2026-12-29

- What: core/lifecycle/cleanup.mjs 258 -> 88, split by responsibility with no
  behaviour change.
  core/lifecycle/cleanup-inputs.mjs (70) owns the fresh reads one round needs -
  operation index, presence cards, verified snapshot coverage - overlapped, the
  speculative pages index that only starts when removal is possible, the marker
  cache seeding from pages this session already synced, and the derived ledger
  numbers and blockers.
  core/lifecycle/cleanup-eligibility.mjs (82) owns which operation records may
  go this round and which markers are safe to remove, proved against the
  eligible operation bodies.
  core/lifecycle/cleanup-removals.mjs (81) owns the removal engine: a bounded
  parallel delete pass, one scoped index that proves it landed, and the
  marker-then-operation order that makes a failed round converge next time.
  cleanup.mjs keeps the round: full or partial, the early returns, and the
  result it reports.
- Why: the split rule applied to the file that decides final deletion, where
  the ordering guarantees had to move with their own comments rather than be
  spread across one long function.
- Layer: Core (lifecycle). No import path changed for callers.
- User impact: none visible. The same deletes happen in the same order with the
  same verification and the same partial-failure reporting.
- Tests/QA: 265 unit tests pass; check green with 195 registered source files;
  browser E2E 105 checks green at laptop, mobile and small-mobile.
- Size against live 0.6.65: three new modules, no file removed, no public
  import changed.
- Evidence level: local unit and gate evidence on this head; browser E2E re-run
  on the pushed head.

## 0.6.74 — 2026-12-29

- What: ui/app.mjs 219 -> 96 and ui/app/settings-render.mjs 169 -> 97, split
  by responsibility.
  ui/app.mjs: elements.mjs (31) owns every element id and the lookup that
  collects them; user-dots.mjs (24) owns the chrome painted once - the provider
  dots and the two static icons; app-state.mjs (77) owns the one mutable UI
  state object; app-context.mjs (24) owns the ctx shape and the session it
  carries. app.mjs keeps the installs and the startup.
  settings-render.mjs: settings/tabs.mjs (46) owns the tab strip with its aria
  wiring and roving focus; settings/automation-status.mjs (22) owns the
  automation line as a pure function of the state handed to it;
  settings/lazy-refresh.mjs (20) owns the once-per-visit tag and device
  refreshes. settings-render.mjs keeps the control state and the Deleted list.
- Why: the split rule (one job per file, 40-100 lines) applied as a whole.
  Every new module takes what it needs as a parameter.
- Layer: UI (app shell). No import path changed for callers.
- User impact: none visible. The tab strip, the automation line, the lazy
  refreshes and the startup path behave as before.
- Tests/QA: 265 unit tests pass; check green with 192 registered source files;
  browser E2E 105 checks green at laptop, mobile and small-mobile.
- Size against live 0.6.65: seven new modules, no file removed, no public
  import changed.
- Evidence level: local unit and gate evidence on this head; browser E2E re-run
  on the pushed head.
- Not done in this version: core/lifecycle/cleanup.mjs (258) is still over
  budget. Its one function decides eligibility, blockers, marker removal and
  removals over a shared ledger, and every stage needs the same fifteen derived
  values; splitting it means re-threading those through a plan object, which is
  a behaviour-adjacent change I am not doing unreviewed at the end of a batch.
  It is next, on its own.

## 0.6.73 — 2026-12-29

- What: two more files taken to their seams, no behaviour change.
  ui/app/settings/actions.mjs (112) split into ui/app/settings/action.mjs (29,
  the plain settings action) and ui/app/settings/lifecycle-action.mjs (85, the
  lifecycle action with its status line, history entry and retry rules), with
  actions.mjs left as the four-line import path so no caller changed.
  features/pages/sync/push.mjs (227) split into features/pages/sync/push-one.mjs
  (91, the decision path for one page push: guards, layout, base resolution,
  review, write, finish), features/pages/sync/push-dirty.mjs (84, every dirty
  page in parent-first order with bounded parallelism), push-depth.mjs (26, how
  deep a page sits in the local tree) and push-result.mjs (14, the one result
  envelope every branch returns). push.mjs keeps the install and pushPageInner
  at 38 lines.
- Why: the split rule (one job per file, 40-100 lines) applied as a whole.
  Every module takes ctx and S explicitly; nothing is captured from the
  installing closure.
- Layer: UI (app/settings) and Features (pages/sync). No import path changed.
- User impact: none visible. Push order, the held-child rule, the result fields
  and the Settings status lines are what they were.
- Tests/QA: 265 unit tests pass; check green with 183 registered source files;
  browser E2E 105 checks green at laptop, mobile and small-mobile.
- Size against live 0.6.65: six new modules, no file removed, no public import
  changed.
- Evidence level: local unit and gate evidence on this head; browser E2E re-run
  on the pushed head.

## 0.6.72 — 2026-12-29

- What: ui/app/settings-actions.mjs 202 -> 44, split by responsibility:
  ui/app/settings/device-rows.mjs (67) owns the device list - one row per
  registered device with its state, its sync time and its actions, built from
  the container, the cards and this device's id passed in;
  ui/app/settings/actions.mjs (112) owns the two action runners - a plain
  settings action and a lifecycle action with its own status line - each
  reading ctx.state, ctx.el, ctx.session, ctx.isSignedIn and ctx.describe from
  the ctx it is given. What is left in settings-actions.mjs is the install and
  the device refresh, and it still exports syncedLabel so no caller changed.
- Why: the split rule (one job per file, 40-100 lines) applied as a whole,
  not as a token extraction.
- Layer: UI (app/settings). No import path changed for callers.
- User impact: none visible. The device rows, the queued-operation line and
  the snapshot/cleanup status text are what they were.
- Tests/QA: 265 unit tests pass; check green with 179 registered source
  files; browser E2E 105 checks green at laptop, mobile and small-mobile.
- Size against live 0.6.65: two new modules under ui/app/settings/, no file
  removed, no public import changed.
- Evidence level: local unit and gate evidence on this head; browser E2E
  re-run on the pushed head.

## 0.6.71 — 2026-12-29

- What: ui/app/status.mjs 221 -> 218. The diagnostics wording moved to
  ui/app/status/format.mjs: formatLedger (the request ledger line) and
  formatFailure (the failure report). Both are pure - the label, duration,
  phase, described error, ledger text, request count and the held/conflict/
  pending counts are passed in - so the sentences can be read without the
  DOM, the session or the timers.
- Why: the split rule and the word-by-word review, on a file that mixed
  wording with rendering.
- Layer: UI (app/status). No import path changed for callers.
- User impact: none visible. The diagnostics text on a failed sync is
  character-for-character what it was.
- Tests/QA: 265 unit tests pass; check green with 177 registered source
  files; browser E2E 105 checks green at laptop, mobile and small-mobile.
- Size against live 0.6.65: one new module under ui/app/status/, no file
  removed, no public import changed.
- Evidence level: local unit and gate evidence on this head; browser E2E
  re-run on the pushed head.

## 0.6.70 — 2026-12-29

- What: data/auth-common.mjs 266 -> 262. The pure half of the sign-in flow
  moved to data/oauth/flow.mjs: createPkce (verifier, S256 challenge, state)
  and pendingMatches (same state, within the ten-minute TTL, not stamped in
  the future beyond a minute of clock skew). handleRedirect and beginSignIn
  call them; the throwing, the storage writes and the epoch binding stay in
  auth-common.
- Why: the split rule, applied to the largest remaining file, and the part
  that can be reasoned about without a browser session.
- Layer: Data (OAuth). No import path changed for callers.
- User impact: none visible. Sign-in and the pending-state check behave
  exactly as before.
- Tests/QA: 265 unit tests pass; check green with 176 registered source
  files; browser E2E 105 checks green at laptop, mobile and small-mobile.
- Size against live 0.6.65: one new module under data/oauth/, no file
  removed, no public import changed.
- Evidence level: local unit and gate evidence on this head; browser E2E
  re-run on the pushed head.

## 0.6.69 — 2026-12-29

- What: data/graph-client.mjs 270 -> 231. Token acquisition moved to
  data/graph/token.mjs as createTokenSource({ auth, stats, now }): the single
  shared flight for parallel reads, the chaining of forced renewals behind an
  ordinary one, and the authMs counter. Same rules, same counter, no hidden
  capture - the auth port, the counters and the clock are passed in.
- Why: the closure refactor he asked for, applied to the Graph client.
- Layer: Data (Microsoft Graph). No import path changed for callers.
- User impact: none visible. Sign-in refresh during sync behaves exactly as
  before, including the overlapped-renewal case the old comment described.
- Tests/QA: 265 unit tests pass; check green with 175 registered source
  files; browser E2E 105 checks green at laptop, mobile and small-mobile.
- Size against live 0.6.65: one new module under data/graph/, no file
  removed, no public import changed.
- Evidence level: local unit and gate evidence on this head; browser E2E
  re-run on the pushed head.

## 0.6.68 — 2026-12-29

- What: data/dropbox-store.mjs 347 -> 253. The HTTP edge of the Dropbox store
  moved to data/dropbox/transport.mjs (createTransport): one bounded request
  with the 401 re-auth, the RPC helper, the single write queue and the bounded
  429/503 retry, plus the store's counters. Same timeout, same retry rules,
  same error contract.
- Why: the closure refactor he asked for - one job per file, state passed in
  explicitly instead of captured. The store file now owns only the provider
  contract; the network rules have one home.
- Layer: Data (Dropbox). No import path changed for callers.
- User impact: none visible. Sign-in refresh, retries and the mirror behave
  exactly as before; the same 265 tests and 105 browser checks prove it.
- Tests/QA: 265 unit tests pass; check green with 174 registered source
  files; browser E2E 105 checks green at laptop, mobile and small-mobile.
- Size against live 0.6.65: one new module under data/dropbox/, no file
  removed, no public import changed.
- Evidence level: local unit and gate evidence on this head; browser E2E
  re-run on the pushed head.

## 0.6.67 — 2026-12-29

- What: two more large files are split by job, with no behaviour change:
  features/pages/sync-session.mjs 251 -> 222 (sync/state-shape.mjs, the one
  mutable session state as createSessionState()) and data/onedrive/write.mjs
  245 -> 157 (onedrive/resumable.mjs, the large-file branch as
  createResumableUpload(ctx, S), same revision and digest guards, same
  upload-session reuse, same error contract).
- Why: the split rule we agreed (one job per file, roughly 40-100 lines) and
  the word-by-word review he asked for in Telegram 294039988.
- Layer: Features (pages/sync) and Data (OneDrive). No import path changed.
- User impact: none visible. A resumed large OneDrive upload and a resumed
  sync session behave exactly as before; the same 265 tests and 105 browser
  checks prove it.
- Tests/QA: 265 unit tests pass; check green with 173 registered source
  files; browser E2E 105 checks green at mobile and small-mobile.
- Size against live 0.6.65: two new modules, no file removed, no public
  import changed.
- Evidence level: local unit, gate and browser evidence on this head.

## 0.6.66 — 2026-12-29

- What: eight of the largest source files are split by job, with no behaviour
  change and no import left behind:
  data/dropbox-store.mjs 415 -> 347 (errors, paths, error-body extracted);
  data/graph-client.mjs 318 -> 270 (errors, limits, sanitize);
  features/local-state/local-state.mjs 302 -> 175 (equality, merge);
  data/auth-common.mjs 286 -> 266 (oauth/encoding, oauth/epoch, oauth/storage);
  core/merge.mjs 265 -> 143 (merge-diff);
  ui/app/sync/run.mjs 270 -> 249 (sync/report-text);
  features/account/account-binding.mjs 240 -> 183 (account/binding/constants,
  normalize, storage-error);
  ui/app/tag-actions.mjs 238 -> 182 (tags/tag-action).
  Each extracted module owns one job and keeps the header the repo requires.
- Why: the split rule we agreed (one job per file, roughly 40-100 lines) and
  the word-by-word review he asked for in Telegram 294039988.
- Layer: Data (Dropbox, Graph, OAuth) and Core (merge), plus the local-state
  feature. Every re-export keeps the old import paths working.
- User impact: none visible. Sync, sign-in, the mirror and page merging behave
  exactly as before; the same 265 tests and 105 browser checks prove it.
- Tests/QA: 265 unit tests pass; check green with 171 registered source
  files; browser E2E 105 checks green at laptop, mobile and small-mobile.
- Size against live 0.6.65: eighteen new modules under data/, features/ and
  ui/, no file removed, no public import changed.
- Evidence level: local unit, gate and browser evidence on this head.

## 0.6.65 — 2026-12-29

- What: the reviewed 0.6.64 tree, published under 0.6.65. Only the version
  strings changed (package.json, app/app-version.mjs, the service worker
  cache name, the test assertion). The number moved because origin/main
  carries a separate line, merged as 0.6.64, that this build must not be
  confused with.
- Why: the independent review cleared this tree; the version change keeps
  two different 0.6.64 builds from looking the same.
- Layer: version strings only (package.json, app/app-version.mjs,
  service-worker.js, tests/app.test.mjs).
- User impact: none beyond the version label; the app behaves as reviewed.
- Tests/QA: 265 unit tests pass; check green with 154 registered source
  files; browser E2E 105 checks green at laptop, mobile and small-mobile.
- Evidence level: gates re-run on the version-only tree before publishing.

## 0.6.64 — 2026-12-29

- What: the line's tag list closes for good. Closing it with its own button
  now clears which line it belonged to, so typing the next line no longer
  reopens it, and the list opens after the list is drawn, so the keyboard
  works and focus lands on an option instead of the page body.
- What: a successful sync of any kind ends the self-sync backoff. After a
  dead connection, tapping Sync now and getting through puts automatic sync
  straight back on the interval he set instead of leaving it waiting out the
  doubling.
- What: unreadable saved data is announced. If the copy on this device cannot
  be read, PIXIE starts fresh, keeps the old copy as a backup in the browser,
  and says so on Home with a Dismiss button, instead of showing empty pages
  with no explanation.
- What: blocked or full browser storage no longer blanks the app. The device
  id is kept in memory for that page and the app carries on.
- What: a tag can no longer raise a false conflict. The tag's revision and
  its text are read until they agree (three tries, then the newest reading),
  the way pages already work.
- What: "latest four weekly" snapshots now means one snapshot per ISO week
  for the last four weeks, so four snapshots taken on one day no longer push
  out the earlier weeks. Undated, malformed and incomplete-deletion coverage
  safeguards are unchanged.
- What: the Graph request timeout goes from 4 to 8 seconds, which clears a
  slow mobile page read while a single replay still bounds a stalled request
  under the stall that added the timeout.
- What: the memory store the tests use moved from data/ to tests/, and three
  sentences that were copied across files now have one definition each: the
  frame refusal, "malformed operation sequence", and "Permanently removed
  from OneDrive."
- What: dead code out. Ten exported functions nothing imported are now
  module-local (or gone), two unused date helpers are deleted, twenty-one
  ctx members that no file ever reads are no longer assigned, and
  tools/check.mjs gained a rule (M15) that fails on an exported function no
  file imports and its own file never calls, so the class stays closed.
- Why: the full code review of 0.6.63 he approved with Telegram 294025940.
- Layer: Features tags session and deletion log, UI persistence, Home list
  and picker, sync scheduling, data Graph client, tests, docs, index.html.
- User impact: no unexplained empty pages, a tag list that stays closed, sync
  that resumes on his interval after a manual recovery, and a snapshot
  history that keeps a snapshot from every week.
- What: the restore notice is wired (it was not in the element list, so it
  could never appear), its wording depends on whether a backup was actually
  kept, and a recovery that ends held also ends the self-sync backoff.
- Tests/QA: 265 unit tests pass; check green with 154 registered source
  files; browser E2E 105 checks green at laptop, mobile and small-mobile.
- Size against live 0.6.63: ui/ 137,480 -> 139,364 bytes, theme 27,538 ->
  27,436 bytes (mjs and css files).
- Evidence level: local unit, gate, and browser evidence on this head.

## 0.6.63 — 2026-12-29

- What: the left tabs carry only their icon and name, and the same word is
  gone from the top of each page, so no tab reads "Daily", "Automatic",
  "Test tools" or "Read only" twice.
- What: a disconnected device carries Delete beside Connect. Delete asks
  first, then removes the device's presence card from the account, so it
  leaves the list on every device. A device that signs in again after that
  registers as a new device; nothing blocks it. On a phone the two buttons
  sit under the device name instead of squeezing it.
- What: the tag icon list grows from 21 to 33, with shapes that read as tags
  (book, cart, mail, camera, music, home, money, food, idea, travel, call,
  health), and the colour list from 9 to 18. Violet was exactly the accent
  lavender (#a78bfa); it is now a real violet, and the new colours are
  distinct from each other.
- What: Sync & backup gains "Sync if the last sync is older than", a two-digit
  number (0-99) he types and a list for seconds or minutes. 0 turns it off;
  seconds start at 10 and the row says so. The check is armed for the time
  actually left until the last sync is old enough, so a 10 second setting
  syncs every 10 seconds rather than every 20. While the shared retry is
  pending the age check waits its turn instead of stacking on it, and each
  failed attempt doubles its own wait up to ten minutes, counted across
  retry entries and cleared only by a success, so a dead connection keeps
  backing off rather than retrying at one pace or stopping for good. It is
  a setting on that device and it is kept across restarts.
- What: a row action can no longer be squeezed into one letter per line: the
  action keeps its width and its text stays on one line, so "Run automation
  now" reads normally at tablet and unfolded-phone widths while a long Next
  run text wraps beside it.
- What: Next run and cleanup text name a device the way the device list does,
  never a raw device id. Delete stays off this device's own row, and the
  self-sync trigger shows as its own entry in Recent syncs rather than as a
  manual sync.
- What: every icon and colour the tag picker offers is a registered token,
  so saving any of them works; a test saves all 33 icons and 18 colours.
- Why: his notes of 2026-12-29 (Telegram 292504080, 292517921, 292533481,
  292535187, 292575584, 292718763).
- Layer: Features settings model and sync-status, Core lifecycle presence,
  UI settings modules, Theme, index.html, service-worker shell, tests, docs.
- User impact: every Settings tab is quieter, a stale device can be removed
  for good, tags have a real palette, and sync can keep itself fresh on a
  timer he sets.
- Tests/QA: 258 unit tests pass; check green with 151 registered source
  files; browser E2E 96 checks green at laptop, mobile and small-mobile
  widths.
- Size against live 0.6.62: ui/ 131,077 -> 137,480 bytes, theme 26,130 ->
  27,538 bytes (mjs and css files).
- Evidence level: local unit, gate, and browser evidence on this head.

## 0.6.62 — 2026-12-28

- What: Settings is rebuilt tab by tab as agreed. Account holds the device name
  (set once, then read-only behind a pencil), one Microsoft row and one Dropbox
  row with a single Log in / Log out button each, and a Quick actions row with
  Sync now and Mirror now. The protection row, the OneDrive row, and the
  separate Dropbox disconnect button are gone; connection state is two dots
  under the top-right user icon plus each row's live status line.
- What: one top bar for both views. It names the view (PIXIE on Home, Settings
  in Settings), keeps its divider on Home only, and the way back is a small
  bottom bar that Settings alone shows. The second heading block is gone from
  both views.
- What: the Device tab is removed. Device management is a block at the top of
  Advanced: one card, one compact line per device with Disconnect or Connect
  beside it, and Refresh list in the block header.
- What: Tags is one card with square drop lists for the tag, its icon, and its
  color, a live preview chip, Save changes, and Delete tag. The tag list offers
  a new definition as one more choice, so Create tag, Refresh tags, and the
  explainer rows are gone. Opening the tab refreshes definitions, so a tag made
  on another device arrives on its own.
- What: a Home line carries one tag. A tag button on the line opens the same
  square drop list, choosing writes the page's tag ids like any other page
  edit, and the line shows the tag by name and color. Nothing is assigned that
  the page does not carry.
- What: the Home line's tag button opens its list in one tap instead of
  revealing a closed drop list, Tags refreshes its definitions on every visit
  (guarded so a refresh cannot start another), an unnamed device reads
  "Unnamed device" instead of its raw id, and an edit made while a sync or an
  automation run is going is rescheduled when that operation settles instead of
  waiting for Sync now.
- What: Sync & backup keeps Auto sync, moves Sync delay under it, dims Dropbox
  mirror with "Connect Dropbox in Account" until Dropbox is connected, and ends
  in one footnote. Automation keeps its three switches, one short Next run line
  with Run automation now beside it, and one footnote covering catch-up,
  cleanup, and retention.
- What: a read-only Diagnostics tab sits last under Advanced with the status
  line and the last five syncs, and nothing to press. Advanced keeps the device
  block, Manual maintenance, App version, and Clear this device; Manual checks,
  the sync delay, the diagnostics rows, and the orange test-tools note are gone.
- Why: the owner reviewed every tab as a picture and asked for fewer rows,
  fewer explainer lines, and read-only material in its own place before any
  code changed.
- Layer: Features settings model, UI settings modules, one new UI component
  (ui/settings/picker.mjs), Theme, index.html, tests, docs.
- User impact: every Settings tab is shorter and every control is either the
  one action it names or a drop list that shows its value. Nothing about sync,
  mirroring, deletion guards, or tags changed underneath.
- Tests/QA: 251 unit tests pass; check green with 148 registered source files;
  browser E2E 94 checks at laptop, mobile, and small-mobile widths; screenshots
  of every tab at 1366 and 390 inspected against the approved mockups.
- Size against live 0.6.61: ui/ 115,154 -> 131,077 bytes, theme 18,631 ->
  26,130 bytes, index.html 17,034 -> 14,443 bytes.
- Evidence level: local unit, gate, and browser evidence on this head.

## 0.6.61 — 2026-12-28

- What: the sync engine's biggest files are split into single-purpose modules
  without changing behaviour: push-guards (the two holds a Push takes before
  uploading), push-related (child reparenting after a proven parent delete, and
  folding a child's result into the parent's), push-review (which remote
  revision a Push reviews before its conditional PUT), pull-pending (the
  pending delete/restore record a Pull owes) and pull-watermark (the sequence
  refresh a Pull overlaps with its page fetches).
- What: the theme drops every leftover outline token and comment from the old
  Home outline, including the mobile indent override.
- What: the files the 0.6.59/0.6.60 work left behind are now deleted from the
  branch: ui/outline/connector.mjs, edit-bar.mjs, home-outline.mjs,
  outline-row.mjs, row-arrow.mjs, row-dot.mjs, row-meta.mjs, row-tag.mjs,
  selection-circle.mjs, features/pages/outline-model.mjs,
  features/pages/outline-actions.mjs, app/reset-local.mjs and
  tests/outline.test.mjs. Nothing referenced them after Home became a line
  list.
- Why: the user asked for the code to be split into clear parts and cleaned.
- Layer: Features and Theme; no Core or Data change, no sync behaviour change.
- User impact: none visible. Same screens, same sync rules, same data.
- Tests/QA: check green, 247 unit tests, browser e2e on three widths, all run
  on a fresh clone of the pushed head.
- Evidence level: gates and browser runs on the pushed branch.

## 0.6.60 — 2026-12-28

- What: same build as 0.6.59 with a new shell cache name. Why: the previous
  release landed while the site's edge cache still served the old page, so a
  device that updated in that window could keep the old screen under the new
  cache. A fresh cache name makes every device install a clean shell. Layer:
  shell/version only, no code change. User impact: none beyond the clean
  install. Tests/QA: the same gate run as 0.6.59 (check green, unit tests,
  browser e2e on three widths). Evidence level: live byte check after deploy.

## 0.6.59 — 2026-12-28

- What: Home is one list of lines and one input row. Type a line, press Enter,
  and it is saved above; each line carries an edit and a delete button, and a
  delete moves the page to Settings > Deleted pages like any other page. The
  outline rows, depth dots, connectors, tag chips and the focused page editor
  are gone from Home, and their modules and styles are deleted with them.
- What: the manual sync control moved out of the header into Settings > Sync &
  backup, where "Sync now" sits beside "Mirror now".
- What: "Clear PIXIE data on this device" moved into Settings > Advanced, where
  it clears only `pixie.` keys, `pixie-shell-` caches and PIXIE's own worker.
  The `?reset=pixie` link keeps working as the same scoped clear.
- Why: the user asked for a Home that is only a line, and for the device clear
  to sit under Settings > Advanced instead of in Home. Layer: UI plus Features;
  the outline modules and their Theme rules are deleted, not hidden.
- User impact: Home shows lines only, and the clear control is found in
  Settings > Advanced.
- Tests/QA: unit tests for home-lines plus the e2e Home checks (add, rename,
  delete to Settings > Deleted pages, 44px targets, PC and phone widths).
- Evidence level: local checks and browser captures; live verification after
  deploy.

## 0.6.58 — 2026-12-28

- What: a temporary, one-purpose build of 0.6.57 that can clear this device's
  PIXIE data and nothing else. Opening the app with `?reset=pixie` shows a
  panel that names exactly what goes (PIXIE's pages, sign-in and offline copy)
  and what does not (other apps on the same address, OneDrive), and does
  nothing until "Clear PIXIE data" is pressed. The press deletes only keys
  starting `pixie.`, only caches starting `pixie-shell-`, and only the worker
  whose scope holds the page. Why: the address is shared with other apps, so a
  browser-level "clear site data" would take their data with it, and the phone
  has no console. Layer: app, UI, Theme.
- User impact: one link and one button clears PIXIE alone on a PC or a phone.
- Tests/QA: `npm run verify` 251 tests pass, check green with 147 source files,
  `npm run e2e` green at 1366, 390 and 360; the scoping was proven in a real
  browser on one origin holding three apps' data.
- Evidence level: local.

## 0.6.57 — 2026-12-27

- What: PIXIE now keeps an old-build write fence. Every data upload
  records the app version that wrote it in a small
  `records/fence.json`, and a build older than that record cannot
  upload until it updates: it is told to update, its unsynced edits
  stay local and dirty, and Pull still works so it can read. The
  verdict holds for the whole session, so the second and third push
  from an old build are blocked too, not only the first. A newer
  build raises the floor; nothing lowers it. Presence and watermark
  writes are not fenced: the fence covers pages, tag definitions,
  delete/restore operations and snapshots, the writes that carry
  user data. A session that already proved itself keeps writing if
  the floor rises while it is open; the next reload or session picks
  the new floor up. Why: the independent
  review found that an old cached build can still write, because
  every write is only conditional on the revision last read, and a
  fresh read then lets old code write over newer content. Layer:
  Core/Features/docs. User impact: after one device updates, a
  device still running an older PIXIE stops writing instead of
  overwriting newer data, and it keeps everything it typed. Limits
  worth stating plainly: the fence only binds builds that contain
  it, so a build older than this one still does not check it, and
  every device should be updated once after this publish.
  Tests/QA: new `tests/version-fence.test.mjs` covers the version
  comparison, the decision table, a damaged record, the first
  upload recording the floor, an older build being blocked on every
  push in its session while keeping its edits and still pulling, and
  the retained edit landing after the device updates. Seeded guard,
  stated honestly: the new test file cannot even import against the
  previous tree, so the guard was proved by bypassing the fence check
  in this tree and watching four of the seven tests fail, including
  the blocked-push one. The suite is 246 unit tests, full verify
  and the three-size browser E2E are green. Cost, stated rather than
  hidden: the first upload of an app session pays one fence read
  (resolve plus content, two requests) and the first session after
  this ships pays one create-only write; every later upload in that
  session pays nothing. The request-budget tests now assert those
  exact numbers.
  Evidence level: local plus CI configuration; one live
  confirmation remaining after publish.

## 0.6.56 — 2026-12-27

- What: restore the Microsoft storage hosts Graph actually returns
  for personal OneDrive content and upload sessions:
  SharePoint-family hosts, 1drv hosts, and the exact
  my.microsoftpersonalcontent.com host in CSP connect-src and in
  the upload-session URL check; the simulator again models a
  SharePoint-family upload host and can model the personal-content
  host; the mitigation gate now fails if CSP loses a required
  Graph content host. Why: live mobile sync on 0.6.55 reached the
  pages index (HTTP 200) and then every page-read-content failed
  with Failed to fetch after 0.6.52 removed SharePoint from CSP
  and narrowed upload sessions to 1drv only, while the simulator
  had been changed to match that wrong assumption. Layer:
  Data/tools/docs (owner-ordered live-defect fix; gate change
  recorded in DECISIONS). User impact: a phone with changed pages
  to fetch can read them again and push its preserved local edit;
  no local state, sync rule, request budget, or provider scope
  changes, and no bearer token is sent to the storage host.
  Tests/QA: failing-first CSP, seeded-gate, SharePoint-session,
  and personal-content-session regressions; full verify and
  three-size browser E2E recorded in the PR. Evidence level:
  live failure screenshot plus simulation/local browser; one live
  mobile update-and-sync confirmation remaining.

## 0.6.55 — 2026-12-27

- What: division only, no behaviour change. `data/onedrive/write.mjs`
  writeOnce (211 lines) is now the decision path, with each branch it
  can take in its own named function: writeWarmSequence,
  resolveWriteTarget, putSmallEdit, putResumableUpload. Why: the
  independent review of 0.6.52 named it among four functions over 200
  lines, against the repository's own one-responsibility rule. Layer:
  Data. User impact: none; same requests, same guards, same bytes.
  Tests/QA: full verify green (238 unit tests, the 237 unchanged plus
  the new E2E boot test), three-size E2E green, contracts and function
  registry regenerated.
  Evidence level: local. The other three functions named by the review
  (core/lifecycle/cleanup.mjs cleanup, features/pages/sync/push.mjs
  pushOnePageInner, features/pages/sync/pull.mjs pullInner) carry
  overlapped request ordering that the request-budget tests measure;
  they are left for their own change rather than mixed into this one.

## 0.6.54 — 2026-12-27

- What: the browser E2E runner now gives Chrome up to 60 seconds to
  write `DevToolsActivePort` instead of a fixed five, and stops the
  moment the browser process exits, reporting "browser exited: <code>".
  Why: on pull request #68 the browser E2E step failed twice at
  `npm run e2e` (run 52153966117, both attempts) with "Chrome did not
  expose CDP", before any check ran, because a cold runner needed
  longer than the fixed five seconds. The earlier red runs on pull
  request #66 failed at `npm run verify`, not at this step.
  Layer: tools/docs. User impact: none at runtime; the required check
  stops flipping red for a reason unrelated to the change. Tests/QA:
  new `tests/e2e-boot.test.mjs` proves the runner stops and says so
  when Chrome exits, and fails against the previous runner; the
  three-size browser E2E and full verify are green locally.
  Evidence level: local browser plus CI configuration; one live
  confirmation remaining after publish.

## 0.6.53 — 2026-12-27

- What: the browser E2E now runs in CI after `npm run verify` on
  Node 22; keyboard focus is restored after a render disables the
  focused control, so Sync now no longer drops focus to the page;
  the Home focused editor stays inside a 390px viewport at 200%
  root font. Why: an independent review of 0.6.52 found the E2E red
  on current Chrome (the focus check ended on `<body>`), the E2E
  absent from CI, and a mobile 200% text overflow that the
  three-size run never reached because it stopped at the first
  failing size. Layer: UI/Theme/.github/docs (owner-ordered
  multi-layer fix, recorded in DECISIONS). User impact: keyboard
  and screen-reader users keep their place after Sync now; a phone
  at large text size no longer scrolls sideways; a red browser
  suite can no longer sit on `main` unnoticed. Tests/QA: the
  existing three-size E2E is green (97 checks per size) and wired
  into CI; full verify green. Evidence level: local browser plus CI
  configuration; one live confirmation remaining after publish.

## 0.6.52 — 2026-12-27

- What: sibling-sweep corrections: CSP allows the same-origin
  update probe and no longer allows SharePoint; upload sessions
  accept only personal OneDrive hosts and refuse redirects;
  held-tag actions carry derived disabled state and the M05 gate
  requires static buttons to start disabled; safe legacy stored
  icon/color tokens are preserved on read and merge while new
  writes must use registered tokens. Why: the QA/QC sibling
  sweep found these four remaining inconsistencies. Layer:
  Data/Core/Features/UI/tools/docs (owner-ordered audit closure).
  User impact: update check can reach its own origin, large
  uploads stay on the personal OneDrive host, held actions cannot
  fire while signed out or syncing, and old visual tokens are not
  lost. Tests/QA: legacy-token regression, seeded M05 guard,
  full verify, and browser E2E at three sizes recorded in the PR.
  Evidence level: simulation/local browser; one live confirmation
  remaining. E2E-in-CI remains blocked for the connector
  (workflow write returns 403); CI enforcement is not claimed
  until the owner workflow step lands.

## 0.6.51 — 2026-12-27

- What: QA/QC audit gaps closed: shared OAuth and bounded-map
  machinery; snapshot/watermark proof narrowed to appended or
  embedded-proved operations; retention partial failures named;
  cleanup reads only eligible markers; upload hosts allowlisted;
  listed proof records never vanish silently; mirror uses one
  recursive index per provider; update fetch moved to Data;
  explicit-only service-worker activation; sign-in and cross-tab
  responsibilities split; registered color/icon tokens with
  selects; static buttons disabled until render; contrast, touch
  targets, rem fonts, and 200% root-font E2E; registry generator
  accuracy; SPEC contracts shortened and layer-ordered; M08/M12/
  M13/M14 tripwires; canonical PR clauses and M15 fields.
  Why: green gates had left declared structural, sync-proof,
  screen, and enforcement gaps. Layer: Data/Core/Features/UI/
  Theme/app/tools/docs (owner-ordered audit closure).
  User impact: safer deletion acknowledgement, fewer mirror
  listings, no surprise reload, larger-font and touch behavior;
  OneDrive remains the only sync reference and Dropbox a mirror.
  Tests/QA: targeted cluster tests, seeded gate tests, full
  verify, and browser E2E at three sizes recorded in the PR.
  Evidence level: simulation/local browser; one live confirmation
  remaining. E2E-in-CI is blocked for the connector (workflow
  write returns 403); the exact owner workflow step is declared
  in the PR and CI enforcement is not claimed until it lands.

## 0.6.50 — 2026-12-27

- Line-by-line QA/QC audit fixes. What: account-quarantine
  continue-with-new no longer crashes on an undefined device key
  after partial erase; sync/device status no longer claims
  Synced/Active before sign-in and presence proof; initial HTML
  claims Checking only; cyclic Theme token fixed; Settings inputs
  meet the 44px touch target; switch and deleted-page accessible
  names completed; dead exports removed; waiver and PR-gate
  validation strengthened; stale README/SPEC claims corrected.
  Why: the audit found false state and a destructive crash path
  behind green gates. Layer: UI/Features/Theme/tools/docs.
  User impact: honest status and a working explicit account
  switch; sync behaviour and request budgets unchanged.
  Tests/QA: regression assertions for signed-out status, strict
  version and waiver seeds; full verify and browser E2E evidence
  recorded in the PR. Evidence level: simulation/local browser,
  one live confirmation remaining.

## 0.6.49 — 2026-12-27

- Enforced QA/QC gate on every merge: the required CI check now
  reads the pull-request body and diff itself (`tools/pr-gate.mjs`)
  and blocks merge on empty impact fields, missing mitigation
  classification or evidence level, unchecked QA/QC boxes without
  an N/A reason, production changes without an accompanying test,
  changelog entry, version bump, or registry/contracts movement,
  added/deleted source without a SPEC row, skipped/focused/todo
  tests, and enforcement-chain changes without a DECISIONS entry
  and gate-change record. Seeded tests prove each guard fails.
  Sync behaviour and request budgets unchanged.

## 0.6.48 — 2026-12-27

- Enforcement integrity: check gate now verifies CI content,
  exact package scripts, seeded mitigation tests, binding
  plan references, and CODEOWNERS on the enforcement chain,
  so forgetting or weakening the mitigation plan in the same
  change fails instead of passing silently.

## 0.6.47 — 2026-12-27

- Mandatory mitigation plan for the maintaining agent, every AI, and every
  maintainer: exhaustive M01-M17 taxonomy (wrong place,
  duplication, dead code, stacked styling, false state, security,
  error/async, sync/data, test evidence, registry/docs, size,
  naming, persistence, release, unknown cases, dependencies,
  accessibility) in `docs/MITIGATION-PLAN.md`, bound from
  `AGENTS.md`, README, CONTRIBUTING, HOW-TO-CHANGE, QA-QC,
  STANDARDS, and the PR template.
- Unknown-case protocol: stop, freeze expansion, evidence,
  provisional classification, root cause, sibling sweep,
  permanent seeded guard, promote/fold the category, registry
  update, waiver only with code/reason/expiry, closure with proof.
- Automated gate `tools/mitigation-gate.mjs` runs inside
  `npm run check`; seeded-violation tests prove guards fire.
  Gate found and this change fixed dead imports left by splits,
  a duplicate test import, a dead CSS class, static On/Signed-in/
  Active initial claims, and a shadowed account-binding import.
  Sync behaviour and request budgets unchanged.

## 0.6.46 — 2026-12-27

- Settings placement/registry audit: every new Settings part
  verified in its PIXIE place (features model/controller, UI
  render/actions/events per tab, Deleted component, single icon
  registry, Theme visuals, SPEC/function-registry/contracts).
- Violations fixed: the appended Settings theme override block
  merged into one Settings section with tokens in `:root` (dead
  group/toggle/automatic classes removed, no visual change);
  status pills and switch On/Off labels now derive from live
  state instead of hardcoded Connected/Ready/Active/On in
  `index.html`; descriptive tab summaries are no longer computed
  then discarded (`settingsSections()` takes no fake state);
  Deleted list rendering and Settings control disabled state
  moved from Home render to Settings render. Sync behavior and
  request budgets unchanged.

## 0.6.45 — 2026-12-27

- Settings visual parity with the approved sample boards: compact rail with Daily/Automatic/Test-tools summaries only (no verbose diagnostics in tab summaries), outer panel card, inner row cards, status pills, and switches on laptop and mobile.

## 0.6.44 — 2026-12-27

- Settings rebuilt as seven approved tabs on laptop and mobile:
  Account (Microsoft/OneDrive/Dropbox), Device, Tags, Deleted
  pages, Sync & backup, Automation, and Advanced. Daily controls
  stay explicit; automatic protection (account gate, device
  acknowledgement, session renewal, merge/conflict/deletion
  guards) shows status only. Diagnostics, Recent syncs, manual
  maintenance, sync delay, and update check live in the single
  removable Advanced tab. Legacy saved sections map forward
  (OneDrive/Dropbox to Account, Diagnostics to Advanced).
- Modular from the start: Settings actions split by tab
  responsibility (device/deleted/automation/advanced) over one
  shared action runner, Tags rendering split from tab rendering,
  tab icons in the single icon registry, group/toggle/automatic
  styles as Theme tokens/classes only. Sync behavior and budgets
  unchanged.

## 0.6.43 — 2026-12-27

- Full division/registry audit. Function registry generator fixed:
  it previously emitted 570 bogus control-flow rows (if/for/while
  statements named as functions with wrong inputs/outputs); now
  every row is a real named function/method/value with line, kind,
  balanced inputs, and return expressions found, plus file purpose.
  Check gate now blocks bogus rows and missing exports; contracts
  carry registry coverage counts and scope.
- Division only, no behavior change: tag-session (502 lines) split
  into session/state+refresh+write+delete+api, ui sync-operations
  (459) into sync/scheduling+outline+mirror+run+events, sync-engine
  (425) into sync/state+pull+push+api, and shared OAuth primitives
  extracted to data/auth-common.mjs. Theme stays one 537-line visual
  source by design, now with a section index.

## 0.6.42 — 2026-12-27

- Division only, no behavior change: sync-session (1767 lines),
  lifecycle (1238), and onedrive-store (910) each split one by one
  into composition plus responsibility modules on one shared state
  object and ctx (sync/*, lifecycle/*, onedrive/*); public APIs
  re-exported unchanged, sync budgets and cleanup guards unchanged.
- Full-code audit in the same pass: every unused import removed
  (including pre-existing ui/app ACCOUNT_BINDING_KEY imports), no
  TODO/console in app code, layers clean, largest remaining file
  is the Theme stylesheet (537 lines, single visual source by
  design), then tag-session (502).

## 0.6.41 — 2026-12-27

- Division only, no behavior change: ui/app.mjs (2216 lines) split into composition (186 lines) plus ten ui/app/* responsibility modules; sync budgets unchanged.

## 0.6.40 — 2026-12-27

- Design-organization audit of the new outline/settings parts:
  every icon shape now lives once in `ui/icons.mjs` (user,
  edit-bar, and date/reminder/repeat icons; components only
  place them, Theme owns size/stroke/color), the duplicated
  SVG builders are gone, and the inline user icon in
  `index.html` is rendered from the same registry.
- Account-quarantine panel now actually gets the shared
  conflict-panel styling (it used the class, CSS targeted only
  the conflict id). Dead tag-assign CSS and stale test-input
  class names removed/renamed to editor-fields; meta icons get
  their own stroke token instead of borrowing the edit-bar one;
  tag color maps once via `--tag-color` for dot, pill, and
  toggle. No sync behavior or request budget changed.

## 0.6.39 — 2026-12-27

- Settings > Deleted pages: deleted pages list with Restore (explicit restore operation, synced) and Delete permanently through the existing guarded cleanup (every active device applied + snapshot coverage), with the blocked reason shown in the panel when a guard stops it.

## 0.6.38 — 2026-12-27

- Selected selection circle is filled with no check mark; the
  edit bar and its move/tag panels are centered.
- Tag pills and date/reminder/repeat metadata move to the right
  of the row beside the arrow and selection circle, in one
  `ui/outline/row-meta.mjs` component: formatted date plus
  date/reminder/repeat status icons, active green and inactive
  faint from Theme tokens. Titles wrap to at most two lines.
- Connector segments overlap into the dot center with no gap
  between elbow and horizontal line, balanced on the dot
  centerline. No sync behavior changed.

## 0.6.37 — 2026-12-27

- Clean Home: the page editor and New/Save/Push/Delete buttons
  are gone from Home. Title, text, date, and reminder edit only
  inside the focused page, above its children; icon/parent/order
  fields are removed (structure/tags/delete live in the row edit
  bar, delete only there). Focused edits preserve icon, parent,
  order, and tags exactly and autosave/sync as before.
- Connectors balanced on the dot centerline, thinner (0.75px)
  and fainter; first-child vertical now starts at the parent dot
  center. One Theme token still owns color/width/elbow.

## 0.6.36 — 2026-12-27

- Outline proportions refined from the direction screenshots:
  larger glowing root dot, tiny child dots, wider indent,
  quarter-circle elbow landing in the dot, tag pill beside the
  title, date meta under it, hollow selection circle right.
- Selected row opens the edit bar under it: outdent, indent,
  move, delete, tag, up, down. Move and tag open one panel
  under the bar; every action is wired to the existing page/tag
  features (delete keeps children-to-grandparent/root, never
  cascade; tag toggles preserve deleted/unknown assignments).
- Strict division kept: action rules live in
  `features/pages/outline-actions.mjs`, the bar is one
  `ui/outline/edit-bar.mjs` component, tag pill is
  `ui/outline/row-tag.mjs`, and every proportion/color is a
  Theme token. No sync behavior or budget changed.

## 0.6.35 — 2026-12-27

- First shape step: Settings/Home near-black minimal design test.
  Home gains a real outline over live pages: straight vertical
  connector, quarter-circle elbow, straight horizontal into a
  dot colored by the first live assigned tag (never random),
  hollow selection circle right of each row for settings/actions,
  arrow beside the circle for parents, and text tap opening the
  focused page with all children below it.
- Strict division for tomorrow's tweaks: connector color/elbow,
  dot/tag palette, selection icon, and arrow are each one Theme
  token or one `ui/outline/` component; the row model lives in
  `features/pages/outline-model.mjs`. No sync behavior changed.

## 0.6.34 — 2026-12-27

- Foundation audit before shape: restore against a deleted base now
  merges a concurrent edit (pages and tags) instead of silently
  losing both; cleanup sequences marker deletes before operation
  records, returns explicit partial results, and revalidates known
  snapshot coverage with one fresh backups index before final
  deletion.
- Auth/account safety: Microsoft and Dropbox refreshes are bound to
  a monotonic session epoch and exact refresh token/account, so a
  cross-tab sign-out/sign-in cannot label one account's token as
  another; Dropbox refresh coalesces under a cross-tab lock and
  every Dropbox request is timeout-bounded; Graph forced refresh
  cannot join a stale ordinary acquisition; clearing layout cache
  drops resumable upload sessions.
- Account gate is rechecked inside the cross-tab operation lock for
  every cloud path including background acknowledgement/tag refresh;
  quarantine is per-provider and unknown identity or binding-storage
  failure fails closed; quarantine resolution is serialized against
  sync/mirror; cross-tab local state is versioned and stale writes
  merge instead of clobbering.
- Automation: queued-behind-sync runs record their handled marker on
  settle, blocked/failed runs retry while idle, and future-dated
  snapshots/markers cannot suppress later weeks.
- Layers: `app/` is the composition root/central registry; UI imports
  Features only, Pages no longer imports Tags (factory injected), raw
  engine/lifecycle leaks became facades, loose feature files moved
  into feature folders, and the publish gate now enforces adjacent
  layers, same-feature isolation, all import forms, full-repo secret/
  English scanning, and justified dependencies.
- CSP connect destinations narrowed from any HTTPS host to Microsoft/Dropbox/OneDrive hosts; unknown page/tag fields from a newer readable schema are preserved through normalize/serialize instead of stripped; dirty-page depth is iterative/memoized for deep trees.
- Docs/contracts corrected to shipped truth: Friday automation and
  retention, GitHub Pages hosting, account quarantine, outliner/graph
  later, Android/local HTML last; snapshot is deletion-coverage proof,
  restore-from-snapshot remains a later feature with its test required
  once it exists.
- Tests: full suite, check gate, and browser E2E at
  laptop/mobile/small-mobile (counts recorded in the audit report).

## 0.6.33 — 2026-12-27

- Account binding quarantine: local state binds to the Microsoft
  account (oid/tid from the id_token) and Dropbox account
  (account_id). A different account on the same browser profile
  pauses sync, automation, and the Dropbox mirror and quarantines
  the old local state — nothing uploads or erases — until the
  explicit choice to continue with the new account (erasing old
  local state) or return to the previous account. Legacy sessions
  verify identity once before any sync/mirror. Owner decision:
  stay on free GitHub Pages; no custom domain.
- Android and local HTML remain last, after the app/shape; outliner
  primary, graph secondary, later.
- Tests: 181/181, check gate green, browser E2E 67 checks at
  laptop/mobile/small-mobile, CI `test-and-check` green.

## 0.6.32 — 2026-12-27

- Automation decisions implemented: weekly snapshot Friday 09:00
  device-local with catch-up on next open/online/focus, skipped
  when a snapshot already landed for that week; guarded cleanup
  automatically after the snapshot (every active device applied
  plus snapshot coverage, blocked visibly and retried later);
  snapshot retention keeps latest 4 weekly, then one per month
  for 6 months, and never deletes the newest snapshot covering
  an incomplete deletion.
- Retention execution content-verifies every snapshot body
  (bounded parallel, revision-cached) before ranking, deletes
  candidates conditionally by exact revision, and verifies
  absence with one scoped backups index. Undated, malformed, or
  revision-moved snapshots keep.
- Settings > Automation: weekly snapshot, cleanup-after-snapshot,
  and retention toggles (all on by default), schedule/last-run
  status, and Run automation now. Automation runs off the
  ordinary sync path and records ledger/history evidence.
- Tests: Friday schedule/catch-up, retention policy and execution
  protecting incomplete-deletion coverage, weekly automation
  no-duplicate snapshot, full suite and browser E2E.

## 0.6.31 — 2026-12-27

- Live evidence: explicit unassign-all then delete paid
  3960ms/6 Graph serially (pages-index, changed-page fetch,
  device-active-stat, page PUT, tag-resolve-index, tombstone PUT).
- Fix: the deactivation guard overlaps Pull (no page write starts
  until it passes), assigned pages unassign with bounded
  parallelism (4), and the tag definition item id persists with
  its revision so the tombstone PUT needs no resolve listing
  after reload. A legacy entry without an id resolves it
  overlapped with Pull. The changed-page fetch remains only when
  the cloud page actually moved; conditional writes, delete
  guard, and conflict preservation are unchanged.
- Tests: guard/Pull overlap, bounded-parallel unassign,
  deactivated guard writes nothing, reload budget without
  resolve, legacy resolve overlapped before the page write;
  full suite and browser E2E.

## 0.6.30 — 2026-12-27

- Foundation audit fixes (live checks deferred): an edit saved
  during a push is preserved dirty against the pre-push base and
  merges on the next sync instead of being overwritten; queued
  dirty pages re-read local state at worker start.
- Cleanup removes a deleted marker only when its latest eligible
  operation is a delete for that exact page; partial cleanup
  retains delete operations whose markers still exist, and an
  empty log never sweeps markers without proof. Snapshot and
  cleanup require a fresh active-device check.
- Opposite pending delete/restore operations append in queue
  order instead of stranding acknowledgement/cleanup; a failed
  Pull owes a watermark check.
- Persisted state deduplicates clean pages, import is atomic,
  and local-storage failure surfaces as a visible status instead
  of throwing through save/sync.
- Tag list computes assignment analysis once, tag refresh reads
  are bounded to four, and held/pending unassign results no
  longer count as unassigned.
- Auth fails closed: initial exchange without scope is refused,
  Microsoft scopes are allowlisted, token payloads are validated,
  pending sign-in from the future expires, Dropbox token requests
  time out, and the app refuses to run inside a frame.
- Tests: edit-during-push, export dedupe/atomic import, marker
  proof, and scope fail-closed regressions; full suite and E2E.

## 0.6.29 — 2026-12-27

- Live evidence: mobile ordinary tag/date Pull paid 2233ms/4
  Graph because a pre-existing acknowledgement debt started
  device-active-stat and trash-index before Pull proved whether
  an ordinary page would be fetched, even at watermark 27.
- Fix: debt check starts inline only after the pages index
  proves no fetch; an ordinary fetched page returns at the
  2 Graph budget and the acknowledgement finishes in the
  background. Lifecycle signals still start immediately.
  Presence/cleanup guards are unchanged until the ack lands.
- Tests: ordinary fetched Pull with ack debt is exactly
  pages-index + page content, then background ack advances;
  full suite and browser E2E.

## 0.6.28 — 2026-12-27

- Live evidence: laptop tag assignment and date edits each paid
  the ordinary 3 Graph requests (1692ms and 1075ms); mobile
  remote tag/date Pull then paid 3358ms/4 Graph because
  tags-index and tag content ran serially after the page fetch.
- Fix: an unknown tag definition is display data only; the
  assignment is already preserved in the fetched page. Its
  scoped refresh now runs in the background after page sync
  returns, so remote tag/date Pull is pages-index + page
  content (2 Graph). The unknown id stays visible meanwhile,
  background/explicit refreshes are serialized, a definition
  written during refresh is never overwritten by stale reads,
  failure is named and pendingUnknown retries on the next sync,
  and the UI persists/re-renders when the label lands.
- Tests: registered-device remote tag Pull exactly 2 with
  assignment preserved before background label arrival,
  background failure/retry and proved-absent budgets, plus full
  suite and browser E2E.

## 0.6.27 — 2026-12-27

- Live evidence: mobile acknowledgement repaired to applied op
  27 in 1873ms/4 Graph; laptop cleanup then removed operations
  23, 24, 26, and 27 in 2656ms/11 Graph. Snapshot before it
  paid 3783ms/6 Graph.
- Fix: snapshot index and content-verified coverage persist by
  exact path+revision. A later snapshot reuses the persisted
  backups index (coverage still comes from the fresh trash index
  plus its own readback), and cleanup after reload lists backups
  fresh but reuses coverage without a snapshot-content read when
  the revision matches. A moved or deleted snapshot forces a
  fresh read; presence cards likewise re-read only on revision
  change. Cleanup guards are unchanged.

## 0.6.26 — 2026-12-27

- Live evidence: mobile local applied op reached 27 while its
  presence card stayed at 22; clean syncs paid one pages-index
  request and never acknowledged, so cleanup stayed blocked.
  Snapshot paid 3783ms/6 Graph; partial cleanup 3303ms/15 with
  six operation-content reads; blocked cleanup 1384ms/3.
- Fix: own delete/restore appends record acknowledgement debt
  and schedule the background ack after a clean sync; local
  appliedOp ahead of the persisted own card is itself debt, so
  already-persisted gaps repair on the next clean sync instead
  of returning one request forever. Dirty/held/conflict/pending
  and deactivated devices still never acknowledge.
- Cleanup: partial cleanup removes only eligible operation
  records, with zero operation-body reads; deleted page markers
  stay safely in place until full cleanup (every operation
  eligible, every active device at the watermark, snapshot
  covering), which proves markers from the pages index. An
  empty-log marker sweep runs under the same guard.
- Android and local HTML remain last, after the app itself.

## 0.6.25 — 2026-12-27

- Live evidence: ordinary edit 889ms/3 Graph proved the
  background ack; the preceding ack Pull paid 3769ms/8 Graph
  (pages/trash/page/sequence, presence PUT 412, stat, content
  refresh, second PUT) because the persisted own-card revision
  was stale after reload.
- Fix: first acknowledgement after reload refreshes the own
  presence card once (stat, content only if revision moved)
  overlapped with watermark/page fetches, so no serial 412
  recovery; verified/written cards pay no stat on later acks.
  A deactivated card found by the refresh defers the ack
  instead of reactivating. Any remaining presence 412 recovery
  reads content directly (412 already proves the revision
  moved), skipping the stat. Ack/deactivation guards unchanged.
- Tests: stale-card ack Pull regression (7 overlapped requests,
  no 412) plus full suite and browser E2E.

## 0.6.24 — 2026-12-27

- Live evidence on v0.6.23: ordinary laptop edit with deferred
  ack debt paid 2576ms/6 Graph (device stat, trash-index, pages
  index, trash-index again, page PUT, presence PUT); mobile
  Pull 2979ms/5 and delete 2123ms/4 with no 412 confirmed the
  sequence-refresh fix.
- Fix: ack debt no longer taxes the ordinary edit sync. A Pull
  with a dirty edit pending does not read trash/ (it cannot
  acknowledge), and after pushes leave the device clean the
  acknowledgement finishes in the background (one trash-index,
  sequence content only if its revision moved, presence write
  only if appliedOp advances). The edit sync returns at the
  ordinary 3-request budget. Cleanliness is re-checked
  immediately before the presence write; a new edit, held,
  conflict, or pending operation skips the ack and keeps the
  debt, failure keeps the debt, and cleanup stays guarded until
  the ack lands. A later clean Pull awaits an in-flight ack
  instead of reading trash/ a second time. Diagnostics names
  the background acknowledgement; state persists on settle.
- Tests: ordinary-edit-with-debt 3-request budget with exactly
  one background trash-index + presence write, skip-on-new-edit
  with debt kept, plus full suite and browser E2E.

## 0.6.23 — 2026-12-27

- Live delete-vs-edit evidence on v0.6.22: detection 3236ms/5
  Graph with Text/Deleted summary and both versions preserved;
  explicit edited-page resolution 2067ms/4 Graph, synced.
- Fix: a fetched Pull that may hide other-device net-zero
  delete+restore operations now marks the persisted sequence
  revision for refresh. The next delete/restore allocation
  refreshes it read-only (trash index + sequence content)
  overlapped with the page PUT before allocating, instead of
  paying stale-sequence 412 recovery (live mobile delete
  4214ms/8). Ordinary fetched Pull/edit budgets are unchanged;
  lifecycle-signal Pulls already refresh and do not pay again.
  Allocation remains conditional and numbers are never reused.
- Tests: net-zero hidden-ops regression (lean 2-request Pull,
  then 6-request explicit delete with no 412) plus full suite
  and browser E2E at laptop/mobile/small-mobile.

## 0.6.22 — 2026-12-27

- What: explicit parent delete after reload no longer re-reviews
  parent and child separately. Live v0.6.21 evidence: child
  correctly moved to root, but 5678ms/9 Graph (device stat,
  parent resolve+content, parent PUT, sequence PUT, operation
  PUT, child resolve+content, child PUT) because persisted base
  pages/revisions carried no provider item ids and no Pull index
  was in memory.
- Fix: base item id persists with the exact base page/revision
  (seeded by Pull index/fetch and every proven write) and page
  writes pass it as knownItemId. A legacy base without ids pays
  one scoped pages-index overlapped with the device-active stat;
  it proves parent/child revisions, seeds both ids, and each
  reparented child is then one conditional PUT. With persisted
  ids the same delete is 5 Graph: stat, parent PUT overlapped
  with sequence allocation, operation PUT, child PUT.
- Safety: conditional If-Match remains the guard; a cloud move
  since base 412s into fresh review/merge/conflict, concurrent
  child edit still merges and concurrent move still conflicts,
  deactivation stat still precedes every write, operation log
  append/allocation unchanged. A complete pages index proving a
  page absent never takes the optimistic known-base path, so a
  returning edit after permanent cleanup still conflicts instead
  of resurrecting the page (caught by the existing audit test).
- Tests: new explicit parent-delete-after-reload budget test
  (legacy 6 Graph, persisted ids 5 Graph, child at root) plus
  the full suite; browser E2E at laptop/mobile/small-mobile.
- Risks: first explicit delete on a pre-0.6.22 persisted state
  still pays the one pages-index; live remeasure on owner
  devices is required before claiming the new budget live.

## 0.6.21 — 2026-12-27

- Fix: Check for updates no longer claims the installed version
  "is current" merely because no waiting service worker was found.
  Live evidence: main carried 0.6.20 while GitHub Pages still
  served 0.6.19, and the button falsely reported 0.6.19 current.
  Registration now uses updateViaCache 'none' so update checks
  bypass the HTTP cache for the worker script, and the check asks
  the server for its app version through a cache-bypassing request
  the shell worker deliberately does not intercept. It reports
  the exact server version, an unverified check, or a newer shell
  activating — never an unproven "current".
- Tests: update-flow contract asserts cache bypass, server-version
  reporting, and absence of the false-current message.
- Budget: one tiny same-origin version request only on explicit
  Check for updates; sync request budgets unchanged.
- Risks: devices still on the old shell keep the old message until
  the new deployment reaches them; no client can prove a newer
  release exists while the server itself still serves the old one.

## 0.6.20 — 2026-12-27

- What: owner display/delete decisions recorded and foundation
  behavior implemented. Primary view direction is an indented
  tree-list with graph secondary; laptop multi-panel and mobile
  single-column (shape details still deferred). Deleting a parent
  no longer leaves live children as stored orphans by default:
  after the parent delete syncs or an explicit deleted resolution
  is proven, live direct children move by stored conditional writes
  to the nearest live ancestor (grandparent first) or root.
  Children do not move while the delete is local-only/conflicted;
  concurrent child edits merge and concurrent child moves conflict
  visibly. Cascade is available only through the explicit
  deletePage cascade option for the later shape choice; restoring a
  parent does not move children back.
- Fix found by E2E: a held remote copy from an earlier conflict
  could remain overlaid in relation candidate pages after successful
  push/resolution, hiding a live child from reparent planning; the
  proven write now clears that held copy.
- Tests: delete-parent plan (grandparent/root/deleted-grandparent/
  explicit cascade), root reparent with pushed count and other-device
  Pull, grandparent reparent merging concurrent child edit,
  delete-vs-edit conflict holding the move until explicit deleted
  resolution, explicit cascade, and browser E2E delete-parent
  child-to-root plus restore-stays-root at laptop/mobile/small-mobile.
- Budget: unchanged ordinary paths; delete parent via syncAll adds
  one conditional PUT per moved live direct child. Explicit Push may
  also pay each child's fresh review read outside a Pull index.
- Risks: live reparent measurement on owner devices is still
  required; legacy/concurrent orphan states remain explicit until a
  later delete push or explicit move repairs them.

## 0.6.19 — 2026-12-27

- What: live Dropbox Mirror now created the organized folders and
  copied part of the reference (backups/devices/pages/tags/trash
  present) before failing on a device upload with a blank reason;
  OneDrive sync was unaffected. Root causes fixed: mirror writes
  ran up to sixteen-way parallel into one Dropbox namespace,
  which Dropbox documents as lock contention returning 429
  too_many_write_operations; error parsing trusted error_summary
  alone, so an empty summary surfaced as no reason; partial
  progress was discarded, so a resume recopied landed files; and
  ensureLayout paid eight folder writes on every mirror.
- Fixes: every Dropbox state-modifying call (create folder,
  upload, delete) is serialized on one queue while reads stay
  parallel; 429/503 writes retry bounded times respecting
  Retry-After, reconciling exact bytes first so a committed
  attempt or concurrent identical mirror is adopted idempotently;
  layout is one app-folder root listing (root path "") creating
  only missing folders, and a missing parent folder at upload is
  created once and the conditional upload retried; only a real
  path/conflict 409 is a revision mismatch, every other refusal
  keeps its reason. Error reasons are never blank: summary, error
  tag hierarchy, user message, plaintext body, then HTTP status,
  with X-Dropbox-Request-Id when present. The mirror collects
  per-file failures instead of aborting, persists partial
  revision-pair state for resume, adopts existing identical
  target bytes, and retries a moved target revision conditionally
  once (reference content wins; mirror never feeds sync).
- Tests: new real-contract Dropbox simulator (app-folder chroot,
  content-host ASCII Dropbox-API-Arg, mode add/update strict
  conflicts, 409 JSON / 400 plaintext errors, concurrent-write
  429) shared by unit tests and browser E2E; serialized parallel
  writes, committed-429 adoption, never-blank reasons across
  empty-summary/plaintext/HTML/user-message bodies, partial
  mirror resume with existing-target update, and in-browser
  Mirror now plus warm zero-copy mirror.
- Risks: live Dropbox completion is not proven until the owner
  updates to 0.6.19 and presses Mirror now again; the partial
  target already in Dropbox is adopted/resumed, not recopied.

## 0.6.18 — 2026-12-26

- What: configured the public Dropbox app key for the owner's
  scoped App-folder app PIXIE_Sync (redirect URI and
  files.metadata.read/write + files.content.read/write scopes
  registered by the owner). Browser PKCE only; no app secret was
  supplied, stored, or needed. Dropbox remains a one-way backup
  mirror and OneDrive remains the single sync reference.
- Tests: configured auth builds the Dropbox authorize URL with the
  public key, registered redirect, exact four scopes, and S256
  PKCE challenge, with no client_secret parameter; an explicitly
  unconfigured config still reports setup-required.
- Risks: live Dropbox consent, redirect return, token refresh,
  app-folder layout creation, and mirror copy/skip/delete
  propagation are not proven until the owner's live connect and
  Mirror now test; configuration alone does not mark Dropbox done.

## 0.6.17 — 2026-12-26

- What: v0.6.16 live audit — snapshot 4059ms/6 Graph
  (backups/devices/trash indexes parallel, one uncached presence
  content, write+readback), cleanup blocked safely 523ms/2
  (devices+trash indexes, Mobile lagging at op 10), mobile ack
  5025ms/6 almost fully serial (pages-index, page content,
  trash-index, sequence content, presence-resolve-index,
  presence-write-put; applied op 12), cleanup 5449ms/9
  (trash/devices indexes, presence content, pages index, both
  page contents, two deletes, trash verify; ops #11/#12 removed).
  Fixes: presence-card and operation revision caches persist in
  session state and seed on reload, so unchanged cards/operations
  are not re-read on snapshot/cleanup/refresh (changed revisions
  always re-read; own appended operations enter the cache);
  cleanup marker proof reuses exact synced base revisions to prove
  deleted flags with zero page contents, and the pages index
  starts in parallel with presence-card contents once operation
  index + snapshot coverage prove potential eligibility (a
  lagging block may pay that one overlapped speculative index;
  snapshot-missing/empty never start it); Pull raises a
  likely-restore/absent signal from the pages index before
  fetching contents so trash/sequence overlap the page fetch, and
  a pre-upgrade own card without an item id resolves it in
  parallel with the watermark check instead of serially after it.
  Acknowledgement still waits for proven transition + clean state;
  cleanup guards unchanged.
- Budgets: live snapshot shape 6 -> 5 Graph when the other card is
  unchanged since last refresh (no presence content); live cleanup
  shape 9 -> 7 Graph (no page contents; pages index overlapped
  with presence); mobile ack stays 6 Graph on first upgraded ack
  with fewer serial rounds, then 5 once the presence id is seeded.
  Blocked cleanup with covering snapshot may pay +1 overlapped
  pages index (live blocked shape 2 -> 3).
- Tests: known-base cleanup with zero page/presence contents,
  persisted-card cold snapshot, index-signal-before-fetch order,
  updated restore/refresh/blocked ledger audits.
- Risks: speculative pages index is wasted on a lagging block;
  likely-restore signal wastes trash/sequence reads if the changed
  deleted-base page is still deleted. Both are read-only and never
  acknowledge or clean up ahead of proven state.

## 0.6.16 — 2026-12-26

- What: deferred-acknowledgement live audit (manual sync after
  reload 3895ms/5 Graph, watermark phase 2752ms serial:
  pages-index 1142, trash-index 498, operation-sequence-content
  1037, presence-resolve-index 489, presence-write-put 728).
  Auto sync off was live-proven in the same round: reload made
  no sync, manual sync then ran once. A pre-existing deferred
  debt now starts its read-only trash/sequence check in parallel
  with the Pull pages index (and the post-push check overlaps
  pushes); the presence ack write still waits for clean state,
  so dirty/held/conflict/pending work never acknowledges and
  cleanup stays guarded. Ordinary clean syncs without debt or a
  lifecycle signal still pay no ack work at all (warm no-change
  stays 1 request). The persisted sequence revision is trusted
  on exact listed-revision match after reload, skipping sequence
  content; presence item id persists with its revision (from
  listing/stat/read/write) and addresses the conditional ack PUT
  directly, skipping presence-resolve-index after the first
  upgraded write seeds it.
- Budgets: live ack shape 5 -> 3 Graph (pages-index overlapped
  with trash-index, then presence-write-put; +1 sequence content
  only when its revision actually changed).
- Tests: reloaded deferred-ack ledger audit (persisted sequence
  revision + presence id, no sequence content, no ack write when
  already applied).
- Risks: a stale presence id 404s into the existing scoped
  resolve fallback with exact-revision guard; ack remains
  accounting only and never runs ahead of clean state.

## 0.6.15 — 2026-12-26

- What: delete-vs-edit live audit (v0.6.13 detection 3590ms/5
  Graph, resolution 4880ms/5; sequence PUT alone 2882ms and an
  extra page-resolve-index because the reviewed item-id cache had
  expired during the minutes before the explicit choice). The
  reviewed item id now travels with held entries, conflicts, and
  persisted state; the conditional PUT on the exact reviewed
  revision remains the guard, with one scoped resolve fallback
  only if that id 404s and the listing still proves the same
  revision. Pull starts the read-only sequence-cache refresh the
  moment a delete/restore/absent signal is proven, overlapping
  trash/sequence reads with remaining page fetches; acknowledgement
  still waits for the clean/held decision. Page and sequence PUTs
  already overlapped; the operation record still waits for both,
  so a failed page write can never leave a false restore record.
- Budgets: detection stays 5 Graph with fewer serial rounds;
  cold-cache restore resolution 5 -> 4 Graph (device-active stat,
  page PUT overlapped with sequence PUT, operation PUT), no
  page-resolve-index. Inside the active window it stays 3.
- Tests: cold-cache persisted-conflict resolution ledger audit.
  Full counts in the plan log.
- Risks: a replaced file makes the reviewed id 404; the fallback
  resolves once and retries only on the exact reviewed revision,
  otherwise re-review/conflict. No protection weakened.

## 0.6.14 — 2026-12-26

- What: cold snapshot and cleanup request audit after live
  v0.6.13 snapshot 5760ms/21 Graph (layout 2, devices/backups/
  trash indexes, presence 1, prior snapshot contents 5,
  operation contents 8, write+readback 2) and cleanup
  3001ms/12 (3 indexes, 8 deletes in two rounds of 4, trash
  verify). Snapshot creation no longer does a full devices
  refresh: trash/backups/devices indexes in parallel, operation
  seq/path/rev and prior-snapshot coverage from filenames,
  sequence content only when its listed revision changed,
  presence contents only for uncached/changed cards, embedded
  operation index plus own cloud readback as coverage proof.
  Supplied reviewed state still embeds operations/cards in full.
  readSnapshots verifies only the highest filename claim's
  content (lying/malformed claims fall through to the next
  candidate, never inflate coverage). Cleanup eligibility and
  blockers come from the operation filename index + fresh cards
  + verified coverage in parallel; a session that already
  proved coverage by readback reuses it and skips the backups
  index; marker proof uses the pages index when cheaper than
  operation bodies; deletes and cold operation reads run
  bounded-parallel at 8.
- Budgets: live shape cold snapshot 21 -> 8 Graph (layout 2 +
  3 indexes + 1 uncached card + write/readback; +1 sequence
  content on revision change, +1 ack write only when the own
  card advances); following cleanup 12 -> 11 (trash/devices
  indexes + pages index + 1 page content + 8 parallel deletes
  + trash verify; no backups index). Blocked cleanup pays
  indexes only. Normal sync unchanged.
- Tests: cold-snapshot index test (zero operation/prior-snapshot
  body reads), lying-filename coverage test, session ledger
  audit mirroring the live shape. Full counts in the plan log.
- Risks: fast-path snapshots embed the operation index
  (seq/path/rev) instead of full operation records; coverage
  proof is preserved, reconstructing op type/page from the
  snapshot alone is not. Known-coverage reuse understates a
  newer snapshot from another device until the next refresh.

## 0.6.13 — 2026-12-26

- What: fuzz/property, stress, security/privacy, and
  accessibility loop, local only pending push approval.
  Deterministic seeded fuzz (tests/fuzz.test.mjs) proves merge
  identity/disjoint-commutativity/no-silent-loss/conflict
  preservation, page/tag set+scalar rules, delete-vs-edit, tree
  effective-parent acyclicity with stored links untouched, tag
  held/unknown/delete-plan, cleanup/retention invariants, and
  hostile-record rejection; it caught an uncoded TypeError on
  parsePage('null'), now a coded schema error. Stress
  (tests/stress.test.mjs) asserts correctness at 500/5000 pages
  (cold pull, warm pull, dirty scan, edit convergence), tree/tag
  analysis, a 5000-deep chain and stored cycle, 5000-line
  spread-edit merge, 10000-operation cleanup, 2000-snapshot
  retention, and 200 concurrent disjoint writers; descendantIds
  and cycle analysis are now linear (deep-chain descendants
  411ms -> ~9ms locally). Security (tests/security.test.mjs):
  dangerous Microsoft scope deny-list, Dropbox scope subset and
  organized-folder path allowlist, state-first redirect handling
  with fixed error text, 10-minute pending expiry, query
  scrubbing and no-referrer on redirect pages, service worker
  deletes only its own pixie-shell caches and serves the cached
  shell for code/state navigations, sign-out tombstone stops
  cross-instance renewal resurrection, sign-out clears cached
  OneDrive layout and Dropbox mirror state, full diagnostics stay
  in memory (first summary line persisted), graph error token
  non-enumerable with URL redaction, Authorization header last,
  upload/graph port checks, ledger token validation. Shared-
  origin trust boundary and account binding are documented open
  owner decisions in docs/DECISIONS.md. Accessibility: focus
  preservation across disabling/rebuilding renders, conflict
  alert + heading focus and focus landing after resolution,
  disclosure user menu (no false menu roles) closing on
  focus-out with connection state in its label, retry countdown
  muted in the live region, tag validation aria-invalid + focus,
  group roles, tabpanel ids/tabindex, 104px mobile rail with
  wrapping tab titles, overflow-wrap on status/conflict text,
  44px checkbox targets, AA border token, color-scheme,
  safe-area, forced-colors, reduced-motion, placeholder color.
  E2E now asserts overflow, tab fit, target size, input font,
  aria-expanded, escape/refocus, conflict focus, and sync focus
  retention at laptop, mobile, and small-mobile (360px) sizes.
- Budgets: normal sync unchanged (no-change 1, small edit 3).
- Tests: 147/147, check green (46 source files registered),
  browser E2E 55 checks green at 1366/390/360 widths.
- Risks: border token lightened for contrast (visual change,
  shape phase may retune); mobile rail narrowed 118px -> 104px
  keeping the left-tabs model; dedicated origin and account
  binding remain owner decisions, not silently built.

## 0.6.12 — 2026-12-26

- What: next autonomous audit loop, local only pending push
  approval. Machine-readable docs/contracts.json is generated
  from code and gate-enforced: SPEC registry bijection with
  shell/source files, dependency matrix with cycle and reverse-
  layer detection, PWA shell completeness (entry-page import/
  asset closure equals service-worker SHELL exactly), version
  contract (package = APP_VERSION = shell cache), provider
  methods/capabilities, cache expiry/version contracts, record
  schemas, and non-destructive snapshot-retention policy.
  Provider contract is complete and assertable; Dropbox and
  memory stores now implement stat/readContent/ensureLayout/
  stats and verified-remove results like OneDrive. Persisted
  OneDrive layout cache is version 2 with 30-day expiry (older
  or expired caches rediscover inside the app folder); folder
  listings expire after 15s and item IDs after 60s; lifecycle
  revision caches prune to the latest scoped listing. Dirty
  checks cache each immutable page object's serialized form and
  expose dirtyIds/dirtyPages, so library scans no longer
  re-serialize every page; render uses one local snapshot, one
  sort/partition, and one status derivation; persist skips
  unchanged text and coalesces non-critical bursts while explicit
  offline-edit persist stays synchronous. Snapshot retention is
  preview-only: latest + cleanup-coverage + daily/weekly/monthly
  buckets are named keep/candidates with requiresApproval, and
  nothing is deleted without the owner's explicit policy approval.
  Large uploads report progress, retain an in-process resumable
  session keyed by exact path/digest/length/expected revision
  (preauthenticated URL never persisted), resume from the
  session's next expected range after failures, verify exact
  stored bytes after a lost final-chunk response, and re-check
  the reviewed revision immediately before the final chunk so a
  concurrent writer during a long upload aborts visibly instead
  of being silently replaced.
- Budgets: normal sync unchanged (no-change 1, small edit 3).
  Large update adds one named final-guard metadata request;
  resumed retry allocates no second upload session.
- Safety: conditional writes, explicit conflicts, delete-vs-edit,
  cleanup guards, folder scope, and permissions unchanged. A
  writer landing in the final-chunk instant remains a provider
  limitation; real concurrent large upload still needs live proof.

## 0.6.11 — 2026-12-26

- What: autonomous sync loop, local only pending push approval.
  True diff-hunk three-way line merge (insert/delete/replace
  ranges; insertions no longer shift later edits into false
  conflicts; equal-length replacements split line-for-line).
  Independent dirty pages push bounded-parallel (max 4) with a
  dirty parent completing before its child and the child held if
  the parent conflicts/fails. Every small create (page/tag/
  presence/snapshot/operation/sequence) is one create-only PUT
  with exact-byte ambiguous-response reconciliation; only large
  files keep resumable upload sessions. Lifecycle presence/
  operation/snapshot/sequence/marker reads reuse revision caches,
  so refresh/cleanup list indexes without re-reading unchanged
  contents. Dropbox mirror persists source/target revision pairs
  and skips unchanged files with zero content fetches, runs
  bounded-parallel, and Mirror now works independently of the
  mirror-after-sync setting. Deferred watermark debt is consumed
  on the next clean sync even if it fetches again, or after that
  sync pushes clean, so acknowledgement cannot starve. Graph
  ledger is bounded to the latest 1000 entries with monotonic
  sequence/dropped count. Central schema registry owns record
  versions and stable-id filename validation; copied/renamed
  page/tag/presence/operation files cannot impersonate another
  record. Dead deletion-log/page-preview/relation/order/heartbeat
  helpers removed.
- Budgets: warm create 3 Graph + 0 direct; tag create inside the
  active window 1 PUT; snapshot create PUT + readback; blocked
  cleanup with warm caches 3 scoped indexes; warm mirror indexes
  only for unchanged files. No-change 1 and small edit 3 unchanged.
- Safety: conditional writes, explicit conflicts, delete-vs-edit,
  cleanup guards, folder scope, and permissions unchanged.

## 0.6.10 — 2026-12-26

- What: autonomous test loop. Extracted the Graph fake into a
  shared local simulator (pagination, fault injection, seed/read
  paths) used by unit tests and a new dependency-free browser
  E2E (real index DOM and buttons, CDP headless Chrome, laptop
  and mobile, second session as remote device) covering every
  current operation. E2E found and fixed: sign-in boot queried
  a non-existent #status element (now #connection-status in the
  OneDrive panel), Auto-sync-off startup labelled the device
  Offline while online, and explicit Settings/Tags/Snapshot
  actions pressed during a sync were silently swallowed (now
  queued FIFO with visible queued status). Added generated
  docs/FUNCTION-REGISTRY.md (every file/function, inputs,
  outputs, listens-to, hands-to) enforced by the check gate,
  plus a DOM-id contract check. CI runs E2E on Node 22.
- Why: live testing must not be the defect-discovery mechanism;
  only real-account/device confirmation should remain manual.

## 0.6.9 — 2026-12-26

- What: delete-vs-edit conflict summary and restore-resolution
  performance fix. The conflict panel called a session method
  that does not exist, so summarization threw into a fallback
  that rendered identical Title-only versions, hiding the Text
  difference and the cloud Deleted state. The panel now reads
  the real local page list; blank text renders as (empty); the
  fault-isolated fallback and the no-stored-difference context
  always name Title, Text, and Deleted. A delete/restore/absent
  Pull signal now refreshes the sequence cache even when the
  page is held/conflicting, without acknowledging presence, so
  restore resolution allocates warm: page/sequence PUTs
  overlapped plus operation PUT (3 Graph inside the fresh
  active window, 4 with the device-active stat), instead of a
  stale-sequence 412, resolve listing, trash re-list, sequence
  re-read, and retry.
  Startup sync is now named trigger startup in Recent syncs and,
  like online/retry/edit sync, is suppressed entirely when Auto
  sync is off (manual Sync now/Push/resolve still work); the
  setting label states startup/after-edit/online explicitly.
  Snapshot/cleanup now report running/success/failure in the
  OneDrive panel itself (their status was written only to the
  hidden Device panel, so pressing Create snapshot twice showed
  nothing), with actual ledger in Diagnostics, a Recent syncs
  entry, and latest snapshot coverage displayed; snapshot
  creation is read back from backups/ before success is
  reported, and cleanup names its blockers. A press while
  syncing or signed out says so visibly.
- Why: live laptop delete-vs-edit (local Title Laptop 222, Text
  Auto sync off, cloud deleted with the same title) showed only
  identical Title on both sides; live restore resolution took
  4405 ms / 8 Graph requests through stale-sequence recovery.
  A later live startup sync ran 5094 ms labelled auto despite
  Auto sync off (pages-index timeout 4003 ms, retry 473 ms
  success — timeout retry itself worked). Pressing Create
  snapshot twice live produced no visible result and no
  Diagnostics/Recent entry.
- Budgets: delete-vs-edit detection gains the scoped trash
  index + sequence content refresh it previously paid later
  with interest during resolution; same-line detection and
  ordinary edits unchanged. Sequence uniqueness, conditional
  writes, explicit choice, and cleanup guards unchanged; held
  work still never acknowledges the watermark.
- Layer: UI conflict panel, Features conflict summary and sync
  session. No permission or data-model change.
- Tests/QA: exact live delete-vs-edit summary, identical-page
  context, session wiring guard, detection/resolution ledger
  budgets with no 412 recovery, snapshot cloud readback ledger,
  snapshot/cleanup visible-status wiring guard.

## 0.6.8 — 2026-12-26

- What: Settings tabs/version/update regression fix. Opening
  Settings now guarantees the left tabs are built (signature-stable
  rebuild if the rail is empty or mismatched) on laptop and mobile,
  during sync or conflict. Current version is visible in the user
  menu and Settings heading. New explicit Check for updates control
  checks the service worker, activates a waiting worker, and
  reloads once after persisting local edits/conflicts/session; no
  user data is cleared. The shell installs atomically bypassing the
  HTTP cache and no longer writes newer modules into an older
  version cache, which mixed shells (blank conflict versions,
  missing tabs, stale Syncing). Conflict summary is null-safe and
  fault-isolated so it cannot abort render before tabs/Diagnostics.
  State restore is fault-isolated per part with a one-time raw
  backup before overwrite, so diagnostics/history/settings are not
  reset by a session import failure.
- Why: live laptop v0.6.7 hard refresh opened Settings with an
  empty tab rail and offset Diagnostics saying no sync measured,
  while the conflict panel showed blank versions and choosing the
  cloud version stayed Syncing.
- Budgets: no Graph request change; update check is service-worker
  only. Normal sync budgets unchanged.
- Layer: UI settings/update navigation, Features conflict summary,
  PWA shell. No permission, merge, deletion, or cleanup change.
- Tests/QA: laptop/mobile rail widths, tabs rebuild guard, version
  visibility, update wiring, atomic shell/no cache mixing, restore
  backup, null-relation conflict summary.

## 0.6.7 — 2026-12-26

- What: mobile flicker and stuck-Syncing root-cause fix. Auto-sync
  now schedules only ordinary dirty pages: conflict/held pages wait
  for their explicit on-screen choice, pending-operation-only work
  does not spin at the edit debounce, and clean edits schedule no
  no-change sync. All UI sync paths are single-flight with a
  generation-guarded terminal state; an explicit conflict choice
  made during auto sync is queued and runs next instead of
  overlapping, and a resolution failure retries that same choice.
  A Web-Lock operation slot coalesces auto sync/mirror across tabs.
  Rendering is signature-stable for page/parent/settings/history
  lists and does not reassign unchanged text or input values.
  Theme owns stable 16px body/input text, locked text-size-adjust,
  and small-viewport height to prevent mobile zoom/autosize jitter.
  Resolution adopts identical landed bytes instead of manufacturing
  a second conflict after a lost response.
- Why: live mobile video/diagnostics showed status oscillating
  Conflict <-> Syncing, repeated auto syncs at 18:59:00/03/07 each
  fetched 1/conflicts 1, an overlapping auto failure after 22003ms
  (page-read-content timeout attempts 6449/7000/6000ms), conflict
  resolution synced in 1176ms/2 at 18:59:33, yet the header stayed
  Syncing. Later v0.6.5 diagnostics showed repeated auto no-change
  syncs around 500ms/1 request. Exact causes: dirty conflict work
  was rescheduled every debounce, clean edits scheduled auto sync,
  conflict buttons could overlap auto sync, resolution never
  cleared syncing activity, and every render rebuilt select/tab/
  history DOM.
- Budgets: Graph per-request timeout 6s -> 4s and safe replay
  retries 2 -> 1, so one stalled safe request is about two
  attempts; whole-sync retry backoff is 5/15/30/60s. Normal
  request budgets are unchanged (no-change 1, small edit 3,
  resolution 1 PUT inside the active window). Coalesced auto sync
  in another tab costs 0 Graph requests in this tab.
- Layer: Core sync-engine identical-resolution adoption, Data
  Graph retry budget, Features sync-status/operation-lock, UI
  single-flight/render stability, Theme mobile text stability.
  No permission, folder-scope, merge, conflict-choice, deletion,
  or cleanup-rule change.
- Tests/QA: conflict/held/pending/clean auto-schedule exclusion,
  terminal activity settling, signature/single-flight wiring,
  identical landed resolution adoption, Graph timeout/retry
  exhaustion at two attempts, cross-tab lock coalescing/waiting.

## 0.6.6 — 2026-12-26

- What: field-level conflict summary. The conflict panel now
  lists only the fields that differ between the preserved local
  and cloud pages — title, text, icon, color, parent, order,
  tab, tags, date, reminder, repeat, task done, deleted, and
  links — for both versions, resolving known parent/link/tag
  ids to names. A permanently removed cloud page is stated
  explicitly. Explicit choice buttons and resolution behavior
  are unchanged.
- Why: live title-only conflict (local "Mobile" versus cloud
  "Laptop", empty text lines) rendered blank Your version /
  Cloud version lines because the panel summarized text lines
  only, so the choice was uninformed. The same live session
  first proved different-field merge: laptop title plus mobile
  icon merged in 2601ms / 4 Graph requests, pushed 1, fetched
  1, held remaining 0, conflicts 0; conflict detection then
  preserved both versions with nothing overwritten.
- Budgets: unchanged; summary is local formatting over pages
  and tag definitions already in session state, no requests.
  Summary content is panel-only and never enters Diagnostics
  or recent-sync history.
- Layer: Features conflict-summary model, UI conflict panel.
  No sync, merge, permission, or lifecycle change.
- Tests/QA: every differing field named for both versions,
  title-only regression, permanently-removed cloud, known
  parent/link/tag name resolution, UI wiring guard.

## 0.6.5 — 2026-12-26

- What: proactive Microsoft session renewal. The access token is
  renewed five minutes before expiry while the app is open, and
  re-checked on return to the tab, focus, online, and first edit
  after idle, so renewal overlaps the auto-sync debounce instead
  of serializing ahead of the first Graph reads. Outside the lead
  window the check is a no-op, so keystrokes cause no token
  requests. Parallel Graph reads join one token acquisition, a
  Web Lock serializes renewal across tabs with a re-read inside
  the lock (refresh tokens rotate), the token request itself is
  bounded at 6s, and sign-out bumps a generation guard so an
  in-flight renewal cannot resurrect the session. Diagnostics
  authMs now counts a shared wait once instead of once per
  waiting request; ledger durations keep full per-request
  latency. Same device-local token storage, same scopes, no new
  permission, tokens never logged or shown.
- Why: live full-line edit after idle measured 3222ms/3 Graph
  requests, pushed 1, with auth 1524ms and pages-index 2502ms /
  device-active-stat 2527ms overlapped before a 693ms page PUT.
  Audit: that was one renewal waited on by two parallel reads
  (authMs double-counted it), not duplicated token requests;
  the cost was renewal starting only when sync started.
- Budgets: unchanged Graph ledger (full-line edit stays 3:
  pages-index + device-active-stat overlapped, then page-write
  PUT). Renewal is one token request per expiry window, moved
  off the sync critical path when the tab is open or the edit
  debounce covers it; a first sync after long hidden idle with
  an already-expired token still pays one renewal.
- Layer: Data microsoft-auth/graph-client, UI sign-in warm-up
  scheduling. No sync, merge, conflict, or lifecycle change.
- Tests/QA: lead-window-only renewal, parallel callers share one
  token request, cross-tab lock renews once, sign-out during
  renewal does not resurrect, token timeout bounded and later
  sync recovers, parallel Graph reads count shared auth wait
  once with ledger budget unchanged.

## 0.6.4 — 2026-12-26

- What: unknown-tag and applied-operation accounting fixes.
  Unknown tag ids referenced by synced base pages (not only pages
  fetched in the current Pull) or held remote revisions earn one
  scoped tags refresh; locally authored unsynced ids are excluded
  even after their page syncs. A complete tags index proves an
  absent definition and remembers it, a listed-but-unreadable or
  failed refresh stays pending and retries on a later sync, and
  known definitions keep warm no-change sync at 1 request.
  A clean fetched Pull on a device that has acknowledged earlier
  operations records one deferred watermark debt, because a
  delete+restore pair can net to no lifecycle signal; the debt is
  merged into a later clean no-fetch sync, not every no-change
  sync. Devices refresh acknowledges from operations, sequence,
  and snapshots it already read, with no extra reads. Presence is
  written only when appliedOp advances. Dirty, held, conflict,
  tag-held/conflict, or pending-operation work never
  acknowledges, so cleanup remains guarded by every active
  device acknowledgement plus snapshot coverage.
- Why: live mobile sync showed an unknown tag id preserved on an
  unchanged synced page with no definition refresh, and applied
  operation 2 while later delete/restore operations had landed
  with no signal left to advance accounting.
- Budgets: known warm no-change 1 pages-index; unknown synced
  base tag adds 1 tags-index + 1 content per changed/new
  definition once; proved-absent adds 0 later. Net-zero fetched
  Pull stays pages-index + page content; its one deferred check
  later adds trash-index + sequence content + presence PUT only
  on advance, then no-change returns to 1.
- Layer: Core lifecycle known-watermark acknowledgement,
  Features sync-session/tag-session, UI Diagnostics. No shape,
  permission, folder-scope, merge, or cleanup-rule change.
- Tests/QA: refresh failure retry from unchanged base, absent
  remembered, local unsynced exclusion, net-zero deferred
  advance and ledger, devices-refresh no-extra-read/write-only-
  on-advance, dirty/held/conflict/pending acknowledgement blocks,
  cleanup partial until lagging device acknowledges.

## 0.6.3 — 2026-12-26

- What: delete/restore performance design. Sequence item id +
  revision persist across reload, so warm allocation is one
  conditional PUT with no operation-resolve-index listing; stale
  id/revision falls back once to the scoped trash resolve and
  then to a fresh warm, never reusing a number. After the fresh
  device-active guard and a merge-proven transition prediction,
  sequence allocation overlaps the page PUT; the operation
  record is created only after allocation and the page
  transition succeed. Operation/sequence files use one small
  create-only PUT with conflictBehavior=fail instead of an
  upload session plus direct upload. A 409 or lost response
  reconciles exact bytes: identical is adopted, different is
  rejected and reallocates. Hash verification is unchanged,
  with the named read-back only when Graph returns no usable
  hash. Page failure after allocation leaves a harmless gap;
  sequence/record failure after page success is an explicit
  pending-operation state, never reported synced, and presence
  watermark acknowledgement is withheld while pending.
- Why: live v0.6.2 delete measured 4068ms/5 Graph + direct
  upload (finish 2918ms, including operation-resolve-index and
  upload-session), and restore measured 4304ms/4 Graph + direct
  upload with serial page, sequence, and upload-session rounds.
- Budgets: warm explicit delete/restore 4 Graph + 0 direct
  (device-active-stat; operation-sequence-write-put overlapped
  with page-write-put; operation-write-put), about 3 network
  rounds. Warm delete/restore via syncAll is 5 Graph + 0 direct
  (pages-index overlapped with the stat). Cold/first sequence
  adds scoped trash reads overlapped with the page write.
  Conflict detection proven by review allocates nothing;
  deactivated delete writes no page, sequence, or record.
- Layer: Core lifecycle allocation/record split, Data OneDrive
  operation-file PUT contract, Features sync-session/status,
  UI history outcome. Page/tag/presence/snapshot create paths
  are unchanged.
- Tests/QA: create-only PUT 409/hash-absent/lost-response
  contract, concurrent append race across lifecycle instances,
  collision reallocation, page-failure gap, sequence-failure
  pending retry, deactivated delete writes nothing, warm
  explicit delete/restore ledger exactly 4 named reasons with
  zero direct uploads, stale sequence id/revision fallback.

## 0.6.2 — 2026-12-26

- What: tag history semantics. Tag operations record their
  operation name (tag-refresh/create/edit/delete/restore/
  unassign-all-delete/unassign-held/conflict-resolution) with
  operation-specific counts rendered as "tag writes N, tag
  reads M" instead of page pushed/fetched. A read-only refresh
  records tag writes 0; create/edit/delete/restore record one
  definition write; unassign paths count their page writes;
  adopting the cloud definition records zero writes.
- Why: live tag refresh 522ms/1 request and create
  2122ms/2 Graph + direct upload both showed "pushed 1", so a
  read-only refresh claimed a pushed page. Assigning the tag
  to Child Test measured 1153ms/3 Graph as an ordinary page
  edit, which keeps page pushed/fetched labels.
- Layer: Features sync history, UI tag recording. No sync
  behaviour or request-budget change.

## 0.6.1 — 2026-12-26

- What: Diagnostics Recent syncs clarity. Every new attempt is
  stamped with the app version from one source
  (features/app-version.mjs; package.json and the service-worker
  cache name carry the same version, test-enforced), and each
  record renders date + time, relative age, and build before
  trigger/outcome/ledger. Records retained from earlier shells
  stay visible, labelled "earlier build (version not
  recorded)"; operations those builds never recorded (the live
  delete/restore before the history fix) are not reconstructed,
  and nothing is pruned to hide the gap.
- Why: live Diagnostics at 17:36 showed two current one-request
  records above retained 17:14/17:13/17:12 records with only a
  clock time, so old evidence read as current and the missing
  delete/restore was indistinguishable from a new failure.
- Layer: Features app-version + sync history, UI recording,
  index note. No sync behaviour change; warm no-change stays
  exactly 1 pages-index request.
- Tests/QA: date/age/build formatting, earlier-build labelling,
  corrupt version dropped on restore, version consistency
  across package/service worker, shell caches app-version.

## 0.6.0 — 2026-12-26

- What: Tag list core with a minimal test surface, no shape or
  full UI. Tag definitions (name/icon/color) are plain files in
  the organized tags/ scope, one per stable id
  (tags/<stable-id>.json), written conditionally: create is
  create-only, edit/rename/delete/restore are If-Match writes on
  the reviewed revision, and a mismatch re-reviews and merges
  independent fields or conflicts visibly (same-field and
  delete-vs-edit). Pages store tag ids only, so rename
  propagates by id and rewrites no pages; assign/unassign is the
  ordinary page write. Delete writes a tombstone and is guarded:
  while assigned it is blocked by default with the count at zero
  requests, assignments preserved, and unassign-all is a
  separate explicit choice. A concurrent assign versus delete
  surfaces as a held assignment, preserved exactly as stored,
  with restore-tag or unassign choices; newly assigning a known
  deleted tag is held before upload. Home gains compact Date and
  Time/reminder inputs plus tag assign checkboxes for the
  selected page (deleted/unknown assignments preserved and
  named, never dropped by an edit); tag management (list/select,
  name/icon/color, create/edit/delete, refresh, held/conflict
  choices) is its own Settings > Tags tab. Dead
  acknowledgeKnownOperation code and its sync-session branch are
  removed; deferred presence acknowledgement, Pull watermark
  acknowledgement, and devices-refresh acknowledgement remain.
- Why: owner asked for the Tag list core before shape, with
  clean organized reviewed code, best safe performance, and the
  simplest test workflow; definitions must never silently
  cascade, orphan, or tax normal sync.
- Layer: Core tag, Features tags session + sync session/history
  + settings model, UI test surface, Theme tag classes. Layers
  point down only; Theme remains the single visual source.
- Budgets (Graph ledger; direct upload PUT named separately):
  warm no-change sync stays exactly 1 pages-index — definitions
  refresh only on explicit Settings > Tags refresh (1 tags-index
  + 1 content per changed/new definition; warm refresh 1) or
  once when a fetched page references an unknown tag id.
  Create: device-active-stat + tag-upload-session + 1 direct
  (stat omitted inside the fresh active window). Warm
  edit/rename/delete/restore: device-active-stat + tag-write-put
  (2). Merge after concurrent edit 5; visible conflict stops at
  4 with no overwrite. Blocked delete 0. Unassign-all: Pull +
  1 conditional page PUT per assigned page + tombstone PUT.
  Assign Push 3, remote assign Pull 2. Every tag operation
  records Diagnostics budget/ledger and a Recent syncs entry
  (trigger tag; held for blocked/conflict/partial; safe
  failure phase/code on failure).
- Tests/QA: tag core/session tests for CRUD budgets,
  rename-no-page-rewrite, delete guard/unassign-all, concurrent
  assign-vs-delete held/restore/unassign, definition merge
  conflicts, assign/refresh/warm budgets, and date/reminder
  divergent conflicts; live-shaped ledger budget test in connect
  tests. Live tag ledger still required after merge.

## 0.5.10 — 2026-12-26

- What: live relation/delete/restore evidence hardening. Recent
  syncs now retains a safe failure phase/code pair (never error
  text or content), page parse failures carry machine codes such
  as unsupported-page-schema, and Pull changed-page workers all
  settle before a failure is thrown so sibling reads apply and
  the request ledger is complete. Every sync path records
  history with its ledger: syncAll, explicit Push/Delete/Restore,
  and conflict resolution, whose Diagnostics also show the
  ledger. Delete/restore finish is leaner: sequence-cache
  warm-up (trash index + sequence content when cold) overlaps
  the conditional page write, presence acknowledgement of our
  own appended operation is deferred off the critical path
  (cleanup stays conservative until the next acknowledgement),
  and an explicit Push records its written revision in the Pull
  index so Restore after Delete pays no fresh review read.
- Why: live laptop rename 1071ms/3 Graph, icon 980ms/3, create
  2034ms/3+direct, parent move 1024ms/3, mobile Pull of two
  changed pages 1814ms/3; a transient mobile auto failure
  (2610ms/2 requests) kept no reason, and explicit delete
  (6270ms/7 Graph, finish 4142ms) and restore (5057ms/7 Graph,
  review 1446ms, finish 2838ms) were missing from Recent syncs.
- Layer: Core page/sync-engine/lifecycle, Features sync
  session/history, UI Diagnostics/history recording.
- Budgets: warm delete/restore 5 Graph + 1 direct upload;
  cold sequence adds two overlapped reads; ordinary paths
  unchanged. No conditional-write, merge, conflict, deletion
  log, snapshot, or cleanup guard weakened.
- Tests/QA: failure-evidence tests for history phase/code
  retention without content, coded schema errors, Pull
  sibling-settle partial apply, and delete/restore budgets.

## 0.5.9 — 2026-12-26

- What: core content relations before shape. Page schema 3 adds
  icon, color, parentId, order, tabId, links, taskDone,
  reminderAt, and repeat to the same plain page file; schema 1/2
  parse as root/default and upgrade on next write. Stable id/path
  never changes on rename/move. Independent scalar metadata and
  tag/link sets merge three-way; divergent same-field edits and
  delete versus relation/metadata edits conflict visibly.
  Parent-tree analysis makes cycles and missing/deleted parents
  explicit, preserves stored links, shows orphans at effective
  root, and never cascade-deletes children. A changed parent link
  is judged against exact held remote pages before upload; cycle
  or missing/deleted parent is held with no write. Parents upload
  before children in one sync. Minimal Home test row adds Icon,
  Parent (self/descendants excluded), and Order; editing preserves
  all other page fields.
- Why: owner asked whether parent/child move, rename, icon, and
  similar interactions need more foundation, then asked for the
  widest practical operation study before shape, with no other
  app code or shape used.
- Layer: Core page/merge/page-tree, Features sync session, UI
  relation test row, Theme responsive tokens.
- Budgets: rename/icon/color/move/reorder/tag/date/task Push 3
  Graph requests; remote relation Pull 2; cycle detection reuses
  Pull content and writes nothing. Delete parent writes no child
  pages. Full operation map: docs/CONTENT-OPERATIONS.md.
- Safety/product decision: delete-parent default is preserve
  children as explicit orphans at effective root. Block, warn,
  reparent to grandparent/root, or cascade remains an owner
  product choice; no destructive behavior was invented.
- Foundations gate: Theme is the checked single source for font/colors/icons/spacing/responsive tokens, UI/Features/index cannot hardcode visual values, manifest/icon colors must match Theme, and OneDrive paths are restricted to the eight organized app folders.
- Tests/QA: schema migration, independent/conflicting metadata,
  duplicate, cycle/orphan/sibling order, rename/icon/move ledger
  budgets, remote Pull, concurrent cycle guard, and orphan child
  after parent delete. Live relation ledger still required.

## 0.5.8 — 2026-12-26

- What: full sync-operation request audit before any shape/UI.
  Page schema 2 stores tag assignments and date in the same page
  file (schema 1 parses with empty metadata), so word, full-line,
  tag, and date edits are all one conditional page PUT. Tag-set
  additions merge three-way; same title/date and delete versus
  any content/metadata edit conflict visibly. Delete/restore no
  longer re-reads the just-written page, reads every operation
  file to allocate a sequence, or re-reads trash/sequence to
  acknowledge its own appended operation: allocation uses trash
  names + sequence only, the sequence revision persists across
  reload, and presence advances to the known operation. Pull's
  exact held remote entry is reused for merge/conflict detection;
  explicit resolution reuses the reviewed conflict revision.
  Create-only upload sessions skip the resolve listing because
  conflictBehavior=fail is the existence guard. First device
  registration is one shared ensure operation, not a Pull/Push
  race. Device refresh reads cards/operations/snapshots in
  parallel without duplicating the own card; snapshot creation
  uses reviewed state; cleanup deletes in parallel and verifies
  absence once with scoped pages/trash indexes; UI snapshot,
  cleanup, and device-active actions render from their results
  instead of a second full refresh.
- Why: owner required every delete/edit check to be audited for
  performance before building shape, removing, parallelizing, or
  deferring every nonessential request while preserving named
  safety invariants.
- Layer: Core page/merge/lifecycle/sync engine, Data OneDrive and
  Dropbox stores, Features sync session, UI settings actions.
  Dependencies remain Data -> Core -> Features -> UI -> Theme.
- Budgets (Graph ledger; direct upload PUTs separate): no-change
  1; remote edit 2; word/full-line/tag/date Push 3; warm create
  3+1 direct; different-line merge 4; same-line/delete-vs-edit
  detection 3; ordinary explicit resolution 1 PUT inside the
  fresh active window; warm delete/restore 6+1 direct; first
  delete 7+2 direct including sequence creation; remote
  delete/restore Pull 5; deactivated Push 2; returning cleaned
  delete conflict 3 including changed-card refresh and explicit
  acceptance 3. Snapshot create from reviewed state is
  1 Graph + 1 direct; cleanup cost is formula-based on scoped
  card/operation/snapshot contents plus parallel conditional
  deletes and two batch-verify indexes.
- Safety preserved: conditional If-Match writes, three-way merge,
  visible conflicts, numbered delete/restore log, presence
  accounting, snapshot coverage, cleanup eligibility,
  deactivation, returning-device review, POST/DELETE non-replay,
  and pending-operation retry without duplicate log entries.
- Tests/QA: `npm run verify` 62/62. New live-shaped ledger tests
  cover create, full-line, tag/date, first/warm delete, restore,
  deactivated Push, different-line merge, same-line conflict and
  resolution, delete-vs-metadata and accept-delete, snapshot,
  blocked/eligible cleanup, returning cleaned delete, metadata
  merge/conflicts, and delete-log append failure retry. Live
  timing for the new delete/tag/date/snapshot/cleanup budgets is
  not claimed until measured on owner devices.

## 0.5.7 — 2026-12-26

- What: ordinary remote-change Pull request budget. Live
  mobile-to-laptop proof arrived correctly and Synced, but took
  4067 ms and 8 Graph requests for one fetched page: pages-index,
  page metadata + content, operation resolve + trash index,
  sequence metadata + content, and a presence write, although
  applied operation stayed 2. Fixes: a fresh scoped listing
  already carries item id/revision, so changed-page and sequence
  reads are content-only with no duplicate metadata; sync engine
  emits lifecycle signals only for delete, restore, or newly
  absent pages; ordinary remote edits therefore Pull in exactly
  pages-index + page-read-content. Watermark reads happen only
  on those signals, use one trash index plus sequence content
  only when the cached sequence/trash fingerprint changed, and
  presence is written only when applied operation, name, or
  active state actually changes, never as a heartbeat on the
  Pull critical path. Known item-id conditional writes skip the
  resolve listing; If-Match remains the guard.
- Why: owner required the fastest safe sync, especially for a
  small ordinary edit; lifecycle accounting must not tax every
  remote change.
- Layer: Data OneDrive store, Core sync engine/lifecycle,
  Features sync session. Dependencies remain
  Data -> Core -> Features -> UI -> Theme.
- User impact: ordinary remote edit should be 2 Graph requests;
  delete/restore pay named trash-index +
  operation-sequence-content and a presence write only when
  applied operation advances. Held/stale edits, deactivation,
  conflict, cleanup accounting, and returning-device review are
  unchanged.
- Tests/QA: live-shaped ledger budgets for no-change (1),
  ordinary remote edit (2), delete/restore (named lifecycle
  requests), newly absent then warm Pull (1), and stale held
  Pull (2, no watermark acknowledgement).

## 0.5.6 — 2026-12-26

- What: recent-sync history in Settings > Diagnostics. Live
  testing showed auto-sync (2s) can complete a small edit, then
  a manual Sync now overwrites the single diagnostics text with
  a no-change result (482 ms, 1 request, pushed 0), losing the
  push evidence needed to verify the small-edit request budget.
  Diagnostics now keeps the latest detailed ledger and adds a
  compact last-5 history: trigger (auto/manual/retry/online),
  time, outcome, total ms, pushed/fetched/held/conflicts, and a
  request-ledger summary per attempt. History persists locally
  and is content-free by construction (no page titles, ids, or
  error messages); corrupt persisted entries are dropped on
  restore.
- Why: sync speed evidence must survive the next sync; a
  no-change manual check must not erase proof of the push that
  preceded it.
- Layer: Features sync-history model, UI trigger labelling and
  rendering, Theme history list styling. Dependencies remain
  Data -> Core -> Features -> UI -> Theme.
- User impact: Diagnostics only; sync behaviour, request
  budget, and safety guards are unchanged.
- Tests/QA: `npm run verify` 52/52, including auto-push evidence
  surviving a manual no-change entry, five-entry cap,
  content-free persistence shape, and trigger wiring.

## 0.5.5 — 2026-12-26

- What: live sync-failure resilience and diagnostics. Owner
  screenshot showed Diagnostics "Last sync failed after 9367 ms.
  network (HTTP 0) — Failed to fetch" while the header still said
  "Syncing in background…", Sync now looked disabled, and Sync
  settings still showed the old persisted "Auto sync on · 30s
  after edit". The failed request could not be identified because
  failure diagnostics dropped the request ledger. Fixes: Graph
  per-request timeout is now bounded at 6s (auth, fetch, and body);
  bounded retries (2, exponential backoff with jitter, Retry-After
  honoured) apply only to idempotent reads and conditional PUTs
  replayed with the identical If-Match and body, never to POST or
  DELETE, so folder/upload-session/delete-restore allocation and
  conditional remove are never duplicated. A PUT that landed while
  its response was lost replays into 412, re-reviews, and adopts
  identical cloud bytes instead of manufacturing a conflict.
  Session failures retain the actual ledger, failed phase/request,
  duration, and dirty/held/conflict/pending state; Diagnostics
  shows them and names preserved local edits. Header pill, Home
  notice, and Diagnostics summary derive from one activity state:
  syncing, retrying in Ns, offline, or failed. Whole-sync
  auto-retry is bounded (2/5/15/30/60s), Sync now stays available
  during the retry wait, and the online event resumes pending
  work. Settings schema 2 migrates the schema-1 stale 30s default
  to 2s unless the delay was explicitly chosen.
- Why: a network failure must be diagnosable, bounded, and
  self-healing without weakening sync safety or losing local work.
- Layer: Data Graph client/OneDrive chunk timeout, Core identical-
  byte adoption, Features session failure diagnostics/status/
  settings migration, UI retry scheduler. Dependencies remain
  Data -> Core -> Features -> UI -> Theme.
- User impact: local edits stay preserved and pending; failure
  shows which request/phase failed and when the next retry runs;
  no silent overwrite, duplicate operation allocation, or
  permission widening.
- Tests/QA: `npm run verify` 51/51, including bounded timeout,
  safe-read retry/backoff, identical conditional-PUT retry,
  POST/DELETE non-replay, retry exhaustion ledger, network
  failure at pages-index/device-active-stat/page-write-put with
  ledger/phase/dirty preservation and resume, activity status,
  and settings migration.

## 0.5.4 — 2026-12-26

- What: small-edit live budget miss audit and fix. Owner retest
  improved 5709 ms / 10 Graph requests to 3341 ms / 6
  (Pull 942 + Push 1375 + other 1024; Pull children 2;
  review pull-index-reused; write 1374; finish 0), still above
  the 3-request budget. Ledger audit found: (1) write
  verification waited for sha256Hash, which Microsoft documents
  as unsupported, so every live PUT paid a read-back request;
  verification now uses QuickXorHash (guaranteed for OneDrive
  home and work/school) or SHA-1 from the PUT response, with a
  named read-back only when Graph returns no usable hash.
  (2) The deferred presence heartbeat changed the card revision
  after the UI persisted the session, so a reload held a stale
  card and the fresh active check paid stat + full card read
  (content + metadata); ordinary edits now write no heartbeat,
  and a genuinely changed/stale card refreshes content-only
  (one request) using the stat revision. (3) other 1024 ms was
  the overlapped active guard finishing after Pull; diagnostics
  now name active guard time and guard wait separately, and
  list the actual per-request ledger (reason, method, duration,
  status) instead of budget text.
- Why: owner required the fastest safe sync; a 3-request budget
  must hold live, not only against a mock encoding an
  unsupported hash.
- Layer: Data Graph client/OneDrive store/memory store, Core
  lifecycle presence refresh, Features sync session accounting,
  UI diagnostics. Dependencies remain
  Data -> Core -> Features -> UI -> Theme.
- User impact: small edit should be pages-index +
  device-active-stat + page-write-put (3 Graph requests) after
  reload; a stale card from the old heartbeat may show one
  extra presence-refresh-content on the first edit, then 3.
  Warm no-change remains one pages-index request. Conditional
  If-Match race merge/conflict, deactivation guard, and
  delete/returning-device review are unchanged; no permission
  widening.
- Tests/QA: `npm run verify` 46/46, including live-shaped fake
  returning QuickXorHash/SHA-1 and no sha256Hash, exact ledger
  after reload for no-change (1) and small edit (3),
  hash-absent named read-back, stale-card content-only refresh
  then back to 3, and all prior safety tests.

## 0.5.3 — 2026-12-26

- What: major small-edit Push optimization from the owner's live
  diagnostics (no-change sync proven 425 ms / 1 Graph request;
  small edit 5709 ms total = Pull 1005 + Push 4704, 10 Graph
  requests: active 1878 ms parallel review 941, write 1512,
  finish 1315). Audit of the 10: Pull index 1; presence card read
  3 (devices listing + content + metadata, card cache not persisted
  across reload); page review read 2 (content + metadata); write
  2 (conditional PUT + read-back); finish presence heartbeat write
  2 (PUT + read-back). Strict request budget now: small-edit
  Pull+Push is 3 Graph requests — scoped `pages/` index (change
  check), one fresh device-active revision stat overlapped with
  Pull (deactivation guard, only when uploading; own card persisted
  so it is a stat, not a card read), and one conditional PUT per
  changed page. The Pull index revision is reused as the review
  basis when it equals the exact base, so no review read is paid;
  If-Match guards any writer landing after the index and a
  mismatch (412/409/404) re-reviews fresh and merges or conflicts.
  Changed/held remote still pays the full review read because
  three-way merge needs the remote text. Write verification uses
  the SHA-256 hash in the PUT response when Graph returns it; a
  read-back request remains only as the named fallback when no
  hash is returned. Ordinary-edit finish writes nothing: the
  presence heartbeat (timestamp only, appliedOp/name/active
  unchanged) is deferred off the synced path and throttled;
  delete/restore watermark accounting is still awaited. The fresh
  active check covers one 15 s sync window; deactivation before
  the window is always caught. Graph $batch was evaluated and not
  adopted: the active stat already overlaps the index request in
  one round trip, so batching adds subrequest error complexity
  for no wall-time gain. Diagnostics state the budget and the
  review reason per Push.
- Why: owner: small-edit sync took far too long; fastest safe sync
  is a core requirement, especially for tiny edits.
- Layer: Core sync-engine/lifecycle, Data OneDrive store, Features
  sync session, UI diagnostics. Dependencies remain
  Data -> Core -> Features -> UI -> Theme.
- User impact: small edit should drop from 10 Graph requests /
  5.7 s toward 3 requests in about two round trips, subject to
  Graph latency and live retest. Conditional writes, three-way
  merge, visible conflicts, deletion/returning-device guards, and
  app-folder-only permission are unchanged; no permission widening.
- Tests/QA: `npm run verify` 42/42, including strict small-edit
  request-budget test (index + stat + write, zero reads), race
  after Pull index merging different-line and conflicting
  same-line, deactivated device blocked with local edit preserved,
  PUT hash verification with no read-back, warm no-change
  one-request scope, and all prior safety tests.

## 0.5.2 — 2026-12-26

- What: live status/speed fix from the owner's laptop screenshots
  (Pull improved 9490 -> 1755 ms, but total 7255 ms with held 1,
  header "Cloud changed — review needed", Home "Synced with
  OneDrive", pushed 1, conflicts 0). Root cause: a brand-new
  never-synced local page missing from the cloud was counted as
  held/permanently-removed, and the header kept that stale Pull
  state after Push succeeded; diagnostics also measured only Pull
  requests, leaving Push time unexplained. Fixes: never-synced
  local pages are pending upload, not held; held state is tracked
  in the session and cleared on Push/resolve; header pill and Home
  notice derive from one sync-status function over current
  conflicts/held/dirty state, naming any genuinely held page with
  its Push-to-review action; measured syncAll diagnostics account
  for total = Pull + Push + other with per-phase timing and Graph
  request counts. Fastest-safe normal sync: warm no-change sync is
  one scoped `pages/` index request and pushes nothing; a small
  one-page edit writes only that page via one conditional PUT
  content (If-Match) plus read-back verification instead of
  createUploadSession + upload; fresh presence check is one scoped
  revision stat when the card is unchanged and runs in parallel
  with the cloud review read; content+metadata reads are parallel;
  creates keep fail-if-exists upload sessions and large files keep
  chunked resumable upload; auto-sync debounce default is now 2s
  (1s selectable), local save stays immediate, manual Sync now has
  no artificial wait. A Graph delta token was evaluated and not
  adopted: it cannot go below the current one scoped request for
  warm sync and adds token-invalidation complexity.
- Why: owner asked for sync as fast as safely possible, especially
  with no meaningful edit, and status must never contradict itself.
- Layer: Core sync-engine/lifecycle, Data Graph/OneDrive store,
  Features sync session/status/settings, UI status rendering.
  Dependencies remain Data -> Core -> Features -> UI -> Theme.
- User impact: no stale review-needed after a successful Push;
  genuinely held pages are named with an explicit action; normal
  sync request count is provable in Diagnostics. Conditional
  writes, three-way merge, visible conflicts, deletion guards,
  returning-device review, and app-folder-only permission are
  unchanged. Live seconds still require owner retest.
- Tests/QA: `npm run verify`, including new-page-not-held,
  held-named-then-cleared, status-derivation precedence, warm
  syncAll one-request scope, small-edit single-page write with
  presence stat shortcut, conditional PUT fast path, and all prior
  safety tests.

## 0.5.1 — 2026-12-26

- What: core-surface correction and scoped-sync speed work. Home is
  clear again: page selector, two test input lines, necessary test
  actions, conflict panel only when needed, and one notification
  line. A top-right user icon opens OneDrive/Dropbox connection
  state, device summary, and Settings. Settings is a separate view
  with tabs on the left and selected content on the right for
  Account, Device, OneDrive, Dropbox backup, Sync, and
  Diagnostics. Theme owns responsive tokens: mobile stays compact
  with a narrow left tab rail; laptop uses a wide 1180px layout,
  wider Home inputs, and a 248px settings rail. The 9490 ms live
  zero-page Pull baseline is addressed by persisted known folder
  IDs with stale-cache recovery, one scoped root listing during
  first layout discovery, throttled presence heartbeat writes,
  device-name preservation/recovery, watermark accounting from the
  sequence plus trash names instead of snapshot contents, bounded
  parallel lifecycle reads, reviewed-entry reuse during Push, and
  a warm no-change Pull that touches only the `pages/` index.
  Diagnostics report layout/index/fetch/presence/watermark timing
  plus Graph/children/content/write request counts.
- Why: the settings foundation had taken over Home, the device
  showed as unnamed, and a zero-page Pull still paid for layout,
  presence, and watermark work that normal sync does not need.
- Layer: Data Graph/OneDrive stats and layout cache, Core
  lifecycle/sync timing and accounting, Features sync session,
  UI user menu/settings tabs, Theme responsive tokens. Dependencies
  remain Data -> Core -> Features -> UI -> Theme.
- User impact: Home is clear on mobile and laptop; connection
  state is behind the user icon; Settings is left-tabs/right-
  content at both widths. Seconds-level live timing is not claimed
  until owner retest. Conditional writes, merge, conflicts,
  deletion guards, and returning-device review are unchanged.
- Tests/QA: `npm run verify`, including warm-Pull request scope,
  presence heartbeat/name preservation, watermark without snapshot
  contents, persisted layout cache, responsive surface structure,
  and all prior sync/lifecycle safety tests. Local rendered checks
  at 390px and 1366px showed no horizontal overflow.

## 0.5.0 — 2026-12-26

- What: sync content and settings foundation over the live-proven
  core. A multi-page local-first session reads real page records
  from `pages/`, saves offline, Pushes/Pulls with visible conflicts
  and delete/restore operations, and hides the synthetic proof page.
  Home is deliberately only a page selector plus title and text test
  input lines. Account, device, OneDrive, Dropbox, sync behaviour,
  and diagnostics live in one structured User/Login/Settings list
  backed by one normalized persisted settings model, instead of
  scattered command buttons. Normal Pull is scoped delta sync: it
  lists only the known `pages/` index, compares revisions with the
  cached base, fetches changed pages with bounded parallelism, and
  reports listed/fetched/unchanged/held counts and timing. It never
  searches all OneDrive or scans the whole app folder on every
  update. The web surface gains a minimal PWA shell whose service
  worker caches app files only, never provider data. Dropbox PKCE,
  app-folder store, redirect page, and one-way mirror are prepared
  and tested against documented behaviour, but remain
  setup-required until a scoped Dropbox app key is configured.
- Why: shape and full UI are deferred; the current work is sync,
  its content/data model, fast scoped updates, and the settings
  foundation. Dropbox is a live backup mirror only and must never
  become a second reference.
- Layer: Core sync/mirror, Data OneDrive/Dropbox adapters, Features
  pages/settings, UI test/settings surface, Theme functional tokens.
- User impact: test pages can be created and synced between
  devices; settings are one organized list; local save is immediate
  and cloud sync is explicit/background with diagnostics. Full UI
  is not claimed. Android, local single HTML, and live Dropbox
  remain remaining work. Weekly snapshot automation, concurrent
  large upload, and seconds-level live timing remain unproven.
- Tests/QA: `npm run verify`, including changed-only delta Pull,
  create/delete/restore operations, conflict resolution, settings
  normalization/sections, mirror direction/deletion scope, Dropbox
  setup-required and conditional store behaviour, and PWA shell
  cache boundaries.

## 0.4.1 — 2026-12-26

- What: operation-watermark accounting after deletion-log cleanup.
  The latest allocated delete/restore operation is recovered from
  the sequence file, remaining log entries, and snapshot coverage
  even when cleanup has emptied the log. Explicit acceptance of a
  cleaned permanent deletion, an already-deleted Push review, a
  successful reviewed sync, and a clean Pull now advance the
  device presence card to that watermark. Snapshot coverage also
  uses the watermark so it cannot regress after cleanup.
- Why: live final-deletion proof on PC and mobile showed the
  returning mobile correctly conflicted, preserved its offline
  edit, and accepted permanent deletion, but its presence card
  stayed at applied operation 1 while PC and the snapshot were at
  operation 2 because the cleaned log was empty.
- Layer: Core lifecycle accounting and the synthetic proof surface.
- User impact: after accepting the final deletion or Pulling the
  confirmed removed state, the returning device shows the correct
  applied operation. Held edits and unresolved conflicts still do
  not acknowledge it; no page is resurrected and no log entry is
  rewritten.
- Tests/QA: regression test reproduces restore #1, delete #2,
  snapshot through #2, deactivation, cleanup, reactivation,
  explicit permanent-deletion conflict, acceptance, Pull, and
  post-cleanup snapshot coverage; `npm run verify`.

## 0.4.0 — 2026-12-26

- What: lifecycle proof over the proven two-device sync: stable
  device identity with one presence card per device in `devices/`
  recording applied delete/restore operation and last successful
  sync; immutable numbered delete/restore operation files in
  `trash/` allocated through a conditional sequence file; explicit
  synthetic proof snapshots in `backups/`; cleanup that removes
  operations and a deleted page marker only after every active
  device applied them and a snapshot covers them; explicit
  deactivate/reactivate for a dead or test device; and
  returning-device cloud review before upload, including a visible
  conflict instead of resurrecting a cleaned-up deleted page.
  Provider contract gained conditional remove, implemented for the
  memory store and OneDrive with delete read-back verification.
- Why: create/pull, auto-merge, same-line conflict, and
  delete-vs-edit are proven live; returning-device safety and
  deletion-log cleanup are the next phase gate before any real UI.
- Layer: Core lifecycle and sync engine, Data provider contract,
  and the synthetic proof surface; scope recorded in DECISIONS.md.
- User impact: new proof controls for Refresh devices, Create
  proof snapshot, Clean up deletion log, and Deactivate/Reactivate
  selected device. Synthetic proof page only; no real data UI.
  Snapshot creation is explicit for proof, not weekly automation.
- Tests/QA: `npm run verify`, including cleanup blocked by a
  lagging device and by a missing snapshot, cleanup after all
  active devices plus snapshot, deactivation unblocking without
  silent reactivation, concurrent operation appends, returning
  stale-device merge, no silent resurrection after cleanup, and
  conditional OneDrive delete in the documented-behaviour fake.
  Live returning-device and cleanup proof still requires the owner
  on PC and mobile.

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
