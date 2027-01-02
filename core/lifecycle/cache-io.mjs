// PIXIE core/lifecycle/cache-io: Revision-cache pruning, bounded parallel map, and scoped listing/content reads.
import { mapBounded } from '../bounded-map.mjs';
// Installed by lifecycle.mjs on the shared ctx and S (the one
// mutable lifecycle state object). Cross-module calls go through
// ctx; cleanup guards are unchanged by this division.

// ctx-contract: requires=state,store install-requires=state provides=listEntries,mapBounded,pruneCache,readListed
export function installCacheIo(ctx) {
  const S = ctx.state;
const markerCache = new Map(); // page path -> { rev, deleted }
// Revision caches are exact only for paths in the latest scoped
// listing. Prune vanished paths after every listing so a long
// session with many devices/operations/snapshots cannot grow
// these maps without bound or resurrect stale content.
function pruneCache(cache, livePaths) {
  for (const path of cache.keys()) if (!livePaths.has(path)) cache.delete(path);
}

async function listEntries(prefix) {
  return ctx.store.listEntries
    ? ctx.store.listEntries(prefix)
    : (await ctx.store.list(prefix)).map((path) => ({ path, rev: null }));
}
async function readListed(path, reason, knownRev = null) {
  // A scoped listing moments ago carries id+revision, so the
  // following read is content-only, never content+metadata.
  // A listed proof record that vanishes before its read is an
  // explicit failure, never a silently shorter log/card list
  // that could unblock cleanup.
  const entry = ctx.store.readContent
    ? await ctx.store.readContent(path, { reason, knownRev })
    : await ctx.store.read(path, { reason });
  if (!entry) {
    const error = new Error(`listed file vanished before read: ${path}`);
    error.code = 'listed-vanished';
    throw error;
  }
  return entry;
}
  Object.assign(ctx, { pruneCache, mapBounded, listEntries, readListed });
}
