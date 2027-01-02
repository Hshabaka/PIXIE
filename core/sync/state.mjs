// PIXIE core/sync/state: sync-engine local/base/absent state.
// Serialized-page cache, dirty judgement, conflict result shape.
// Installed by sync-engine.mjs on one mutable state S + shared ctx.
import { serializePage } from '../page.mjs';

// ctx-contract: requires=state install-requires=state provides=bumpLocal,conflict,dirtyIds,dirtyPages,isDirty,serializedPage
export function installSyncState(ctx) {
  const S = ctx.state;
const bumpLocal = (id) => S.localVersions.set(id, (S.localVersions.get(id) ?? 0) + 1);
  // Page objects are replaced, never mutated in place, by every
  // engine/session write path. Cache each object's exact serialized
  // form once so dirty scans over a large library are comparisons,
  // not a full re-serialization of every page on every render/sync.
  const serialized = new WeakMap();
  function serializedPage(page) {
    let text = S.serialized.get(page);
    if (text === undefined) {
      text = serializePage(page);
      S.serialized.set(page, text);
    }
    return text;
  }
  function isDirty(id, page = S.local.get(id)) {
    if (!page) return false;
    const known = S.base.get(id);
    if (known) return page !== known.page
      && ctx.serializedPage(page) !== ctx.serializedPage(known.page);
    if (S.absent.has(id)) return !page.deleted;
    return true;
  }
  function dirtyIds(excludeId = null) {
    const ids = [];
    for (const [id, page] of S.local) {
      if (id !== excludeId && ctx.isDirty(id, page)) ids.push(id);
    }
    return ids;
  }
  function dirtyPages(excludeId = null) {
    const pages = [];
    for (const [id, page] of S.local) {
      if (id !== excludeId && ctx.isDirty(id, page)) pages.push(page);
    }
    return pages;
  }

  function conflict(page, remote, remoteRev, reason, remoteId = null) {
    return {
      status: 'conflict', reviewed: true, reason,
      conflicts: [{ line: -1, reason }], local: page, remote, remoteRev, remoteId,
    };
  }
  Object.assign(ctx, { bumpLocal, serializedPage, isDirty, dirtyIds, dirtyPages, conflict });
}
