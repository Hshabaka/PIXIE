# PIXIE — Decisions

## 2027-01-02 — One code line: the live line is the official line

The live line (`live-0.6.57`) is the official, protected product line by
owner decision, superseding the earlier promotion-to-`main` plan in the
same release cycle. CI runs on every push to `live-0.6.57` and on every
pull request, and the gate asserts that trigger exactly. The superseded
preview line that held the `main` name is closed: it is preserved on an
archive branch, is not merged forward, and receives no new work. Work
branches from and merges back to `live-0.6.57` only. Repository settings
are owner-only: the owner points the default branch (which the existing
protection ruleset targets) and GitHub Pages at `live-0.6.57`, then
deletes the old `main` branch.

The folder flag is part of the page record from schema 4. Schema 3
records that already carry it as an extra field parse unchanged and are
upgraded on their next write; older builds meet schema 4 as an
unsupported-schema error instead of silently dropping the flag in merge.

## 2027-01-02 — Navigation is a view over the synced pages and tags

Folders are pages that hold other pages, not a second record type: a folder
row is a page with a child count, its name is the page title, and deleting it
goes through the existing page delete, deletion log, backup and sync path.
Hashtags are the tag definitions that already live in Settings, read through
the same tag session, so the sidebar cannot drift from the tag list and no
parallel list exists. Tasks are pages carrying a tag marked as a task tag.
The navigation layer (ui/app/nav-render) owns only the view state: which
scope the list shows, whether the sidebar is open, and which mobile mode is
active. Every visual value still comes from Theme tokens.

## 2026-12-26 — Fresh start, foundation first

The project restarts in a clean repository under the same binding
rules. The sync foundation is built and proven before any UI.
Synthetic data only until the foundation passes on real devices.

## 2026-12-26 — OneDrive is the single reference store

OneDrive holds the truth: organized folders inside the app folder
(see `ONEDRIVE-LAYOUT.md`), one plain JSON file per page, writes
conditional on the revision last read. A second provider may later
hold a backup mirror only; it is never a second reference and its
copies never resurrect deleted data.

## 2026-12-26 — Merge rule

Two devices editing the same page offline merge three-way against
the last synced version. Different places merge automatically.
The same line, or delete versus edit, is a visible conflict with
both versions preserved. The app never decides silently.

## 2026-12-26 — Deletion lifecycle

Soft delete is a flag on the page. Permanent delete and restore
are numbered operations in a shared log behind the scenes. Each
device has one presence card recording the last operation it
applied. Cleanup happens with the weekly snapshot, only for
operations every active device applied. A deactivated device
leaves the active set; its edits are never pulled again. A card is
never retired automatically: a device that dies or is wiped stays
active until the owner disconnects it by hand, which is the safe
direction, and a returning device reviews conflicts before its
first upload.

## 2026-12-26 — Sign-in and OneDrive adapter contract

Sign-in is authorization code flow with PKCE (S256) as a public
client: no secret exists. Scopes are `openid`, `profile`,
`offline_access`, and `Files.ReadWrite.AppFolder` — the app
folder only, never the whole drive. Returned scopes are accepted
as a superset of the required scope, because Microsoft returns
previously granted scopes and rejecting extras breaks sign-in.
Tokens stay in device storage, never sync, and are never logged.

Writes use upload sessions. Create-only uses
`conflictBehavior: fail`; updates carry `If-Match` with the
revision last read; every write is read back and compared before
it is reported as saved. Known limit, stated plainly: Graph
documents `If-Match` at upload-session creation, not an atomic
recheck at commit, so an edit landing during the short upload
window is not proven impossible. The window is minimized and
the read-back verifies our bytes; a two-device live test is
required before real data depends on this.

## 2026-12-26 — Lifecycle proof scope and cleanup semantics

The returning-device and deletion-cleanup gate is one synthetic
proof change across Core, Data, and the proof surface, because the
scenario cannot be proven in one layer alone. Presence cards are
`devices/<deviceId>.json`; delete/restore operations are immutable
numbered files under `trash/`, allocated by a conditional sequence
file so concurrent appends cannot reuse a number and cleanup cannot
reset numbering. A proof snapshot is created explicitly under
`backups/`; weekly automation is decided below. Cleanup
removes an operation, and the deleted page marker when its latest
operation is that eligible delete, only after every active device
applied it and a snapshot covers it. Deactivation is explicit: a
deactivated device may pull/review, uploads stay blocked, normal
sync never reactivates it, and rejoining requires explicit
reactivation. A returning device reviews current cloud state before
upload; a cleaned-up deleted page becomes a visible conflict, never
a silent resurrection. Cleanup empties the log without erasing
accounting: the operation watermark remains recoverable from the
sequence file and snapshot coverage. Only after a returning device
explicitly accepts the cleaned permanent deletion, or a clean Pull
confirms that state, does its presence card advance to that
watermark. A held edit or unresolved conflict does not acknowledge
it, and acknowledgement never resurrects the page or rewrites the
log.

