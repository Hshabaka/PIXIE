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
