// PIXIE core/lifecycle/cleanup-markers: which deleted page markers a cleanup
// may remove, and the proof each one needs. A marker is removable only when its
// latest eligible operation is a delete for that exact page; a marker whose
// operation append is still pending elsewhere has no such proof and is kept, as
// is an empty-log marker. Reads only: the removal pass lives in cleanup-removals.
import { assertRecordFilename } from '../schema-registry.mjs';
import { pagePath, parsePage } from '../page.mjs';
import { parseOperation } from './records.mjs';

// Eligible operation bodies, cached by revision so a repeated cleanup does not
// re-read them, with the newest eligible operation kept per page.
export async function readEligibleBodies(ctx, S, eligible) {
  const eligibleBodies = await ctx.mapBounded(eligible, async (op) => {
    const cached = S.operationCache.get(op.path);
    if (cached && op.rev && cached.rev === op.rev) {
      return { ...cached.op, path: op.path, rev: op.rev };
    }
    const entry = await ctx.readListed(op.path, 'operation', op.rev);
    if (!entry) return null;
    const body = assertRecordFilename('operation', op.path, parseOperation(entry.text));
    S.operationCache.set(op.path, { rev: entry.rev, op: body });
    return { ...body, path: op.path, rev: entry.rev };
  }, 8);
  const latestEligibleByPage = new Map();
  for (const op of eligibleBodies.filter(Boolean)) {
    if (!latestEligibleByPage.has(op.pageId)
        || op.seq > latestEligibleByPage.get(op.pageId).seq) {
      latestEligibleByPage.set(op.pageId, op);
    }
  }
  return { eligibleBodies, latestEligibleByPage };
}

// The deleted markers to remove, proved by a scoped pages/ index plus a marker
// read at the listed revision. A listed-vanished read is itself final-deletion
// proof: the marker is already absent.
export async function findDeletedMarkers(ctx, S, {
  pagesIndexPromise, eligibleBodies, latestEligibleByPage, fullCleanup,
  operations, watermark,
}) {
  if (!(operations.length && watermark > 0
      && (fullCleanup || eligibleBodies.some((op) => op?.type === 'delete')))) {
    await pagesIndexPromise; // settle speculative index for a complete ledger
    return { markers: [], deletedMarkerIds: new Set() };
  }
  const speculative = await pagesIndexPromise;
  if (speculative.error) throw speculative.error;
  const pageEntries = speculative.entries ?? await ctx.listEntries('pages/');
  const eligibleDeleteIds = new Set(eligibleBodies
    .filter((op) => op?.type === 'delete').map((op) => op.pageId));
  const candidateEntries = pageEntries.filter(({ path }) =>
    eligibleDeleteIds.has(path.slice('pages/'.length, -'.json'.length)));
  const deleted = (await ctx.mapBounded(candidateEntries, async ({ path, rev }) => {
    const cached = S.markerCache.get(path);
    if (cached && rev && cached.rev === rev) {
      return cached.deleted ? { path, rev, pageId: cached.pageId } : null;
    }
    let entry;
    try {
      entry = await ctx.readListed(path, 'page', rev);
    } catch (error) {
      if (error?.code !== 'listed-vanished') throw error;
      S.markerCache.delete(path);
      return null; // marker already absent: final deletion proof
    }
    const page = parsePage(entry.text);
    S.markerCache.set(path, { rev: entry.rev, deleted: page.deleted, pageId: page.id });
    return page.deleted && pagePath(page.id) === path
      ? { path, rev: entry.rev, pageId: page.id } : null;
  }, 8)).filter(Boolean);
  const deletedMarkerIds = new Set(deleted.map((marker) => marker.pageId));
  const markers = fullCleanup
    ? deleted.filter((marker) => latestEligibleByPage.get(marker.pageId)?.type === 'delete')
    : [];
  return { markers, deletedMarkerIds };
}
