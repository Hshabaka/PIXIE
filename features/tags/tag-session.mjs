// PIXIE features/tags: tag definition session over tags/ scope.
// Definitions are explicit, conditional writes: create is
// create-only, edit/rename/delete/restore write with If-Match on
// the reviewed revision, and a revision mismatch re-reviews and
// three-way merges or conflicts visibly. Normal page sync never
// lists tags/: definitions refresh only on explicit request or
// when a synced page references an unknown tag id. That display
// refresh runs in the background after page sync returns, so a
// remote tag/date Pull stays pages-index + page content (2) and
// the assignment is already preserved on the fetched page; the
// warm no-change sync stays exactly one pages-index request.
// Budgets (Graph; direct upload PUT named separately):
//   explicit refresh: 1 tags-index + 1 content read per changed
//     or new definition; warm refresh with no change is 1.
//   create: device-active-stat + tag-write-put (small create-only PUT).
//   edit/rename/delete/restore warm: device-active-stat +
//     tag-write-put (2); after reload a tags-resolve-index may
//     precede the PUT (3). Rename writes no page files.
//   merge after a concurrent edit: + failed PUT + tag-stat +
//     tag-read-content + merged PUT (5 total); a same-field or
//     delete-vs-edit conflict stops at 4 with no overwrite.
//   field edit (add/rename/retype/remove/reorder, task flag): the
//     same definition write path, so the same budget as edit above;
//     a removed field rewrites no page and touches no value.
//   delete while assigned: blocked, 0 requests, count shown.
//   unassign-all then delete: active guard overlapped with Pull,
//     bounded-parallel (4) conditional page PUTs, then tombstone
//     PUT. The definition item id is persisted with its revision,
//     so after reload the tombstone needs no resolve listing; a
//     legacy entry without an id resolves it overlapped with Pull.
// Composition only: one mutable state S + shared ctx, installs
// features/tags/session/* responsibility modules in order.
import { installTagState } from './session/state.mjs';
import { installTagRefresh } from './session/refresh.mjs';
import { installTagWrite } from './session/write.mjs';
import { installTagDelete } from './session/delete.mjs';
import { installTagFields } from './session/fields.mjs';
import { createTagApi } from './session/api.mjs';

export function createTagSession({
  store,
  listPages = () => [],
  pushPage = null,
  pullPages = null,
  requireActive = async () => {},
  measured = (_operation, action) => action(),
  requestSnapshot = () => ({ ledger: [] }),
  requestDelta = () => ({ graphRequests: null, ledger: [] }),
} = {}) {
  const ctx = {
    store, listPages, pushPage, pullPages, requireActive, measured,
    requestSnapshot, requestDelta,
    state: {
      entries: new Map(), unresolved: new Set(), pendingUnknown: new Set(),
      conflicts: new Map(), refreshQueue: Promise.resolve(),
    },
  };
  installTagState(ctx);
  installTagRefresh(ctx);
  installTagWrite(ctx);
  installTagDelete(ctx);
  installTagFields(ctx);
  return createTagApi(ctx);
}