## 2026-12-26 — Sync content and settings before shape

Shape and full UI are deferred. The current surface is sync and
its content/data model: Home has at most two test input lines, and
User/Login/Settings is one structured list backed by one persisted
settings model. Account/session, device identity/status, OneDrive,
Dropbox, sync behaviour, and diagnostics are sections of that
foundation, not scattered command buttons. Secrets never enter the
settings model. PWA, Android, and local single HTML are surfaces
from one shared Core/Features/UI source with adapters only; the PWA
is currently a minimal installable/offline shell. Android and local
HTML come last, after the app/shape, and Microsoft `file://`
redirect/session limits must be solved and tested explicitly before local HTML is claimed.

## 2026-12-26 — Scoped fast sync hard rule

Normal sync never searches or scans all OneDrive and never scans
the whole PIXIE app folder on every update. It stays inside the
app folder and known folders/IDs/paths, uses the cached page index
and revisions plus provider delta/change tracking within that scope
where supported, and fetches only changed pages/records. A full
index build is first-time or recovery only, separated from normal
updates. Speed work is measured first and may use bounded parallel
independent reads, revision/children caching, local-first background
sync, and off-critical-path mirror/device work. Conditional writes,
three-way merge, visible conflicts, deletion guards, and returning
-device review do not weaken for speed. Seconds-level performance
is claimed only after measurement on real devices.

## 2026-12-26 — Dropbox one-way mirror preparation

OneDrive remains the single sync reference. Dropbox is a one-way
live backup mirror only: it never resolves conflicts, never feeds
sync decisions, and never resurrects deleted data. Mirror scope is
the known PIXIE folders only. Browser PKCE needs no app secret. On 2026-12-26 the owner
registered scoped App-folder app PIXIE_Sync, added the PIXIE
redirect URI and the four files.metadata/content read/write
scopes, and supplied its public app key, now configured in
`data/dropbox-auth.mjs`. No secret was supplied or stored, and
Dropbox is not done without live connect/mirror evidence.

## 2026-12-26 — Core surface placement and 9490 ms Pull correction

Home stays clear during core building: test input lines, necessary
test actions, and one notification/status line only. The top-right
user icon shows whether OneDrive and Dropbox are connected and
contains the Settings entry. Settings opens with all tabs on the
left and the selected tab content on the right. Mobile is compact
and touch-friendly; laptop uses its available width with a wider
Home/settings layout, never a stretched mobile column. Both use
the same Core/Features/UI source and Theme-owned responsive
tokens, respecting Data -> Core -> Features -> UI -> Theme.

The first live settings-foundation Pull measured 9490 ms with zero
pages listed/fetched. Profiling showed repeated layout discovery,
two presence writes, and watermark work reading operations and
snapshot contents on a no-change Pull. The correction caches known
app-folder IDs on the device with stale-cache recovery, throttles
presence heartbeat writes, preserves the existing device name,
reads the watermark from the sequence plus trash names, reuses the
reviewed page entry during Push, and makes a warm no-change Pull
touch only the scoped `pages/` index. Diagnostics now break down
layout/index/fetch/presence/watermark time and Graph request
counts. Seconds-level live performance remains unproven until the
owner retests on mobile and laptop; no safety rule weakens.


## 2026-12-26 — Content relations before shape

Parent/child, rename, icon, color, order, tab classification,
links, and task fields are core page-file data, not shape. They
share the ordinary one-page conditional write and request budget.
Cycles and missing/deleted parents are explicit held/orphan
states; stored links are never silently repaired and children are
never cascade-deleted by default. The owner later decided the
delete-parent rule on 2026-12-27 (children to grandparent/root,
cascade explicit only); see that section below. The full independently designed operation map is
docs/CONTENT-OPERATIONS.md.

## 2026-12-27 — Display direction and delete-parent rule

Owner direction after reviewing concept images (shape details still
deferred): the primary daily view is an indented tree-list (parent
above, children below with node lines, tags/date/reminder/status on
the row); the relationship graph is a secondary view. Laptop uses
multi-panel layout; mobile uses a single-column tree-list with page
detail opened full-screen or as a sheet, because laptop-density
panels do not fit a phone. Same Core/Features data and Theme tokens;
no separate mobile logic. Outliner/graph are later shape work,
after foundation review and before Android/local HTML.

