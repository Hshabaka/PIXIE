// PIXIE core: sync engine over the provider contract.
// OneDrive is the single reference store. Writes are conditional
// on the revision last read: a device that edited offline merges
// three-way against the version it started from, or surfaces a
// conflict. Independent edits merge; same-line edits and
// delete-vs-edit are shown to the user, both versions preserved.
import { pagePath, parsePage, serializePage } from './page.mjs';
import { mergePages } from './merge.mjs';

export function createSyncEngine({ store, deviceId }) {
  // base: pageId -> { page, rev } as last synced with the store.
  const base = new Map();
  const local = new Map();

  async function pull() {
    const paths = await store.list('pages/');
    const pulled = [];
    for (const path of paths) {
      const entry = await store.read(path);
      const remote = parsePage(entry.text);
      const known = base.get(remote.id);
      if (known?.rev === entry.rev) continue;
      const mine = local.get(remote.id);
      const dirty = mine && known && serializePage(mine) !== serializePage(known.page);
      if (!dirty) {
        local.set(remote.id, remote);
        base.set(remote.id, { page: remote, rev: entry.rev });
        pulled.push(remote.id);
      }
    }
    return pulled;
  }

  async function push(page) {
    local.set(page.id, page);
    const path = pagePath(page.id);
    const known = base.get(page.id);
    try {
      const { rev } = await store.write(path, serializePage(page), known?.rev ?? null);
      base.set(page.id, { page, rev });
      return { status: 'synced', rev };
    } catch (error) {
      if (error.code !== 'rev-mismatch') throw error;
      const entry = await store.read(path);
      const remote = parsePage(entry.text);
      const ancestor = known?.page ?? { ...page, title: '', lines: [], deleted: false };
      const merged = mergePages(ancestor, page, remote);
      if (!merged.ok) return { status: 'conflict', conflicts: merged.conflicts, local: page, remote };
      const { rev } = await store.write(path, serializePage(merged.page), entry.rev);
      local.set(page.id, merged.page);
      base.set(page.id, { page: merged.page, rev });
      return { status: 'merged', rev, page: merged.page };
    }
  }

  return {
    deviceId, pull, push,
    getLocal: (id) => local.get(id) ?? null,
    setLocal: (page) => local.set(page.id, page),
    baseRev: (id) => base.get(id)?.rev ?? null,
  };
}
