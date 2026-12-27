# PIXIE content operations map

Independent PIXIE design. Interaction names were inventoried from
owner-approved summaries only; no other app code or shape was used.
Shape/UI is later. This map is the performance/conflict gate for
content operations before shape.

## Rules

- One page is one plain file: `pages/<stable-id>.json`.
- Rename/move never changes id or filename.
- Ordinary one-page edit budget: Push 3 Graph requests
  (pages index + overlapped device-active stat + conditional PUT);
  remote Pull 2 (pages index + changed page content).
- Independent scalar/set fields merge three-way. Divergent edits
  to the same scalar/line are visible conflicts. Delete versus
  any content/metadata/relation edit is a visible conflict.
- No silent overwrite, cascade delete, resurrection, or repair
  rewrite of stored links.

## Operation map

| Operation | Stage | Storage/write | Merge/conflict | Budget |
|---|---|---|---|---|
| Create page/node | Core now | New page file, create-only upload | Existing id collision fails create-only | Warm 3 Graph + 0 direct |
| Edit text/line | Core now | Same page file | Different lines merge; same line conflicts | Push 3 / Pull 2 |
| Rename | Core now | `title` in same file; stable id/path | Same-field divergent rename conflicts | Push 3 / Pull 2 |
| Icon/color | Core now | `icon`/`color` tokens in same file | Independent merge; divergent same field conflicts | Push 3 / Pull 2 |
| Parent/child move, indent/outdent | Core now | `parentId` in child file only | Divergent parent conflicts; cycle/missing/deleted parent held before upload | Push 3 / Pull 2 |
| Reorder siblings | Core now | Numeric `order` in moved page; tie-break id | Divergent order for same page conflicts; concurrent inserts deterministic | Push 3 / Pull 2 |
| Duplicate | Core primitive now; UI later | New stable id/page file; copied relations, not deleted/done | Create-only collision guard | Warm create budget |
| Delete/restore page | Core now | Deleted flag + numbered operation + presence | Delete-vs-edit conflicts; children reparent by default, cascade only by explicit choice | Warm explicit 4 Graph + 0 direct (~3 rounds); via syncAll 5 Graph + 0 direct |
| Delete parent with children | Core now, owner decision 2026-12-27 | After delete syncs, live direct children stored parent moves to nearest live ancestor (grandparent first) or root | No cascade by default; cascade only explicit choice; restoring parent does not move children back; concurrent child edit merges, concurrent child move conflicts | Delete budget + 1 conditional PUT per moved child via syncAll |
| Tag assign/remove | Core now | Tag ids in page file | Three-way set merge | Push 3 / Pull 2 |
| Tag create/rename/color/delete definition | Core now | Separate `tags/<stable-id>.json` definition (name/icon/color/tombstone); assignments keep stable tag id, rename rewrites no pages | Independent fields merge; same-field and delete-vs-edit conflict; assigned delete blocked with count, explicit unassign-all only; concurrent assign-vs-delete held, assignment preserved, restore or unassign | Refresh explicit, or unknown-id in background after page sync (remote tag/date Pull stays 2): 1 tags-index + changed contents (warm explicit 1); create stat + small create-only PUT; warm edit/rename/delete/restore stat + PUT (2); blocked delete 0; unassign-all Pull + 1 PUT/page + tombstone PUT; warm no-change sync stays 1 |
| Date/time | Core now | `date` in page file | Divergent date conflicts | Push 3 / Pull 2 |
| Task done/reminder/repeat | Core fields now; delivery later | `taskDone`, `reminderAt`, `repeat` in page file | Independent merge; divergent same field conflicts; notification delivery is surface adapter | Push 3 / Pull 2 |
| Tabs/classifications | Core field now; definitions/UI later | `tabId` in page file; tab definitions separate later | Divergent tab conflicts; rename definition does not rewrite pages | Assign Push 3 / Pull 2 |
| Links/backlinks | Core field now; graph UI later | Outgoing `links[]` in source page; backlinks derived locally | Three-way set merge; missing/deleted target explicit, never auto-delete link | Push 3 / Pull 2 |
| Search/filter | Later feature, derived | Local incremental index from synced pages; no cloud write | Rebuild from page files; filters read live definitions | 0 sync requests |
| Tree-list / graph view | Later shape, owner direction 2026-12-27 | Primary indented tree-list derived from parent/order/tags/date; graph secondary derived from parent/links/order; laptop multi-panel, mobile single-column | No stored view file to conflict; cycle/orphan issues explicit | 0 sync requests |
| Attachments/media | Later feature | Bytes in `media/`; page holds attachment ids later | Upload resumable/conditional; delete only after reference/operation rules | Separate upload; page reference Push 3 |
| Cloud files | Later feature | `cloud-files/` bytes + page reference later | Large concurrent upload needs post-commit verification/resume proof | Separate upload |
| Bulk move/tag/delete | Later feature | One write per changed page; parents before children | Per-page conflict/partial result explicit; no all-or-nothing claim | Formula: index/stat shared + 1 PUT/page; delete lifecycle per transition |
| Offline/concurrent edit | Core now | Local-first page + exact base | Three-way merge or visible conflict; conditional PUT race re-review | Merge 4; conflict detection 3 |
| Import | Later feature | Validate schema/tree, assign/preserve ids explicitly, write pages | Collision/cycle/orphan report before upload | Formula by page count |
| Export/backup | Core snapshot now; export UI later | Plain page files + Friday snapshot in `backups/` (retention latest 4 weekly, then monthly 6) | Snapshot is deletion-coverage proof, not a page-content restore; restore reviewed, no silent overwrite | Snapshot small create-only PUT + content readback from reviewed state |
| Restore backup | Later feature | Reviewed page writes + operation accounting | Per-page conflict report | Formula by changed pages |
| Account/device/settings | Core now | Presence cards + local settings model; OneDrive reference, live Dropbox one-way mirror, account-binding quarantine | Deactivated upload blocked; explicit reactivate | Active stat overlapped in Push budget |
| Voice/record capture | Later feature | Audio in `records/`; page/task reference | Capture deduplication id required | Separate upload + page create |

## Relation invariants

- Self-parent is invalid at normalization.
- UI parent choices exclude self and descendants.
- Before a changed parent link uploads, candidate tree includes
  exact held remote pages from Pull. A cycle or missing/deleted
  parent becomes a visible held conflict and writes nothing.
- A cycle already in cloud (direct pushes without Pull) is
  detected on Pull, stored links are preserved, and the smallest
  cycle id is deterministic effective root until explicit move.
- Missing/deleted parent: child stays active at effective root,
  stored parentId preserved, issue explicit. Choices are Root,
  another parent, or restore parent.
- Delete parent (owner decision 2026-12-27): no cascade by
  default. After the delete is proven synced/resolved, live direct
  children move to the nearest live ancestor (grandparent first)
  or root by stored conditional writes. Cascade requires an
  explicit choice. Restoring the parent does not move children
  back. Legacy/concurrent incomplete states remain explicit
  orphans at effective root until repaired by a later delete push
  or explicit move.
  issue, with zero child writes.

## Schema

Schema 3 adds `icon`, `color`, `parentId`, `order`, `tabId`,
`links`, `taskDone`, `reminderAt`, and `repeat` to schema 2
`title`, `lines`, `tags`, `date`, and `deleted`. Schema 1/2 parse
with root/no-icon/default metadata and upgrade on next write.