Deleting a parent does not cascade by default. Once the parent
delete has synced (or an explicit deleted resolution is proven),
live direct children move to the grandparent — more generally the
nearest live ancestor — or to root when none exists, by stored
conditional page writes. Children do not move while the delete is
local-only or conflicted. Cascade deletion of descendants happens
only when explicitly chosen. Restoring a parent later does not move
children back. This replaces the earlier preserve-as-orphan default;
orphan/effective-root remains the explicit fallback for legacy or
concurrently incomplete states.

## 2026-12-26 — Shared-origin trust boundary (closed 2026-12-27: stay on GitHub Pages)

PIXIE is served from a path on the owner's GitHub Pages user site.
Browser storage is per-origin, not per-path, so any script running
on any sibling project on that origin could read PIXIE's stored
tokens and local page state. No in-code change removes this; only
a dedicated origin (custom subdomain) isolates PIXIE, and it also
unlocks real response headers (frame-ancestors, referrer policy)
that meta CSP cannot set. Superseded by the 2026-12-27 decision
below to stay on GitHub Pages: the shared origin is the documented
trust boundary, and sibling
projects on the same origin must be treated as trusted code.
Mitigations already in place: PKCE + state, scope deny-list for
broad file/mail grants, Dropbox scope subset and folder allowlist,
no DOM XSS sinks, script-src 'self', redirect query scrubbing.

Account binding was the related open item; it is now decided and
built (see below).

## 2026-12-27 — Weekly automation and snapshot retention

Weekly snapshot runs Friday 09:00 device-local time and catches
up on the next open when the app was closed. A snapshot already
landed at or after the due instant satisfies that week, so two
devices do not duplicate it. Guarded cleanup runs automatically
after the snapshot, with the deletion guard unchanged: every
active device must have applied the operation and a snapshot must
cover it; a lagging device blocks cleanup visibly and it retries
on a later open, online return, or focus. Snapshot retention
keeps the latest four weekly snapshots, then one per calendar
month for six months. The newest snapshot covering an incomplete
deletion is never deleted. Settings > Automation exposes the
three toggles, schedule/status, and Run automation now.

## 2026-12-27 — Stay on GitHub Pages; account binding quarantine

Owner decision: stay on free GitHub Pages, no custom domain. The
shared-origin trust boundary above stands; cloud data lives in
OneDrive, so clearing browser site data only removes local
session/state, which re-downloads on sign-in.

Account binding: device-local state binds to the Microsoft
account identity (tid:oid from the id_token) and the Dropbox
account_id. Signing into a different account on the same browser
profile quarantines the old local state: sync, automation, and
the Dropbox mirror pause, nothing uploads into the new account
and nothing is erased, until the user explicitly chooses
continue-with-new-account (old local state erased, new account
loaded; for Dropbox only mirror state resets) or
return-to-previous-account (new session signed out, old local
state kept). No automatic wipe. Sessions stored before binding
verify identity once (Microsoft refresh id_token, Dropbox
get_current_account) before any sync or mirror; identity-less
sign-in fails closed. Any Microsoft account may use the hosted
app with its own OneDrive app folder; the app registration stays
the owner's, and deleting it would stop sign-in for everyone
while their cloud files remain theirs.

## 2026-12-27 — Foundation audit gate before shape

Owner ordered a full rules/layers/QA-QC audit and a 100% foundation
exit before shape, so sync is not reopened during shape work. The
audit fixed restore-vs-edit merge loss, cleanup partial-failure and
stale snapshot coverage, cross-tab auth/account/local-state races,
automation stalls, and layer leaks (composition root in `app/`,
adjacent-layer gate). Snapshot remains deletion-coverage proof, not
page-content restore; restore is a later feature and its restore
test is required once it exists — this is the recorded exception to
the release restore-test wording until then, expiring when restore
ships. Shape (outliner primary, graph secondary) is next; Android
and local HTML remain last.

## 2026-12-27 — Outline connector, dot, selection division

Owner design direction: near-black minimal. The parent-child
connector is a straight vertical line joined by a quarter-circle
elbow to a straight horizontal line into the row dot — not a
free curve. The dot before each row carries the color of that
row's tag, never a random color. A hollow circle right of each
row selects it for settings/actions; tapping the text opens the
focused page with all children below it. Division is binding:
connector color, elbow radius, tag palette, selection icon, and
row arrow are each one Theme token or one `ui/outline/`
component, so any of them changes in seconds without touching
sync, features, or sibling components.


