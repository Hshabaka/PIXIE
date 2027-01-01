# PIXIE — Decisions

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
leaves the active set; its edits are never pulled again. A card
silent for three months may be retired automatically, and a
returning device reviews conflicts before its first upload.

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

## 2026-12-28 — Tag fields are a definition, not a page shape (0.6.58)

Product direction: a tag is dynamic. It defines, once, what it
collects, and every page carrying it shows those inputs. The
reference behaviour is a tag with a name, a color, a task flag and
typed fields; PIXIE recreates the behaviour in its own layers
rather than importing another codebase.

Decision, in two parts now and one part recorded for the next
change.
1. A field is a definition record: `{ id, name, type, options }`
   with a stable id and one of ten registered types (text, number,
   date, options, checkbox, link to page, URL, file, OneDrive link,
   Dropbox link). Renaming or retyping a field rewrites no page,
   because a page stores only the field id it carries through its
   tag. Field order is the definition order, the only order.
2. Field-list merge is three-way like every other definition
   property: independent additions, renames and retypes merge; a
   divergent property, or a field removed on one side while edited
   on the other, conflicts visibly. Nothing is silently chosen.
3. Recorded for the page side, not built in this change: values
   would live on the page as `values[tagId][fieldId]`, so filling a
   field is the same one conditional page write as a word edit, with
   no second sync path and no new request; and one rule would own
   the mapping the outline already depends on, the first date field
   of the first assigned tag driving the page date and the first
   checkbox of a task tag driving task done. The page-side design is
   still under review, so no page schema changes and no value is
   stored in this change.

Limits, recorded rather than hidden. A file, OneDrive or Dropbox
field will store a reference the user types; uploading and the
in-app viewer stay with the cloud-files work. Icon and color editing
stays in Settings > Tags; the Tags screen edits name, task flag and
fields. Evidence level: local. Not merged and not published until
the product owner approves.

## 2026-12-28 — Page field values live in the page file (0.6.59)

Values decided in 0.6.58 are built here. A value is stored at
`values[tagId][fieldId]` inside the page record, so filling a field
is the same one conditional page write as a word edit: no second
sync path, no new request kind, and a conflict on a value is the
same page conflict the user already knows. Shape is validated in
core/field-value.mjs; whether a value matches its field definition
is decided in core/page-values.mjs, which also owns the one mapping
the outline depends on (first date field of the first assigned tag
that defines one drives the row date; first checkbox of a task tag
drives done). The page record moves to schema 4, migrate-on-read.
Deferred on purpose: the Fields card sits under the page title at
every width in this change; the approved clean page header and the
desktop right-rail placement follow in the next change, so the page
keeps its labelled form for now. Evidence level: local.

## 2026-12-28 — The page is clean and the fields sit beside it (0.6.60)

The approved clean page is built here. The page header carries the
back control, the title, the pencil and the fields control; the text
reads as text; the lines under the page use the same row component as
Home. The labelled form is out of the read view and appears only in
edit mode, so the save path, the conflict path and the request budget
are the ones that already existed. The Fields card opens inline under
the title on a phone and becomes the right rail on a wide screen;
`#home-outline` is hidden while a page is open and the page view owns
the lines, so a row is never rendered twice. One writer per date: when
a tag supplies a date field, `pageDrivingDate` says so and the page
does not render its own date control; the date field's write already
sets `page.date` in core/page-values.mjs. Deferred on purpose: the
left outliner tree on desktop, which belongs to the graph change, and
the add-a-line control, which needs the create-child action from that
same change. Evidence level: local.

## 2026-12-28 — The PR gate deepens its own checkout

The enforced gate reads a pull request's own work with a three-dot
diff, and the required CI check starts from a depth-1 clone. On a
branch far enough ahead of its base (92 commits on PR 73) neither
side of a shallow fetch reaches the fork point, so the comparison
reports no merge base and the gate fails with a git error instead of
a finding about the change. The gate now deepens a shallow clone
before it fetches the two refs whole, and leaves a full clone alone.
Nothing is removed or relaxed: the same diff, the same clauses, the
same anti-tamper rules, now reachable on a long branch. Evidence:
local, with the failure reproduced in a depth-1 clone of the branch
and the fix verified on that same clone. Gate change:
`tools/pr-gate.mjs` and `tools/check.mjs`.

## 2026-12-28 — The graph is Home, the tree moves beside it

Home draws the pages as a graph instead of a list. A node is a page or
a tag a page carries, drawn as `# Name`; a parent edge joins a page to
its parent, a tag edge joins a page to its tag node, and a reference
edge joins two pages that link to each other. The page tree is not
deleted, it moves: a side panel on a desktop and its own Outliner
screen behind the page-list control on a phone, one set of rows in
whichever host is on screen. Layout is deterministic pixels, not
random placement: every node reserves its dot plus an estimated label
width, leaves take the next slot, a parent sits over the middle of its
children, and a tag node sits under the pages that carry it, so the
same pages always draw the same picture and a test can assert it. The
page-title and tag-color rules moved into `core/` so the graph feature
reads them from the model layer instead of reaching across to another
feature. Evidence level: local.

One selection, one add target. A row's selection circle, a graph node and
a page opened from either all write the same id, so the ring and the
circle always agree and + adds under the node both are showing; before
this, + preferred the graph's own id, so every add after the first nested
under the page it had just created whatever the tree had selected. Edge
kinds are drawn as the mockup draws them: parent 2px solid, tag 1px
solid, reference dashed, and the legend repeats those three swatches
vertically at the card's bottom left. Evidence level: local.

