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
//   delete while assigned: blocked, 0 requests, count shown.
//   unassign-all then delete: active guard overlapped with Pull,
//     bounded-parallel (4) conditional page PUTs, then tombstone
//     PUT. The definition item id is persisted with its revision,
//     so after reload the tombstone needs no resolve listing; a
//     legacy entry without an id resolves it overlapped with Pull.
import {
  analyzeTagAssignments, createTag, mergeTagDefinitions, normalizeTag,
  parseTag, planTagDelete, serializeTag, tagPath,
} from '../../core/tag.mjs';
import { assertRecordFilename, recordIdFromPath } from '../../core/schema-registry.mjs';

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
  let entries = new Map(); // id -> { tag, rev, id } last synced definition
  let unresolved = new Set(); // referenced ids a refresh proved absent
  let pendingUnknown = new Set(); // fetched-page ids awaiting one refresh
  let conflicts = new Map(); // id -> { local, remote, remoteRev, conflicts }
  let refreshQueue = Promise.resolve(); // background/explicit refreshes never race

  async function run(operation, action) {
    const started = performance.now();
    const before = requestSnapshot();
    const result = await measured(operation, action);
    return {
      ...result,
      durationMs: Math.round(performance.now() - started),
      requests: requestDelta(before),
    };
  }

  function tags() { return [...entries.values()].map((entry) => entry.tag); }
  function analysis() { return analyzeTagAssignments(listPages(), tags()); }
  function unknownReferencedIds() { return analysis().unknownIds; }

  async function readRemote(id) {
    // A fresh stat reseeds the scoped listing/item cache with the
    // current revision; the content read that follows is then
    // content-only and its revision is exact, never the stale
    // listing revision a failed conditional write just proved old.
    const stat = store.stat ? await store.stat(tagPath(id)) : null;
    if (!stat) return null;
    const entry = store.readContent
      ? await store.readContent(tagPath(id))
      : await store.read(tagPath(id));
    return entry ? { tag: assertRecordFilename('tag', tagPath(id), parseTag(entry.text)), rev: stat.rev, id: stat.id ?? entry.id ?? null } : null;
  }

  function queueRefresh(action) {
    const queued = refreshQueue.then(action, action);
    refreshQueue = queued.then(() => {}, () => {});
    return queued;
  }

  async function refreshInner() {
    // A definition written while this background refresh is in
    // flight is newer than the index/content being read. Keep it;
    // refresh only replaces entries unchanged since it started.
    const entryRevsAtStart = new Map(
      [...entries.entries()].map(([id, entry]) => [id, entry.rev]),
    );
    await store.ensureLayout();
    const index = await store.listEntries('tags/');
    const seen = new Set();
    const changed = [];
    let unchanged = 0;
    for (const item of index) {
      const id = recordIdFromPath('tag', item.path);
      if (!id) {
        const error = new Error(`malformed tag filename: ${item.path}`);
        error.code = 'malformed-tag-filename';
        throw error;
      }
      seen.add(id);
      if (entries.get(id)?.rev === item.rev) {
        unchanged += 1;
        // Same revision, newly learned item id: persist it so a
        // later conditional write after reload skips resolving.
        const current = entries.get(id);
        if (current && !current.id && item.id) entries.set(id, { ...current, id: item.id });
      } else changed.push({ id, rev: item.rev, itemId: item.id ?? null });
    }
    // Changed/new definitions only, in parallel; the index
    // listing already seeded exact item ids, so each fetch is
    // one content request with no duplicate metadata read.
    const fetched = new Array(changed.length);
    let cursor = 0;
    await Promise.all(Array.from(
      { length: Math.min(4, changed.length) },
      async () => {
        while (cursor < changed.length) {
          const at = cursor++;
          const { id, rev, itemId } = changed[at];
          const entry = store.readContent
            ? await store.readContent(tagPath(id))
            : await store.read(tagPath(id));
          fetched[at] = entry
            ? { tag: assertRecordFilename('tag', tagPath(id), parseTag(entry.text)), rev, id: itemId ?? entry.id ?? null }
            : null;
        }
      },
    ));
    for (const item of fetched) {
      if (item && entries.get(item.tag.id)?.rev === entryRevsAtStart.get(item.tag.id)) {
        entries.set(item.tag.id, item);
        pendingUnknown.delete(item.tag.id);
        unresolved.delete(item.tag.id);
      }
    }
    let removed = 0;
    for (const id of [...entries.keys()]) {
      if (!seen.has(id) && entries.get(id)?.rev === entryRevsAtStart.get(id)) {
        entries.delete(id); removed += 1;
      }
    }
    const state = analysis();
    unresolved = new Set([
      ...[...unresolved].filter((id) => !seen.has(id) && !entries.has(id)),
      ...state.unknownIds.filter((id) => !entries.has(id)),
    ]);
    return {
      status: 'refreshed',
      fetched: fetched.filter(Boolean).length,
      unchanged,
      removed,
      held: state.held,
      unknownIds: state.unknownIds,
      // Exact scoped-index proof for on-demand callers: an id not
      // listed is proved absent, while a listed id whose content
      // could not be read stays pending for a later retry.
      seenIds: [...seen],
    };
  }
  const refresh = () => queueRefresh(() => run('tag-refresh', refreshInner));

  // On-demand only: a referenced id this device has never seen
  // (and has not already proved absent) earns one scoped refresh.
  // Known definitions, tombstones, and proved-absent ids cost
  // nothing, so warm no-change sync keeps its 1-request budget.
  function noteUnknown(referencedIds = []) {
    for (const id of referencedIds ?? []) {
      if (!entries.has(id) && !unresolved.has(id)) pendingUnknown.add(id);
    }
    return [...pendingUnknown];
  }

  async function refreshForUnknownInner(referencedIds = null) {
    // Only ids that arrived on fetched cloud pages earn the
    // refresh. An unknown id this device authored itself never
    // taxes its own Push or a later unrelated sync; explicit
    // refresh remains available, and the id stays visible.
    noteUnknown(referencedIds ?? []);
    if (!pendingUnknown.size) return null;
    // On failure this throws with pendingUnknown intact, so the
    // next sync retries the one scoped refresh instead of losing
    // the unknown definition forever.
    const result = await run('tag-refresh', refreshInner);
    const seen = new Set(result.seenIds ?? []);
    for (const id of [...pendingUnknown]) {
      if (entries.has(id)) {
        pendingUnknown.delete(id);
        unresolved.delete(id);
      } else if (!seen.has(id)) {
        // The complete tags/ index proved this definition absent.
        // Remember it even if the local page no longer references
        // it, so later warm syncs never repeat the refresh.
        unresolved.add(id);
        pendingUnknown.delete(id);
      }
      // Listed but unreadable: stays pending for retry.
    }
    return {
      ...result,
      pendingUnknownIds: [...pendingUnknown],
      provedAbsentIds: [...unresolved],
    };
  }
  const refreshForUnknown = (referencedIds = null) =>
    queueRefresh(() => refreshForUnknownInner(referencedIds));

  function adopt(tag, rev, itemId = null) {
    entries.set(tag.id, {
      tag: normalizeTag(tag), rev,
      id: itemId ?? entries.get(tag.id)?.id ?? null,
    });
    unresolved.delete(tag.id);
    pendingUnknown.delete(tag.id);
    conflicts.delete(tag.id);
    return entries.get(tag.id);
  }

  // One conditional definition write with merge-on-mismatch.
  // Returns synced/merged, or a visible conflict that overwrites
  // nothing and waits for an explicit mine/cloud choice.
  // Resolve only the item id for a legacy entry that predates
  // persisted ids. Callers overlap this with Pull; the reviewed
  // revision still guards the write, so a definition changed in
  // the meantime 412s into merge/conflict review, never overwrite.
  async function prepareDefinition(entry) {
    if (entry.id) return { id: entry.id, rev: entry.rev };
    const cached = store.knownItem?.(tagPath(entry.tag.id), entry.rev);
    if (cached?.id) return { id: cached.id, rev: entry.rev };
    if (!store.stat) return null;
    const stat = await store.stat(tagPath(entry.tag.id));
    return stat ? { id: stat.id ?? null, rev: stat.rev } : { absent: true };
  }

  async function writeDefinition(base, proposed, prepared = null) {
    await Promise.all([
      store.ensureLayout(),
      requireActive('Tag definition upload'),
    ]);
    if (prepared?.absent) {
      entries.delete(proposed.id);
      return { status: 'conflict', reason: 'tag-definition-removed', tag: proposed };
    }
    const knownItemId = base.id ?? prepared?.id ?? null;
    try {
      const { rev, id } = await store.write(
        tagPath(proposed.id), serializeTag(proposed), base.rev,
        { knownItemId },
      );
      adopt(proposed, rev, id ?? knownItemId);
      return { status: 'synced', tag: proposed };
    } catch (error) {
      if (error?.code !== 'rev-mismatch') throw error;
    }
    const remote = await readRemote(proposed.id);
    if (!remote) {
      // The definition file was removed outside PIXIE. Nothing
      // is resurrected silently; the assignment, if any, becomes
      // a visible unknown-id issue after refresh.
      entries.delete(proposed.id);
      return { status: 'conflict', reason: 'tag-definition-removed', tag: proposed };
    }
    const merged = mergeTagDefinitions(base.tag, proposed, remote.tag);
    if (!merged.ok) {
      conflicts.set(proposed.id, {
        local: proposed, remote: remote.tag, remoteRev: remote.rev,
        remoteId: remote.id ?? null, conflicts: merged.conflicts,
      });
      entries.set(proposed.id, remote);
      return {
        status: 'conflict', reason: merged.conflicts[0]?.reason,
        conflicts: merged.conflicts, local: proposed, remote: remote.tag,
      };
    }
    if (serializeTag(merged.tag) === serializeTag(remote.tag)) {
      adopt(remote.tag, remote.rev, remote.id);
      return { status: 'merged', tag: remote.tag };
    }
    const { rev, id } = await store.write(
      tagPath(proposed.id), serializeTag(merged.tag), remote.rev,
      { knownItemId: remote.id ?? null },
    );
    adopt(merged.tag, rev, id ?? remote.id);
    return { status: 'merged', tag: merged.tag };
  }

  function requireEntry(id) {
    const entry = entries.get(id);
    if (!entry) {
      throw new Error('This tag definition is not loaded on this device. Refresh tags first; nothing was written.');
    }
    return entry;
  }

  async function createInner({ id, name, icon = null, color = null }) {
    const tag = createTag({ id, name, icon, color });
    await store.ensureLayout();
    await requireActive('Tag definition upload');
    try {
      const { rev, id } = await store.write(tagPath(tag.id), serializeTag(tag), null);
      adopt(tag, rev, id);
      return { status: 'created', tag };
    } catch (error) {
      if (error?.code !== 'rev-mismatch') throw error;
      const remote = await readRemote(tag.id);
      if (remote) adopt(remote.tag, remote.rev, remote.id);
      return {
        status: 'conflict', reason: 'tag-id-exists',
        local: tag, remote: remote?.tag ?? null,
      };
    }
  }

  async function unassignFromPages(tagId, pageIds, { prepare = null } = {}) {
    if (!pushPage || !pullPages) {
      throw new Error('Page sync is unavailable, so assignments cannot be changed safely. Nothing was written.');
    }
    // Fresh Pull first: assignments are judged on cloud state.
    // The deactivation guard (and legacy tag-id resolve) are
    // independent reads, so they overlap Pull instead of adding
    // serial round trips after it; no page write starts until
    // the guard has passed, and each unassign remains an
    // ordinary conditional page PUT reusing the Pull index.
    const activeOutcome = requireActive('Tag unassign upload')
      .then(() => null, (error) => error);
    const prepareOutcome = prepare
      ? Promise.resolve().then(prepare).then(
        (value) => value, () => null, // write path resolves normally
      )
      : Promise.resolve(null);
    let pullError = null;
    try { await pullPages(); } catch (error) { pullError = error; }
    const [activeError, prepared] = await Promise.all([
      activeOutcome, prepareOutcome,
    ]);
    if (pullError) throw pullError;
    if (activeError) throw activeError;
    const current = listPages()
      .filter((page) => !page.deleted && page.tags.includes(tagId));
    // Independent pages unassign with bounded parallelism, like
    // dirty-page Push. A conflict on one page never deletes the
    // tag and never hides the pages that did unassign.
    const results = new Array(current.length);
    let cursor = 0;
    await Promise.all(Array.from(
      { length: Math.min(4, current.length) },
      async () => {
        while (cursor < current.length) {
          const at = cursor++;
          const page = current[at];
          try {
            results[at] = await pushPage({
              ...page, tags: page.tags.filter((id) => id !== tagId),
            });
          } catch (error) {
            results[at] = { status: 'failed', error };
          }
        }
      },
    ));
    const unassigned = current
      .filter((page, at) => ['synced', 'merged', 'already-deleted']
        .includes(results[at]?.status))
      .map((page) => page.id);
    const conflictAt = results.findIndex((result) =>
      !['synced', 'merged', 'already-deleted', 'failed']
        .includes(result?.status));
    if (conflictAt >= 0) {
      return {
        unassigned, conflictPageId: current[conflictAt].id, pageIds, prepared,
      };
    }
    const failed = results.find((result) => result?.status === 'failed');
    if (failed) throw failed.error;
    return { unassigned, conflictPageId: null, pageIds, prepared };
  }

  async function deleteInner(id, { unassignAll = false } = {}) {
    const entry = requireEntry(id);
    const plan = planTagDelete(entry.tag, listPages(), { unassignAll });
    if (plan.action === 'already-deleted') {
      return { status: 'already-deleted', tag: entry.tag, held: analysis().held };
    }
    if (plan.action === 'blocked') {
      // Guarded by default: no write, no cascade, no orphan.
      // Assignments stay exactly as stored until the user makes
      // the explicit unassign-all choice.
      return {
        status: 'blocked', reason: 'tag-assigned',
        count: plan.count, pageIds: plan.pageIds, tag: entry.tag,
      };
    }
    let unassigned = [];
    let prepared = null;
    if (plan.action === 'unassign-all-then-delete') {
      const result = await unassignFromPages(id, plan.pageIds, {
        prepare: () => prepareDefinition(entry),
      });
      unassigned = result.unassigned;
      prepared = result.prepared;
      if (result.conflictPageId) {
        return {
          status: 'partial', reason: 'unassign-conflict',
          unassigned, conflictPageId: result.conflictPageId, tag: entry.tag,
        };
      }
    }
    const latest = entries.get(id) ?? entry;
    const written = await writeDefinition(
      latest, { ...latest.tag, deleted: true }, prepared,
    );
    return { ...written, unassigned, held: analysis().held };
  }

  return {
    refresh,
    refreshForUnknown,
    noteUnknown,
    pendingUnknownIds: () => [...pendingUnknown],
    createTag: (input) => run('tag-create', () => createInner(input)),
    updateTag: (id, fields) => run('tag-update', async () => {
      const entry = requireEntry(id);
      const proposed = normalizeTag({ ...entry.tag, ...fields, id });
      return writeDefinition(entry, proposed);
    }),
    deleteTag: (id, options) => run('tag-delete', () => deleteInner(id, options)),
    restoreTag: (id) => run('tag-restore', async () => {
      const entry = requireEntry(id);
      return writeDefinition(entry, { ...entry.tag, deleted: false });
    }),
    // Explicit held resolution: remove the assignment from every
    // page that still references the tombstone. The definition
    // itself stays deleted; nothing is cascade-removed.
    unassignHeld: (id) => run('tag-unassign-held', async () => {
      const entry = requireEntry(id);
      const result = await unassignFromPages(id, analysis().assigned.get(id) ?? []);
      return {
        status: result.conflictPageId ? 'partial' : 'unassigned',
        unassigned: result.unassigned,
        conflictPageId: result.conflictPageId,
        tag: entry.tag,
        held: analysis().held,
      };
    }),
    resolveConflict: (id, choice) => run('tag-resolve', async () => {
      const conflict = conflicts.get(id);
      if (!conflict) throw new Error('No tag conflict is waiting for this definition.');
      if (choice === 'cloud') {
        adopt(conflict.remote, conflict.remoteRev, conflict.remoteId);
        return { status: 'synced', tag: conflict.remote };
      }
      await store.ensureLayout();
      await requireActive('Tag definition upload');
      const { rev, id: itemId } = await store.write(
        tagPath(id), serializeTag(conflict.local), conflict.remoteRev,
        { knownItemId: conflict.remoteId ?? null },
      );
      adopt(conflict.local, rev, itemId ?? conflict.remoteId);
      return { status: 'synced', tag: conflict.local };
    }),
    list: () => {
      const counts = analysis();
      return tags()
        .map((tag) => ({ ...tag, assignedCount: counts.countFor(tag.id) }))
        .sort((a, b) => Number(a.deleted) - Number(b.deleted)
          || a.name.localeCompare(b.name));
    },
    get: (id) => entries.get(id)?.tag ?? null,
    heldIssues: () => analysis().held,
    unknownIds: () => unknownReferencedIds(),
    conflictFor: (id) => conflicts.get(id) ?? null,
    conflicts: () => [...conflicts.entries()]
      .map(([id, conflict]) => ({ id, ...conflict })),
    // A page edit that newly assigns a known tombstone is held
    // before upload. A pre-existing assignment is preserved and
    // never traps ordinary editing of that page.
    newlyAssignedDeletedIds: (page, basePage) => {
      const baseTags = new Set(basePage?.tags ?? []);
      return (page.tags ?? []).filter((id) =>
        !baseTags.has(id) && entries.get(id)?.tag.deleted);
    },
    exportState: () => ({
      entries: [...entries.values()],
      unresolved: [...unresolved],
      pendingUnknown: [...pendingUnknown],
      conflicts: [...conflicts.entries()],
    }),
    importState: (state) => {
      entries = new Map((state?.entries ?? [])
        .filter((entry) => entry?.tag?.id && entry?.rev)
        .map((entry) => [entry.tag.id, {
          tag: normalizeTag(entry.tag), rev: entry.rev,
          id: typeof entry.id === 'string' && entry.id ? entry.id : null,
        }]));
      unresolved = new Set(state?.unresolved ?? []);
      pendingUnknown = new Set(state?.pendingUnknown ?? []);
      conflicts = new Map(state?.conflicts ?? []);
    },
  };
}