## 2026-12-27 — Mandatory mitigation plan for every AI

Owner ordered a full mitigation plan after stacked Settings
styling, static status claims, and scattered responsibilities
passed green gates. `docs/MITIGATION-PLAN.md` (M01-M17 plus the
unknown-case protocol) is binding on the maintaining agent, any other AI, and
every maintainer. Guards must be seeded to prove they fail;
waivers require code, reason, expiry, and product approval;
data loss, silent overwrite/resurrection, secret exposure, and
scope widening cannot be waived.

## 2026-12-27 — Enforced QA/QC gate on every merge/publish

Owner ordered automatic enforcement with no per-change
reminders: code that violates the QA/QC clauses must not merge
or publish, and the failure must send the author back to fix
their work. The required `test-and-check` CI check therefore
runs the PR gate (`tools/pr-gate.mjs`) against the PR body and
diff, on top of the registry/structure/icon/theme/mitigation
gates. Remaining owner-only ruleset locks: require review from
Code Owners (so the gate files themselves cannot be weakened
unseen) and require branches to be up to date before merging.
Browser E2E inside CI additionally needs the workflow file
updated by the owner (Node 22 plus an E2E step), because the
connector cannot write workflow files.


## 2026-12-27 — QA/QC audit gate strengthening

The line-by-line audit found gate claims exceeding gate checks
(waiver validation, PR classification/approval defaults, strict
version shape, stale E2E-in-CI wording). The gate is strengthened,
never weakened, in the same change that fixes the product defects
it missed. Browser E2E remains local evidence until the owner
uploads the workflow step; no document may claim it runs in CI
before that.

## 2026-12-27 — QA/QC audit closure and gate strengthening

- Deletion acknowledgement requires an appended operation record
  or a snapshot whose embedded operation index proves the claimed
  sequence; sequence allocation alone never acknowledges.
- Service-worker activation and reload are explicit-only through
  Check for updates; install never skips waiting.
- Stored colors are registered tokens; stored icons are
  registered names or one symbol grapheme.
- The mirror may use one scoped recursive index per provider
  (OneDrive app-folder delta, Dropbox app-folder recursive list);
  normal sync keeps its single pages index and Dropbox remains a
  one-way mirror, never a sync reference.
- Enforcement strengthened: M08/M12/M13/M14 tripwires, canonical
  QA/QC PR clauses, structured M15 unknown-case fields, waiver
  DECISIONS references, changelog template, SPEC row quality.
  E2E-in-CI requires the owner workflow change (Node 22 plus
  `npm run e2e` after verify): the connector workflow write was
  attempted and returned 403, so CI enforcement is not claimed
  until the owner lands that exact change.

## 2026-12-27 — QA/QC sibling corrections gate record (0.6.52)

Owner ordered publishing the sibling-sweep corrections. The
M05 gate is strengthened, never weakened: static buttons must
start disabled until live render derives their state, proved by
a seeded guard. Upload sessions are narrowed to personal
OneDrive hosts with redirects refused, and legacy stored
icon/color tokens are preserved on read/merge while new writes
must be registered.

## 2026-12-27 — Write division, and the version bump as the only gate touch (0.6.55)

Division only, no behaviour change: `writeOnce` keeps the decision path
and each branch it can take moves into its own named function. The one
enforcement-chain file this change touches is `package.json`, through
the mandatory version bump to 0.6.55; the gate itself is unchanged.
`Gate change:` and `Gate change approved:` on the pull request record
that, and approval is the owner's to give at merge, not something this
change claims on his behalf.

## 2026-12-27 — Old-build write fence (0.6.57)

- **Gate change:** `package.json` moves to 0.6.57 because production
  files changed, so the enforcement-chain rule applies and is
  recorded here. No gate file itself is edited.
- **Gate change approved:** pending the owner's approval at merge.
  The owner ordered this change in Telegram 279757210 after the
  review at 279720950 named the missing old-version fence.
- **What changed:** `core/version-fence.mjs` holds the record format
  and the decision, `features/pages/sync/version-guard.mjs` enforces
  it before every upload by wrapping the existing activation gate,
  and `app/registry.mjs` passes the build version into the session.
  The fence is one small `fence.json` in the app folder holding the
  newest version that has written; a build below it is blocked with
  an update instruction, keeps its dirty edits, and can still Pull.