The cleanup pass is divided by phase, not by call site. `cleanup()` was
one 233-line function whose three phases (evidence, marker proof,
removal) could only be read by scrolling; it is now the orchestration
only, with `cleanup-evidence.mjs`, `cleanup-markers.mjs` and
`cleanup-removals.mjs` holding one phase each in the same directory. The
same division is applied to `pullInner` (pull-pending, pull-watermark,
pull-ack) and `pushOnePageInner` (push-guards, push-review, push-write) in
their own commits, so the three oversized functions read alike and a
reviewer can hold one phase at a time. Guards, removal order and request counts
are unchanged: markers first and proven absent before an operation
record is removed, partial progress reported as named failures.
Evidence level: local.

The Home graph is a canvas simulation, not a laid-out diagram. Ultima's live
graph is the reference he named, and its behaviour is what the new modules
reproduce: repulsion with a reach, springs at a rest length (tag lines longer
than parent lines), a gentle pull to the middle, damping and cooling, all in a
fixed 1/60s step so the motion is the same at 60Hz and 120Hz. The physics,
the isolation set and the framing are pure modules under features/graph; the
canvas, its input and its announcement are separate files under ui/graph, so a
change to one never reaches into another. The graph exposes a read-only
snapshot (positions, visible dots, drawn lines, view, cooling) because a canvas
has no DOM to query: the E2E verifies the picture through that snapshot and a
real pointer tap rather than by looking for elements. Theme keeps every colour
and the label size; the drawing reads them and hardcodes none.
Evidence level: local.

## 2026-12-28 — The graph hangs from a synthetic root, not from a page

The live graph draws a root node that is not a page: id `root`, kind `root`, label Home, added to every graph whether or not the library has pages. A page whose stored parent is missing or absent gets its parent line from that root, and the root itself has no parent line.

Why: Ultima always adds a root (`js/graph.js`) and joins a parentless page to its top anchor rather than to another page (`js/graph-model.js`). Deriving the anchor from the page list instead would let a rename, a delete or a reorder move it, and two devices holding the same pages in a different order would draw different pictures. Nothing about the anchor is stored, so every device draws the same graph.

Consequences: the root is selectable and isolatable like any node, but a tap or Enter on it never opens a page, and its announcement says root rather than offering to open it. A user who also has a page called Home sees both, which is honest: the page is theirs, the root is the anchor.

## 2026-12-28 — A graph label shrinks with the picture

A label keeps the Theme size down to 1.5x zoom and shrinks with the picture
below it, and the fit reserves label room in proportion. Behavioural reference:
Ultima draws its labels the same way. A fixed screen size drew full-size titles
over dots that had shrunk in a small fit, so a phone's titles piled on each
other while the dots read as specks.

## 2027-01-01 — The preview front end replaces the old page, graph and outline UI

The preview front end is now the app. Home, the picture, the page screen with its
lines and comments, the tag card, the task ring and the filter are the preview's
own, rebuilt on the app's modules: the graph reads a registered field set, every
graph callback goes through one view API, and every write goes through the
session and merge path the sync core already owns. Where a preview feature and an
app feature did the same job, the preview's is the survivor and the app's old
module is deleted with its tests: the old graph modules, the outline row and
edit-bar modules, and the page-view, page-children and fields-drawer modules.

Why: two implementations of one screen is how a file, a selector and a rule drift
apart. The preview carried the shape he approved, so it wins and the older one
goes rather than sitting beside it as dead code the gate would have to exempt.

Consequences: the field set is registered in one place and the schema migration
moves an older file up to it. A page with pages under it wears the count circle
and its children are drawn only when the view stands on that page. A finished
task page says so twice: the name struck through and the ring beside it. The task
count walks the whole branch, not the direct children. A comment stays with its
line when the line moves. The version line in package.json moves to 0.6.65 and
nothing in the enforcement chain changes: no rule, check, threshold, workflow or
binding document is touched by this release.
Evidence level: local.

## 2027-01-01 — The preview front end replaces the old page, graph and outline UI

The preview front end is now the app. Home, the picture, the page screen with its
lines and comments, the tag card, the task ring and the filter are the preview's
own, rebuilt on the app's modules: the graph reads a registered field set, every
graph callback goes through one view API, and every write goes through the
session and merge path the sync core already owns. Where a preview feature and an
app feature did the same job, the preview's is the survivor and the app's old
module is deleted with its tests: the old graph modules, the outline row and
edit-bar modules, and the page-view, page-children and fields-drawer modules.

Why: two implementations of one screen is how a file, a selector and a rule drift
apart. The preview carried the shape he approved, so it wins and the older one
goes rather than sitting beside it as dead code the gate would have to exempt.

Consequences: the field set is registered in one place and the schema migration
moves an older file up to it. A page with pages under it wears the count circle
and its children are drawn only when the view stands on that page. A finished
task page says so twice: the name struck through and the ring beside it. The task
count walks the whole branch, not the direct children. A comment stays with its
line when the line moves. The version line in package.json moves to 0.6.65 and
nothing in the enforcement chain changes: no rule, check, threshold, workflow or
binding document is touched by this release.
Evidence level: local.
