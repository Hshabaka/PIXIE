// PIXIE core: sync engine over the provider contract.
// OneDrive is the single reference store. A returning device reads
// and reviews the current cloud state before any upload: its stale
// offline edit is preserved, then merged three-way or shown as a
// conflict. Writes are conditional on the revision last read, and
// a page removed after deletion cleanup is never resurrected by a
// stale device without an explicit final choice.
import { normalizePage, pagePath, parsePage, serializePage } from './page.mjs';
import { mergePages } from './merge.mjs';
import { assertRecordFilename, recordIdFromPath } from './schema-registry.mjs';

export function createSyncEngine({ store, deviceId }) {
  // base: pageId -> { page, rev, id } as last synced with the store.
  // The provider item id travels with the exact base revision so
  // an explicit Push after reload can conditional-write directly;
  // If-Match still guards any cloud move since that base.
  // absent: pageIds known to be permanently removed from the store.
  const base = new Map();
  const local = new Map();
  const absent = new Set();
  const localVersions = new Map();
  const bumpLocal = (id) => localVersions.set(id, (localVersions.get(id) ?? 0) + 1);
  // Page objects are replaced, never mutated in place, by every
  // engine/session write path. Cache each object's exact serialized
  // form once so dirty scans over a large library are comparisons,
  // not a full re-serialization of every page on every render/sync.
  const serialized = new WeakMap();
  function serializedPage(page) {
    let text = serialized.get(page);
    if (text === undefined) {
      text = serializePage(page);
      serialized.set(page, text);
    }
    return text;
  }
  function isDirty(id, page = local.get(id)) {
    if (!page) return false;
    const known = base.get(id);
    if (known) return page !== known.page
      && serializedPage(page) !== serializedPage(known.page);
    if (absent.has(id)) return !page.deleted;
    return true;
  }
  function dirtyIds(excludeId = null) {
    const ids = [];
    for (const [id, page] of local) {
      if (id !== excludeId && isDirty(id, page)) ids.push(id);
    }
    return ids;
  }
  function dirtyPages(excludeId = null) {
    const pages = [];
    for (const [id, page] of local) {
      if (id !== excludeId && isDirty(id, page)) pages.push(page);
    }
    return pages;
  }

  async function pull({ onOperationSignal = null, onNoFetch = null } = {}) {
    // Scoped delta pull: only the known pages/ index is listed, with
    // revisions. Unchanged pages are not fetched. There is never a
    // search or scan of the whole drive or whole app folder here.
    const started = performance.now();
    const entries = store.listEntries
      ? await store.listEntries('pages/')
      : (await store.list('pages/')).map((path) => ({ path, rev: null }));
    const indexMs = Math.round(performance.now() - started);
    const fetchStarted = performance.now();
    const pulled = [];
    const held = []; // remote changed while a local edit is unsynced
    const heldEntries = {}; // id -> exact remote entry already fetched by Pull
    const absentNow = [];
    const newlyAbsent = [];
    const operationSignals = []; // delete/restore/absent transitions only
    const remoteIds = new Set();
    let fetched = 0;
    let unchanged = 0;
    const changed = [];

    for (const item of entries) {
      const id = recordIdFromPath('page', item.path);
      if (!id) {
        const error = new Error(`malformed page filename: ${item.path}`);
        error.code = 'malformed-page-filename';
        throw error;
      }
      remoteIds.add(id);
      const known = base.get(id);
      if (item.rev && known?.rev === item.rev) {
        if (item.id && known.id !== item.id) base.set(id, { ...known, id: item.id });
        absent.delete(id);
        unchanged += 1;
        continue;
      }
      changed.push(item);
    }

    // A changed page whose exact base was deleted (or which was
    // known absent and reappears), or a known page missing from
    // the index, is a likely restore/absent lifecycle transition.
    // Signal before fetching contents so the read-only watermark
    // check overlaps page fetches instead of running serially
    // after them (live mobile ack was 5025ms/6, almost fully
    // serial). Ordinary edits from a live base never signal here;
    // acknowledgement still waits for the proven transition and
    // clean state in the session.
    if (changed.some((item) => {
      const id = recordIdFromPath('page', item.path);
      return base.get(id)?.page.deleted || absent.has(id);
    }) || [...base.keys(), ...absent].some((id) => !remoteIds.has(id))) {
      onOperationSignal?.();
    }

    if (!changed.length) onNoFetch?.();

    // Independent changed pages are read with bounded parallelism.
    // All workers settle before a failure is thrown: an early
    // rejection (for example one page this build cannot parse)
    // must not abandon sibling reads mid-flight, because their
    // requests would land in the ledger after diagnostics already
    // snapshotted it, and pages that did fetch cleanly are applied
    // so the retry only refetches what actually failed.
    let cursor = 0;
    async function worker() {
      while (cursor < changed.length) {
        const item = changed[cursor++];
        const entry = await store.read(item.path);
        if (!entry) continue;
        fetched += 1;
        const remote = assertRecordFilename('page', item.path, parsePage(entry.text));
        remoteIds.add(remote.id);
        const baseBefore = base.get(remote.id)?.page;
        if (remote.deleted && !baseBefore?.deleted) {
          operationSignals.push({ type: 'delete', pageId: remote.id }); onOperationSignal?.();
        } else if (!remote.deleted && (baseBefore?.deleted || absent.has(remote.id))) {
          operationSignals.push({ type: 'restore', pageId: remote.id }); onOperationSignal?.();
        }
        if (!isDirty(remote.id)) {
          local.set(remote.id, remote); bumpLocal(remote.id);
          base.set(remote.id, { page: remote, rev: entry.rev, id: entry.id ?? item.id ?? null });
          absent.delete(remote.id);
          pulled.push(remote.id);
        } else {
          // Never overwrite an unsynced local edit on pull. The push
          // path reviews, merges, or surfaces the conflict instead.
          held.push(remote.id);
          heldEntries[remote.id] = { page: remote, rev: entry.rev, id: entry.id ?? item.id ?? null };
        }
      }
    }
    const settled = await Promise.allSettled(Array.from(
      { length: Math.min(4, changed.length) },
      () => worker(),
    ));
    const failure = settled.find((result) => result.status === 'rejected');
    if (failure) throw failure.reason;

    // A known page missing from the store was permanently removed
    // after deletion cleanup. A clean device accepts that state; a
    // dirty returning device keeps its edit for explicit review.
    for (const id of new Set([...base.keys(), ...local.keys(), ...absent])) {
      if (remoteIds.has(id)) continue;
      // A brand-new local page that was never synced (no base, not
      // known-absent) is simply pending upload. It is not held and
      // was not permanently removed; treating it as held left a
      // stale review-needed status after its first Push succeeded.
      if (!base.has(id) && !absent.has(id)) continue;
      if (isDirty(id)) {
        if (!held.includes(id)) held.push(id);
        if (!absent.has(id)) {
          newlyAbsent.push(id);
          operationSignals.push({ type: 'absent', pageId: id }); onOperationSignal?.();
        }
        absentNow.push(id);
        continue;
      }
      const mine = local.get(id) ?? base.get(id)?.page;
      if (mine) { local.set(id, { ...mine, deleted: true }); bumpLocal(id); }
      base.delete(id);
      if (!absent.has(id)) {
        pulled.push(id);
        newlyAbsent.push(id);
        operationSignals.push({ type: 'absent', pageId: id }); onOperationSignal?.();
      }
      absent.add(id);
      absentNow.push(id);
    }

    return {
      pulled, held, heldEntries, absent: absentNow, newlyAbsent,
      // Ordinary remote edits carry no lifecycle signal, so Pull
      // must not read the operation log or write presence for
      // them. Delete/restore/newly-absent transitions do, because
      // applied-operation accounting may need to advance.
      operationReview: {
        needed: operationSignals.length > 0,
        signals: operationSignals,
      },
      // Scoped index revisions from this Pull. Push may reuse a
      // revision that still equals the exact base instead of paying
      // a separate review read; the conditional write (If-Match)
      // still guards any writer landing after the index, and a
      // mismatch falls back to a fresh review/merge/conflict.
      index: entries.map((item) => ({
        id: recordIdFromPath('page', item.path),
        rev: item.rev ?? null,
        itemId: item.id ?? null,
      })),
      metrics: { listed: entries.length, fetched, unchanged, changed: changed.length },
      timings: { indexMs, fetchMs: Math.round(performance.now() - fetchStarted) },
    };
  }

  function conflict(page, remote, remoteRev, reason, remoteId = null) {
    return {
      status: 'conflict',
      reviewed: true,
      reason,
      conflicts: [{ line: -1, reason }],
      local: page,
      remote,
      remoteRev,
      remoteId,
    };
  }

  async function push(pageInput, { reviewedEntry = undefined } = {}) {
    const page = normalizePage(pageInput);
    local.set(page.id, page);
    const startVersion = localVersions.get(page.id) ?? 0;
    const originalBase = base.get(page.id) ?? null;
    const originalAbsent = absent.has(page.id);
    const finish = (result) => {
      if ((localVersions.get(page.id) ?? 0) === startVersion) return result;
      // Edit landed during the write: keep it dirty against the
      // pre-push base so the next sync three-way merges it with
      // the cloud state this push just proved. Never overwrite it.
      if (originalBase) base.set(page.id, originalBase); else base.delete(page.id);
      if (originalAbsent) absent.add(page.id); else absent.delete(page.id);
      return { ...result, localChangedDuringPush: true };
    };
    const path = pagePath(page.id);

    // Review first, upload second. If another writer lands between
    // review and conditional write, review again; stale bytes are
    // never sent as an unconditional overwrite.
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const known = base.get(page.id);
      // The session may pass the entry it just reviewed for the
      // delete/restore transition check; reuse it once instead of
      // reading the same page twice. Retries always read fresh.
      const entry = attempt === 0 && reviewedEntry !== undefined
        ? reviewedEntry
        : store.readContent
          ? await store.readContent(path, {
            reason: 'page-review',
            knownItemId: known?.id ?? reviewedEntry?.id ?? null,
          })
          : await store.read(path);

      if (!entry) {
        if (known || absent.has(page.id)) {
          if (page.deleted && !isDirty(page.id, page)) {
            base.delete(page.id);
            absent.add(page.id);
            return finish({ status: 'already-deleted', reviewed: true, rev: null, remoteBefore: null });
          }
          return finish(conflict(page, null, null, 'remote-deleted', null));
        }
        try {
          const { rev, id } = await store.write(path, serializedPage(page), null);
          base.set(page.id, { page, rev, id: id ?? null });
          absent.delete(page.id);
          return finish({ status: 'synced', reviewed: true, rev, id: id ?? null, remoteBefore: null });
        } catch (error) {
          if (error.code !== 'rev-mismatch' || attempt === 3) throw error;
          continue;
        }
      }

      const remote = assertRecordFilename('page', path, parsePage(entry.text));
      absent.delete(page.id);
      // A conditional PUT may have landed while its response was
      // lost to a network failure; the safe replay then gets 412
      // and re-review finds identical bytes already in the cloud.
      // Adopt that revision instead of manufacturing a conflict
      // or writing the same page again.
      if (serializedPage(remote) === serializedPage(page)) {
        if ((localVersions.get(page.id) ?? 0) === startVersion) local.set(page.id, remote);
        base.set(page.id, { page: remote, rev: entry.rev, id: entry.id ?? known?.id ?? null });
        return finish({
          status: 'synced', reviewed: true, rev: entry.rev, id: entry.id ?? known?.id ?? null,
          page: remote, remoteBefore: { page: remote, rev: entry.rev },
        });
      }
      if (known?.rev === entry.rev) {
        try {
          const { rev, id } = await store.write(path, serializedPage(page), entry.rev, {
            knownItemId: entry.id ?? known?.id ?? null,
          });
          base.set(page.id, { page, rev, id: id ?? entry.id ?? known?.id ?? null });
          return finish({ status: 'synced', reviewed: true, rev, id: id ?? entry.id ?? known?.id ?? null, remoteBefore: { page: remote, rev: entry.rev } });
        } catch (error) {
          if (error.code !== 'rev-mismatch' || attempt === 3) throw error;
          continue;
        }
      }

      // Returning/stale device: cloud moved since the exact base.
      // Merge against that base or stop with both versions kept.
      const ancestor = known?.page ?? { ...page, title: '', lines: [], tags: [], date: null, icon: null, color: null, parentId: null, order: 0, tabId: null, links: [], taskDone: false, reminderAt: null, repeat: null, deleted: false };
      const merged = mergePages(ancestor, page, remote);
      if (!merged.ok) {
        return finish({
          status: 'conflict', reviewed: true, conflicts: merged.conflicts,
          local: page, remote, remoteRev: entry.rev, remoteId: entry.id ?? null,
        });
      }
      try {
        const { rev, id } = await store.write(path, serializePage(merged.page), entry.rev, {
          knownItemId: entry.id ?? known?.id ?? null,
        });
        if ((localVersions.get(page.id) ?? 0) === startVersion) local.set(page.id, merged.page);
        base.set(page.id, { page: merged.page, rev, id: id ?? entry.id ?? known?.id ?? null });
        return finish({ status: 'merged', reviewed: true, rev, id: id ?? entry.id ?? known?.id ?? null, page: merged.page, remoteBefore: { page: remote, rev: entry.rev } });
      } catch (error) {
        if (error.code !== 'rev-mismatch' || attempt === 3) throw error;
      }
    }
    throw new Error('push kept conflicting with newer cloud revisions');
  }

  // Persistable snapshot so an offline edit (and the exact base it
  // started from) survives a reload or the device being closed.
  function exportState() {
    return {
      base: [...base.entries()].map(([id, entry]) => [id, { page: entry.page, rev: entry.rev, id: entry.id ?? null }]),
      // Clean pages share the base object; store a marker instead
      // of a second full copy so a large library fits local storage.
      local: [...local.entries()].map(([id, page]) => [id,
        base.get(id)?.page === page ? { sameAsBase: true } : page]),
      absent: [...absent],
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
    base.clear(); local.clear(); absent.clear(); localVersions.clear();
    for (const [id, entry] of nextBase) base.set(id, entry);
    for (const [id, page] of nextLocal) local.set(id, page);
    for (const id of nextAbsent) absent.add(id);
  }

  async function resolveWith(pageInput, remoteRev, { knownItemId = null } = {}) {
    const page = normalizePage(pageInput);
    local.set(page.id, page);
    const startVersion = localVersions.get(page.id) ?? 0;
    const originalBase = base.get(page.id) ?? null;
    const originalAbsent = absent.has(page.id);
    const finish = (result) => {
      if ((localVersions.get(page.id) ?? 0) === startVersion) return result;
      if (originalBase) base.set(page.id, originalBase); else base.delete(page.id);
      if (originalAbsent) absent.add(page.id); else absent.delete(page.id);
      return { ...result, localChangedDuringPush: true };
    };
    if (remoteRev === null && page.deleted) {
      base.delete(page.id);
      absent.add(page.id);
      return finish({ status: 'already-deleted', reviewed: true, rev: null, remoteBefore: null });
    }
    try {
      const { rev, id } = await store.write(pagePath(page.id), serializedPage(page), remoteRev, { knownItemId });
      base.set(page.id, { page, rev, id: id ?? knownItemId ?? null });
      absent.delete(page.id);
      return finish({ status: 'synced', reviewed: true, rev, id: id ?? knownItemId ?? null });
    } catch (error) {
      if (error.code !== 'rev-mismatch') throw error;
      const entry = store.readContent
        ? await store.readContent(pagePath(page.id), { reason: 'page-review', knownItemId })
        : await store.read(pagePath(page.id));
      if (!entry) return finish(conflict(page, null, null, 'remote-deleted', null));
      const remote = assertRecordFilename('page', pagePath(page.id), parsePage(entry.text));
      // The explicit final choice may have landed while its
      // response was lost. Identical bytes are success, not a
      // manufactured second conflict.
      if (serializedPage(remote) === serializedPage(page)) {
        if ((localVersions.get(page.id) ?? 0) === startVersion) local.set(page.id, remote);
        base.set(page.id, { page: remote, rev: entry.rev, id: entry.id ?? knownItemId ?? null });
        absent.delete(page.id);
        return finish({
          status: 'synced', reviewed: true, rev: entry.rev, id: entry.id ?? knownItemId ?? null,
          page: remote, remoteBefore: { page: remote, rev: entry.rev },
        });
      }
      return finish(conflict(page, remote, entry.rev, 'changed-during-resolution', entry.id ?? null));
    }
  }

  return {
    deviceId, pull, push, resolveWith, exportState, importState, isDirty, dirtyIds, dirtyPages,
    getLocal: (id) => local.get(id) ?? null,
    listLocal: () => [...local.values()],
    listBase: () => [...base.values()].map((entry) => entry.page),
    setLocal: (page) => { const normalized = normalizePage(page); local.set(normalized.id, normalized); bumpLocal(normalized.id); },
    baseRev: (id) => base.get(id)?.rev ?? null,
    baseItemId: (id) => base.get(id)?.id ?? null,
    basePage: (id) => base.get(id)?.page ?? null,
    isAbsent: (id) => absent.has(id),
    markAbsent: (page) => {
      local.set(page.id, { ...page, deleted: true }); bumpLocal(page.id);
      base.delete(page.id);
      absent.add(page.id);
    },
  };
}