- **What it covers:** every data upload (page push, tag definitions,
  delete/restore operations, snapshots). Presence and watermark
  writes are not fenced, and a session that already proved itself
  keeps writing if the floor rises while it is open; the next reload
  picks the new floor up. Both limits are stated in the CHANGELOG and
  the pull request rather than glossed over.
- **What it does not do:** it cannot stop a build that predates it,
  because such a build never reads the record. A stronger variant,
  writing a page schema the old build cannot parse, is a data-format
  change and is left for a separate decision.
- **Request cost:** the fence costs two Graph requests (resolve plus
  content) on the first upload of a session and one create-only
  write the first time a device syncs after this ships; later
  uploads in the same session pay nothing because the build version
  cannot change without a reload. The budget tests were updated to
  those exact numbers rather than relaxed: no bound was widened and
  no assertion was removed.
- **Evidence:** the new test file cannot import against the previous
  tree, so the seeded guard was proved inside this tree: with the
  fence check bypassed, four of its seven tests fail (including the
  blocked build uploading), and with the check in place all seven
  pass. Full verify and the three-size E2E are green.

## 2026-12-27 — E2E runner startup budget (0.6.54)

- **Gate change:** `package.json` moves to 0.6.54 because a
  production file changed, so the enforcement-chain rule applies to
  this pull request and is recorded here as it requires.
- **Gate change approved:** pending the owner's approval at merge. No
  approval is claimed beyond his order to fix PIXIE under the written
  QA/QC rules (Telegram 277892559).
- **What changed:** `tools/e2e.mjs` waits up to 60s (600 x 100ms) for
  Chrome to write `DevToolsActivePort` instead of 5s (100 x 50ms), and
  throws as soon as the Chrome child exits, naming the exit code or
  signal. The loud failure when Chrome never starts is kept.
- **Where it failed:** pull request #68, run 52153966117, both
  attempts, at the `npm run e2e` step with "Chrome did not expose
  CDP", before any check ran. The red runs on pull request #66 failed
  at `npm run verify`, so they are not evidence about this step.
- **Why this is not a weakened check:** no assertion, viewport or
  check changed, and the suite still fails when Chrome cannot start or
  when any check fails. Only an arbitrary startup deadline moved, and
  a dead browser is now reported instead of waited out.
- **Evidence:** new `tests/e2e-boot.test.mjs` fails against the
  previous runner and passes against this one; `npm run verify` and
  `npm run e2e` are green locally.


## 2026-12-27 — Browser E2E in CI, and the two defects it exposed (0.6.53)

Owner ordered fixing PIXIE under the written QA/QC rules (Telegram
277892559, after the QA/QC question 277856048). The change is
multi-layer by that order and is recorded here as QA/QC requires:
UI (focus restore), Theme (one mobile grid rule), `.github` (the
CI step), and docs.

- **The browser E2E runs in CI.** `npm run e2e` follows
  `npm run verify` in the same job on Node 22. This strengthens
  the gate and weakens nothing: the suite was already the only
  check that exercises real rendering, focus, and layout, and the
  earlier entry above recorded it as missing from CI. Changing the
  workflow still needs a DECISIONS entry and a "Gate change" line
  on the pull request, as the enforcement-chain rule requires.
- **Focus loss on Sync now is a defect, not a test flake.** Blink
  moves focus to `<body>` in a later task when the focused control
  becomes disabled, so a restore decided in the same task cannot
  see it. `ui/app/home-render.mjs` now holds the id and restores
  it after that move, and never takes focus back from a deliberate
  destination (conflict heading, page-state note, another control).
- **The 200% text overflow was hidden by the first failing size.**
  `tools/e2e.mjs` stops at the first failing viewport, so the
  laptop failure hid the mobile one. The mobile focused-editor
  track now may shrink below its content's intrinsic width.
  Changing the runner to run every size and report each result is
  a separate change, recorded here as the QA/QC exception it is:
  - Reason: the runner exits on the first failing viewport; fixing
    that alters the suite's contract and does not belong in a
    defect fix.
  - Scope: a run reports every size only when the earlier sizes
    pass; no size is ever reported green without being run.
  - Compensating check: the three sizes were run separately for
    this change (97 checks each, green), and the pre-change run
    showed the laptop failure and, separately, the mobile overflow.
  - Expiry: 2027-01-31, or earlier when the runner runs all three
    sizes and reports each result.

Evidence: local browser, three sizes, 97 checks each; `npm run
verify` green. One live confirmation remains after publish.


## 2026-12-27 — Graph storage hosts restored; CSP gate strengthened (0.6.56)

