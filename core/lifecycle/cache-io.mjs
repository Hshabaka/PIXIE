// PIXIE core/lifecycle/cache-io: Revision-cache pruning, bounded parallel map, and scoped listing/content reads.
// Installed by lifecycle.mjs on the shared ctx and S (the one
// mutable lifecycle state object). Cross-module calls go through
// ctx; cleanup guards are unchanged by this division.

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

async function mapBounded(items, worker, limit = 4) {
  const results = new Array(items.length);
  let cursor = 0;
  async function run() {
    while (cursor < items.length) {
      const index = cursor++;
      results[index] = await worker(items[index]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, run));
  return results;
}

async function listEntries(prefix) {
  return ctx.store.listEntries
    ? ctx.store.listEntries(prefix)
    : (await ctx.store.list(prefix)).map((path) => ({ path, rev: null }));
}
async function readListed(path, reason, knownRev = null) {
  // A scoped listing moments ago carries id+revision, so the
  // following read is content-only, never content+metadata.
  return ctx.store.readContent
    ? ctx.store.readContent(path, { reason, knownRev })
    : ctx.store.read(path, { reason });
}
  Object.assign(ctx, { pruneCache, mapBounded, listEntries, readListed });
}
