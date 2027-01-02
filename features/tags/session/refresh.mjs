// PIXIE features/tags/session/refresh: scoped tag-definition refresh.
// Explicit refresh and one background refresh for unknown referenced
// ids; changed definitions only, stale refresh never overwrites a
// definition written meanwhile. Installed on shared ctx/S.
import { parseTag, tagPath } from '../../../core/tag.mjs';
import { assertRecordFilename, recordIdFromPath } from '../../../core/schema-registry.mjs';

// ctx-contract: requires=analysis,queueRefresh,run,state,store install-requires=state provides=noteUnknown,refresh,refreshForUnknown
export function installTagRefresh(ctx) {
  const S = ctx.state;
async function refreshInner() {
    // A definition written while this background refresh is in
    // flight is newer than the index/content being read. Keep it;
    // refresh only replaces entries unchanged since it started.
    const entryRevsAtStart = new Map(
      [...S.entries.entries()].map(([id, entry]) => [id, entry.rev]),
    );
    await ctx.store.ensureLayout();
    const index = await ctx.store.listEntries('tags/');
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
      if (S.entries.get(id)?.rev === item.rev) {
        unchanged += 1;
        // Same revision, newly learned item id: persist it so a
        // later conditional write after reload skips resolving.
        const current = S.entries.get(id);
        if (current && !current.id && item.id) S.entries.set(id, { ...current, id: item.id });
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
          const entry = ctx.store.readContent
            ? await ctx.store.readContent(tagPath(id))
            : await ctx.store.read(tagPath(id));
          fetched[at] = entry
            ? { tag: assertRecordFilename('tag', tagPath(id), parseTag(entry.text)), rev, id: itemId ?? entry.id ?? null }
            : null;
        }
      },
    ));
    for (const item of fetched) {
      if (item && S.entries.get(item.tag.id)?.rev === entryRevsAtStart.get(item.tag.id)) {
        S.entries.set(item.tag.id, item);
        S.pendingUnknown.delete(item.tag.id);
        S.unresolved.delete(item.tag.id);
      }
    }
    let removed = 0;
    for (const id of [...S.entries.keys()]) {
      if (!seen.has(id) && S.entries.get(id)?.rev === entryRevsAtStart.get(id)) {
        S.entries.delete(id); removed += 1;
      }
    }
    const state = ctx.analysis();
    S.unresolved = new Set([
      ...[...S.unresolved].filter((id) => !seen.has(id) && !S.entries.has(id)),
      ...state.unknownIds.filter((id) => !S.entries.has(id)),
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
  const refresh = () => ctx.queueRefresh(() => ctx.run('tag-refresh', refreshInner));

  // On-demand only: a referenced id this device has never seen
  // (and has not already proved absent) earns one scoped refresh.
  // Known definitions, tombstones, and proved-absent ids cost
  // nothing, so warm no-change sync keeps its 1-request budget.
  function noteUnknown(referencedIds = []) {
    for (const id of referencedIds ?? []) {
      if (!S.entries.has(id) && !S.unresolved.has(id)) S.pendingUnknown.add(id);
    }
    return [...S.pendingUnknown];
  }

  async function refreshForUnknownInner(referencedIds = null) {
    // Only ids that arrived on fetched cloud pages earn the
    // refresh. An unknown id this device authored itself never
    // taxes its own Push or a later unrelated sync; explicit
    // refresh remains available, and the id stays visible.
    noteUnknown(referencedIds ?? []);
    if (!S.pendingUnknown.size) return null;
    // On failure this throws with pendingUnknown intact, so the
    // next sync retries the one scoped refresh instead of losing
    // the unknown definition forever.
    const result = await ctx.run('tag-refresh', refreshInner);
    const seen = new Set(result.seenIds ?? []);
    for (const id of [...S.pendingUnknown]) {
      if (S.entries.has(id)) {
        S.pendingUnknown.delete(id);
        S.unresolved.delete(id);
      } else if (!seen.has(id)) {
        // The complete tags/ index proved this definition absent.
        // Remember it even if the local page no longer references
        // it, so later warm syncs never repeat the refresh.
        S.unresolved.add(id);
        S.pendingUnknown.delete(id);
      }
      // Listed but unreadable: stays pending for retry.
    }
    return {
      ...result,
      pendingUnknownIds: [...S.pendingUnknown],
      provedAbsentIds: [...S.unresolved],
    };
  }
  const refreshForUnknown = (referencedIds = null) =>
    ctx.queueRefresh(() => refreshForUnknownInner(referencedIds));

  Object.assign(ctx, { refresh, refreshForUnknown, noteUnknown });
}
