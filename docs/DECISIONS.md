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
`backups/`; weekly automation is not claimed or built yet. Cleanup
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