Live mobile evidence on 0.6.55: device-active-stat and pages-index
returned HTTP 200, then every page-read-content failed with Failed
to fetch and the local edit stayed preserved. Root cause: 0.6.52
removed SharePoint-family hosts from CSP connect-src and narrowed
upload-session URLs to 1drv hosts on the wrong assumption that
personal OneDrive storage uses only 1drv; the simulator was changed
to the same assumption, so green tests encoded the defect.

Decision: CSP and the upload-session check allow the Microsoft
storage hosts Graph returns for this account class —
SharePoint-family hosts, 1drv hosts, and the exact
my.microsoftpersonalcontent.com host. This restores the pre-0.6.52
SharePoint allowance and adds one exact personal-content host; it
widens no provider scope, sends no bearer token to the storage
host, and keeps redirect refusal on upload-session requests.
Gate change: the mitigation gate is strengthened, never weakened —
it now fails when CSP connect-src loses a required Graph content
host, proved by seeded removals. Gate change approved: owner
ordered the live defect fixed and published under the written
QA/QC rules; approval is recorded here and on the pull request.

## 2026-12-29 — Publishing the reorganised tree (0.6.82)

The tree at 3538623 is the same app live 0.6.65 serves, with its
code grouped by job: files that had been cut only to fit a line
count are whole again, files that stayed separate are separate
questions, and the two files that both drew and performed an
action are split. Containment was proved before publishing: every
file live ships exists in this tree (0 missing, 40 added), and
every function the 29 changed files no longer hold by name lives
in a named file here, with one rename (`syncedLabel` is now
`deviceSyncedLabel` in `ui/app/settings-render.mjs`, aliased back
on ctx).

The pull request that publishes it touches `AGENTS.md` and
`package.json`, which the PR gate counts as enforcement chain.
Neither changes how the gate works: `AGENTS.md` gained the
section "How code is divided", which records the owner's own
rules of 2026-12-29 (read the rules and the function registry
before writing code, one job per file, one layer per file, size is
a target and never a reason to split one job, every change says
what it depends on and what it affects), and `package.json` holds
the version bump to 0.6.82. No check, no mitigation rule, no
registry tool and no workflow is modified.
Gate change: none. The enforcement chain is untouched; the gate
that reads this file is the same one that demanded it.
Gate change approved: the owner approved publishing this tree
("of course publish it", Telegram 298851142), the independent
review returned CLEAR for 3538623 against 1bc6890 with no
behaviour difference, and the approval is recorded here and on the
pull request.

## 2027-01-02 — A tag carries two flags, and they belong to the tag

A tag definition gains `task` and `personal`, both booleans defaulting to false.
They are properties of the definition, never of a page, so a page carries the
meaning of every tag on it and renaming or recolouring a tag never rewrites a
page. A record written before the flags existed reads as neither, which is what
it meant; no schema bump and no migration are needed because the record keeps
unknown fields and the two new ones are optional.

Why: he asked for two switches on the Tags card, Task and Personal, and said
both should be filterable on their own and together. Putting them on the page
would have made "is this personal" a per-page answer that drifts from the tag
that gives it meaning, and a filter could then disagree with the tag list.

Consequences: the definition merge treats a flag like a name - the side that
changed it wins when the other did not, and because a flag is one bit it can
never conflict the way a rename can. features/tags/tag-flags.mjs owns the filter
question: a page matches when every chosen flag is carried by at least one of
its tags, so asking for both means a task tag and a personal tag, whether that
is one tag or two. No filter surface is drawn in this change; the rule is there
for the one that comes next. The version line in package.json moves to 0.6.83
and nothing in the enforcement chain changes: no rule, check, threshold,
workflow or binding document is touched.
Evidence level: local.

## 2027-01-02 — Theme round 2: drop lists, a black surface, more of everything

The Theme tab turns every choice into a square drop list and widens each one:
13 accents, 6 surfaces (Charcoal, Slate, Midnight, Black, Paper, Sepia - Black
is a true black page), 6 fonts, and four steps on text size, weight, line
spacing, corners, density, shadow, icon stroke and icon size. Text weight, line
spacing, corners, density and shadow are new theme variables; density sets the
row padding and spacing tokens, corners set the radius tokens. The switch tokens
now follow the accent and the surface, so every toggle in Settings takes the
theme instead of a fixed violet, and the tag rules sheet shadow is a token.

Why: his notes after using 0.6.85 - the theme must apply everywhere (the
switches ignored it), a black background option, dropdowns instead of pill
rows, more theme variables, and more options in each. No new enforcement rule
or workflow; the version line in package.json moves to 0.6.86.
Gate change: none. The enforcement chain is untouched.
Gate change approved: nothing in the gate to approve; the owner approved
publishing this tree ("go ahead", Telegram 338642596).
Evidence level: local.

