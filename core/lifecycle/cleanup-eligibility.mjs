// PIXIE core/lifecycle/cleanup-eligibility: which operation records can be removed this round, and which delete operations still have to stay as proof for a marker that exists.
// Extracted from cleanup.mjs. It takes the ledger, the presence cards, the
// snapshot coverage and the caches explicitly, and returns the same arrays
// cleanup used to build inline.
import { parseOperation } from './records.mjs';
import { pagePath, parsePage } from '../page.mjs';
import { assertRecordFilename } from '../schema-registry.mjs';

// ctx-contract: requires=listEntries,mapBounded,readListed install-requires=- provides=-
export function selectRemovableOps({ eligible, eligibleBodies, deletedMarkerIds, fullCleanup }) {
  return eligible.filter((op) => {
    if (fullCleanup) return true;
    const body = eligibleBodies.find((item) => item?.seq === op.seq);
    return !(body?.type === 'delete' && deletedMarkerIds.has(body.pageId));
  });
}

// The bodies of the eligible operations, from the cache when the listed
// revision still matches and by a content read otherwise.
export async function loadEligibleBodies({ ctx, S, eligible }) {
  return ctx.mapBounded(eligible, async (op) => {
    const cached = S.operationCache.get(op.path);
    if (cached && op.rev && cached.rev === op.rev) return { ...cached.op, path: op.path, rev: op.rev };
    const entry = await ctx.readListed(op.path, 'operation', op.rev);
    if (!entry) return null;
    const body = assertRecordFilename('operation', op.path, parseOperation(entry.text));
    S.operationCache.set(op.path, { rev: entry.rev, op: body });
    return { ...body, path: op.path, rev: entry.rev };
  }, 8);
}

// The markers that are safe to remove this round, and the eligible operation
// bodies they are proved against. A marker goes only when its latest eligible
// operation is a delete for that exact page; an empty-log marker or a marker
// whose append is still pending elsewhere is retained.
export async function selectMarkers({ ctx, S, eligible, operations, watermark, fullCleanup, pagesIndexPromise }) {
  const eligibleBodies = await loadEligibleBodies({ ctx, S, eligible });
  const latestEligibleByPage = new Map();
  for (const op of eligibleBodies.filter(Boolean)) {
    if (!latestEligibleByPage.has(op.pageId)
        || op.seq > latestEligibleByPage.get(op.pageId).seq) {
      latestEligibleByPage.set(op.pageId, op);
    }
  }
  let markers = [];
  let deletedMarkerIds = new Set();
  if (operations.length && watermark > 0
      && (fullCleanup || eligibleBodies.some((op) => op?.type === 'delete'))) {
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
    deletedMarkerIds = new Set(deleted.map((marker) => marker.pageId));
    if (fullCleanup) {
      markers = deleted.filter((marker) =>
        latestEligibleByPage.get(marker.pageId)?.type === 'delete');
    }
  } else {
    await pagesIndexPromise; // settle speculative index for a complete ledger
  }
  return { eligibleBodies, latestEligibleByPage, markers, deletedMarkerIds };
}
