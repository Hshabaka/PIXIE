// PIXIE features/tags/session/state: tag-session shared state helpers.
// Installed by tag-session.mjs on one mutable state S + shared ctx:
// measured operation wrapper, definition list/analysis, remote read,
// refresh queue, adopt, and loaded-entry guard. No UI or page sync.
import { analyzeTagAssignments, normalizeTag, parseTag, tagPath } from '../../../core/tag.mjs';
import { assertRecordFilename } from '../../../core/schema-registry.mjs';

// ctx-contract: requires=listPages,measured,requestDelta,requestSnapshot,state,store install-requires=state provides=adopt,analysis,queueRefresh,readRemote,requireEntry,run,tags,unknownReferencedIds
export function installTagState(ctx) {
  const S = ctx.state;
async function run(operation, action) {
    const started = performance.now();
    const before = ctx.requestSnapshot();
    const result = await ctx.measured(operation, action);
    return {
      ...result,
      durationMs: Math.round(performance.now() - started),
      requests: ctx.requestDelta(before),
    };
  }

  function tags() { return [...S.entries.values()].map((entry) => entry.tag); }
  function analysis() { return analyzeTagAssignments(ctx.listPages(), ctx.tags()); }
  function unknownReferencedIds() { return ctx.analysis().unknownIds; }

  async function readRemote(id) {
    // A fresh stat reseeds the scoped listing/item cache with the
    // current revision; the content read that follows is then
    // content-only and its revision is exact, never the stale
    // listing revision a failed conditional write just proved old.
    // The tag can still change between the two reads, which would
    // record a revision that never matched that text and raise a false
    // conflict, so read again until they agree, bounded.
    let last = null;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const stat = ctx.store.stat ? await ctx.store.stat(tagPath(id)) : null;
      if (!stat) return null;
      const entry = ctx.store.readContent
        ? await ctx.store.readContent(tagPath(id))
        : await ctx.store.read(tagPath(id));
      if (!entry) return null;
      last = { tag: assertRecordFilename('tag', tagPath(id), parseTag(entry.text)), rev: stat.rev, id: stat.id ?? entry.id ?? null };
      const after = ctx.store.stat ? await ctx.store.stat(tagPath(id)) : null;
      if (!after || after.rev === stat.rev) return last;
    }
    // Still moving: hand back the newest reading; the next refresh settles it.
    return last;
  }

  function queueRefresh(action) {
    const queued = S.refreshQueue.then(action, action);
    S.refreshQueue = queued.then(() => {}, () => {});
    return queued;
  }

function adopt(tag, rev, itemId = null) {
    S.entries.set(tag.id, {
      tag: normalizeTag(tag), rev,
      id: itemId ?? S.entries.get(tag.id)?.id ?? null,
    });
    S.unresolved.delete(tag.id);
    S.pendingUnknown.delete(tag.id);
    S.conflicts.delete(tag.id);
    return S.entries.get(tag.id);
  }

function requireEntry(id) {
    const entry = S.entries.get(id);
    if (!entry) {
      throw new Error('This tag definition is not loaded on this device. Refresh tags first; nothing was written.');
    }
    return entry;
  }

  Object.assign(ctx, { run, tags, analysis, unknownReferencedIds, readRemote, queueRefresh, adopt, requireEntry });
}