## 2027-01-02 — Theme tab, compact

The Theme tab drops its section headings, helper lines and footnote: the eleven
drop lists sit in one three-column grid (two on a phone) with short labels, and
the zoom slider and Reset share one row under them. Same controls, same 44px
touch targets. Version line in package.json moves to 0.6.87.
Gate change: none. The enforcement chain is untouched.
Gate change approved: nothing in the gate to approve; the owner approved
showing before/after pictures first (Telegram 338793110).
Evidence level: local.

## 2027-01-02 — All Settings tabs compact

The compact treatment of the Theme tab applied to the rest of Settings: row
padding and margin, panel padding, panel head gap and footnotes are tighter,
and the panel no longer has a fixed minimum height. Row padding remains the
Theme density token. Version line in package.json moves to 0.6.88.
Gate change: none. The enforcement chain is untouched.
Gate change approved: nothing in the gate to approve; the owner asked for this
pass (Telegram 338856113).
Evidence level: local.

## 2027-01-02 — Smaller top bar, centred user icon

The header is shorter, the title smaller and the user button 44px with a 20px
icon (a header token, not the general icon size). The icon slot is a centred
grid so the icon sits exactly in the middle of the circle. Version line in
package.json moves to 0.6.89.
Gate change: none. The enforcement chain is untouched.
Gate change approved: nothing in the gate to approve; the owner asked for this
edit (Telegram 338891773).
Evidence level: local.

## 2027-01-02 — Edge-to-edge shell, no top bar

Body padding is zero and main is a full-width surface with no border or
radius, so the app fills the screen and only the device safe areas inset it.
The header loses its rule and its large title: the title is a small muted
label, the user button a plain icon without a circle frame, and Settings
panel headings are small muted labels. Version line in package.json moves to
0.6.90.
Gate change: none. The enforcement chain is untouched.
Gate change approved: nothing in the gate to approve; the owner marked the
dead space and the header up himself (Telegram 338919411, 338922580).
Evidence level: local.

## 2027-01-02 — Pixel-fidelity pass, and the edited time on the page record

The owner rejected the first 0.6.91 build against his approved mockups: the
screens had to match the images exactly in type, size, spacing, row structure
and page layout. The Home list, the navigation column and the mobile drawer
were rebuilt to the measured mockup values (249px sidebar on #070912, 32px
rows, 52px page cards, a 36px hero tile, 26px hero title, a 520x48 New page
bar with a 16px plus and an @ chip, a 78vw drawer, an 84px bottom bar with a
dot under the active icon and a hairline either side of the stretched word),
and the navigation and home chrome controls follow the mockup at 28-32px
instead of the previous 44px floor; Settings keeps its 44px floor.
The meta line under a page name ("Folder · edited 2h ago") needs a real
timestamp, so editedAt is now a field on the page record: createLocalPage
stamps it, setLocal restamps it only when a visible field changed, and
deletePage stamps the page and its cascaded descendants. It therefore rides
the same sync session and the same backup and delete records as the page, so
nothing bypasses or breaks PIXIE sync. The tag colour map is back as one
token map read by dots, swatches, chips and pills.
Gate change: none. The enforcement chain is untouched.
Gate change approved: nothing in the gate to approve; the owner asked for the
fidelity pass and for the edited time himself (5:15:04 and 5:15:46).
Evidence level: local.

## 2027-01-02 — Sidebar row menus and long-press drag

Every folder and page row in the navigation column now carries its own dots
menu: Rename, Change icon on a folder, Delete. The sidebar tree also lists the
pages a folder holds, so a page can be renamed or deleted from the sidebar
without opening its list. A row held for 400ms is picked up and dropped on a
folder (move in), between rows (order) or on Home (back to the root). A move
is one page write - the new parentId, plus an order that sits between the new
neighbours, so no other page is rewritten - and then the ordinary persist and
auto-sync, so it syncs, backs up and deletes like any other page edit. The
same parent-chain guard that stops a folder moving inside its own tree covers
the reorder path. Move up/down left the folder menu because the approved menu
does not show them; reordering is the drag.
Gate change: none. The enforcement chain is untouched.
Gate change approved: nothing in the gate to approve; the owner approved the
two proposal images and approved the build (message 339418795, 5:38 AM).
Evidence level: local.

## 2027-01-02 — No chrome buttons in the shell

