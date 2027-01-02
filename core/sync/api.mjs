// PIXIE core/sync/api: public sync-engine API and state snapshot.
// Export/import validates into temp maps before replacing live
// state. Installed last on shared ctx/S.
import { normalizePage } from '../page.mjs';

// ctx-contract: requires=bumpLocal,deviceId,dirtyIds,dirtyPages,isDirty,pull,push,resolveWith,state install-requires=- provides=-
export function createSyncApi(ctx) {
  const S = ctx.state;
function exportState() {
    return {
      base: [...S.base.entries()].map(([id, entry]) => [id, { page: entry.page, rev: entry.rev, id: entry.id ?? null }]),
      // Clean pages share the base object; store a marker instead
      // of a second full copy so a large library fits local storage.
      local: [...S.local.entries()].map(([id, page]) => [id,
        S.base.get(id)?.page === page ? { sameAsBase: true } : page]),
      absent: [...S.absent],
    };
  }
  function importState(state) {
    // Validate into temp maps first: a malformed blob must not
    // leave a half-imported session that the next persist cements.
    const nextBase = new Map(); const nextLocal = new Map(); const nextAbsent = new Set();
    for (const [id, entry] of state?.base ?? []) nextBase.set(id, { page: normalizePage(entry.page), rev: entry.rev, id: typeof entry.id === 'string' ? entry.id : null });
    for (const [id, page] of state?.local ?? []) {
      if (page?.sameAsBase === true) {
        const known = nextBase.get(id);
        if (!known) throw new Error(`local page ${id} references missing base`);
        nextLocal.set(id, known.page);
      } else nextLocal.set(id, normalizePage(page));
    }
    for (const id of state?.absent ?? []) nextAbsent.add(id);
    S.base.clear(); S.local.clear(); S.absent.clear(); S.localVersions.clear();
    for (const [id, entry] of nextBase) S.base.set(id, entry);
    for (const [id, page] of nextLocal) S.local.set(id, page);
    for (const id of nextAbsent) S.absent.add(id);
  }

return {
    deviceId: ctx.deviceId, pull: ctx.pull, push: ctx.push, resolveWith: ctx.resolveWith, exportState, importState, isDirty: ctx.isDirty, dirtyIds: ctx.dirtyIds, dirtyPages: ctx.dirtyPages,
    getLocal: (id) => S.local.get(id) ?? null,
    listLocal: () => [...S.local.values()],
    listBase: () => [...S.base.values()].map((entry) => entry.page),
    setLocal: (page) => { const normalized = normalizePage(page); S.local.set(normalized.id, normalized); ctx.bumpLocal(normalized.id); },
    baseRev: (id) => S.base.get(id)?.rev ?? null,
    baseItemId: (id) => S.base.get(id)?.id ?? null,
    basePage: (id) => S.base.get(id)?.page ?? null,
    isAbsent: (id) => S.absent.has(id),
    markAbsent: (page) => {
      S.local.set(page.id, { ...page, deleted: true }); ctx.bumpLocal(page.id);
      S.base.delete(page.id);
      S.absent.add(page.id);
    },
  };

}