The header's panel glyph and user avatar are removed outright: elements, icon
slots, the Settings opener handler, the focus return, the provider dots that
sat inside the user button, the Theme rules for the header buttons and the
dots, and every test that drove them. Settings is reached from the sidebar's
Account row; on a phone the list title is the drawer opener (a button with the
label Open navigation, disabled on a wide screen where the column is already
open). The sidebar keeps its own pin and collapse controls. Connection state
is unchanged in substance: it is the two live status lines in Settings, which
the header dots only duplicated. Version line moves to 0.6.92.
ui/app/user-dots.mjs is renamed ui/app/static-icons.mjs, since the provider
dots it was named for are gone and it now only paints the remaining slots; the
Settings close button returns focus to the Account row when the drawer is open
and to the list title when it is not, so focus never lands on a hidden element.
Gate change: tools/capture.mjs probe and the e2e and capture harness helpers
follow the new controls, so the seeded checks keep driving real elements.
Gate change approved: the owner marked both buttons red on the live build and
asked for real removal, code and assets included (message 339617909).
Evidence level: local.

## 2027-01-02 — Sidebar scrollbar is quiet until used

The sidebar list draws no scrollbar at rest and shows a 5px, trackless thumb
while the list is hovered or holds keyboard focus, so a long tree no longer
carries a bright chunky bar. Size and colour are theme tokens
(--pixie-scroll-size, --pixie-scroll-thumb, --pixie-scroll-thumb-hover) with a
value per surface (dark, slate, paper), so the bar follows any theme. Standard
scrollbar-width/scrollbar-color properties carry it everywhere; WebKit
pseudo-element rules cover engines without them. The owner chose this option (C) from
the three proposals (message 339752980). Theme layer only; no UI module changed.
Evidence level: local.

## 2027-01-02 — Settings is a popup; the sheet's remaining items land in 0.6.93

Settings leaves the page: `#settings-popup` opens from the Account row beside
the sidebar, holds the eight tabs and their panels, and closes on its close
button, Escape or a press outside it; focus returns to the Account row. The
old settings page markup, its `app-bar` back bar and its Theme rules are
deleted. The collapsed rail gets a single centred column (pin and collapse side
by side inside 56px, chevrons hidden, foot stacked). Theme gains a sidebar
surface and strong border per surface plus swatch colours for both drop lists;
pickers inside the popup open as a fixed sheet under their button so the popup
scroll box cannot cut them. A folder is a page with `isFolder`, so add-folder
makes a real row. A page opens in `ui/home/page-view.mjs` (name, created date,
tag chips, writing body). Layer placement: UI components draw, ui/app wires,
Theme owns every value. Evidence level: local.

## 2027-01-02 — Drop lists stay inside the popup; a phone gets a nav toggle

Two decisions in 0.6.94. First, the Settings drop lists stop opening as a
sheet pinned to the trigger's width: `placePanel` places the panel inside the
popup's own box, sized to the wider of the trigger and 176px and clamped to the
popup, with its height stopping at the popup edge and the list scrolling inside
it. A trigger-width sheet broke labels per character and ran over the work
area. The theme zoom row wraps and its range input can shrink, because that row
was wider than its card and pushed the popup into a horizontal scrollbar.
Second, the shell gains one navigation toggle in the work head for a phone:
`#nav-toggle` (menu glyph from the icon registry, 44px, aria-expanded, label
flipping between Open and Close navigation) opens and closes the drawer, and it
is hidden on a wide screen where the sidebar keeps its pin and collapse
buttons. Settings becomes a two-column grid, tab rail on the left and content
on the right, on both sizes, and Home centres its input bar with the list under
it. Layer placement: UI (index.html, ui/app, ui/settings/picker.mjs,
ui/icons.mjs) for the toggle and the panel placement; Theme only for the split
grid, the rail width and the centred input. Enforcement chain: the two theme
assertions and the version assertion in tests/app.test.mjs now pin the split
grid, the wider rail, the toggle in the markup and the centred input.
Evidence level: local.


## 2027-01-02 — Full audit fixes across layers in 0.6.97

The owner ordered every defect from the precise v0.6.96 audit fixed.
That scope necessarily spans Data, Core, Features, UI, Theme and
enforcement; it is approved as one release with each part kept in its
registered layer and file responsibility, declared ctx contracts, and
clause-by-clause QA/QC evidence. Graph is not part of this decision:
its design verdict is still the owner's. Snapshot content restore,
Android and local HTML remain later items, in that recorded order.
Evidence level: local unit, gate, simulator and browser evidence.
