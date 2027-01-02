// PIXIE core/lifecycle/cleanup: guarded final-deletion cleanup: what may go this round, in what order, and the proof that it went.
// Installed by lifecycle.mjs on the shared ctx and S. The fresh reads live
// in cleanup-inputs, the eligibility and marker proof in cleanup-eligibility,
// the removal order in cleanup-removals; this file decides the round.
import { cleanupEligible } from '../deletion-log.mjs';
import { pagePath } from '../page.mjs';
import { createRemovalEngine, removeInOrder } from './cleanup-removals.mjs';
import { createCleanupInputs, describeLedger, seedMarkerCache } from './cleanup-inputs.mjs';
import { selectMarkers, selectRemovableOps } from './cleanup-eligibility.mjs';

// ctx-contract: requires=listEntries,mapBounded,pruneCache,state,store install-requires=state provides=cleanup
export function installCleanup(ctx) {
  const S = ctx.state;
  const readCleanupInputs = createCleanupInputs(ctx);
// knownSnapshotSeq is coverage this session already proved by
// content readback (its own snapshot creation) or by a verified
// readSnapshots. It is only a hint for where coverage should
// be: before any removal it is revalidated against a fresh
// backups/ index (above), so a since-deleted snapshot blocks
// cleanup instead of being trusted from memory. Cards and
// operations are likewise read fresh in parallel, so no guard
// is stale. The revalidation index is skipped entirely when
// there is no watermark to cover or the known coverage already
// falls short (cleanup blocks either way), and snapshot
// content is re-read only when the verified cache cannot prove
// the exact listed revision.
async function cleanup({ knownSnapshotSeq = null, knownPages = [] } = {}) {
  seedMarkerCache({ S, knownPages, pagePath });
  const { opIndex, presenceCards, snapshotSeq, pagesIndexPromise } =
    await readCleanupInputs({ knownSnapshotSeq });
  const {
    operations, latestSeq, watermark, active, lagging, blockers,
  } = describeLedger({ opIndex, presenceCards, snapshotSeq });
  const eligible = operations.length
    ? cleanupEligible(operations, presenceCards, snapshotSeq) : [];
  if (operations.length && !eligible.length) {
    await pagesIndexPromise; // settle speculative index for a complete ledger
    return {
      status: 'blocked', cleanedSeqs: [],
      remainingSeqs: operations.map((op) => op.seq),
      removedPageIds: [], remainingPageIds: [], failures: [], blockers,
    };
  }
  const fullCleanup = eligible.length === operations.length
    && active.length > 0 && !lagging.length && !blockers.snapshotMissing;

  // Marker removal is final deletion: a deleted page marker is
  // removed only when its latest eligible operation is a delete
  // for that exact page. A marker whose operation append is
  // still pending elsewhere has no such proof and is retained,
  // as is an empty-log marker. Partial cleanup likewise retains
  // an eligible delete operation while its marker still exists,
  // so the proof survives until a full cleanup can use it.
  const {
    eligibleBodies, latestEligibleByPage, markers, deletedMarkerIds,
  } = await selectMarkers({
    ctx, S, eligible, operations, watermark, fullCleanup, pagesIndexPromise,
  });
  const removableOps = selectRemovableOps({
    eligible, eligibleBodies, deletedMarkerIds, fullCleanup,
  });
  if (!operations.length && !markers.length) {
    return {
      status: 'nothing', cleanedSeqs: [], remainingSeqs: [],
      removedPageIds: [], remainingPageIds: [], failures: [], blockers,
    };
  }
  const engine = createRemovalEngine({
    store: ctx.store, mapBounded: ctx.mapBounded, listEntries: ctx.listEntries,
  });
  const {
    failures, removedPageIds, remainingPageIds, cleanedSeqs,
  } = await removeInOrder({ engine, markers, removableOps, operations, S });
  const cleanedSet = new Set(cleanedSeqs);
  const remainingSeqs = operations
    .filter((op) => !cleanedSet.has(op.seq)).map((op) => op.seq);
  if (!failures.length) ctx.pruneCache(S.markerCache, new Set());
  return {
    status: failures.length || remainingSeqs.length ? 'partial' : 'cleaned',
    cleanedSeqs,
    remainingSeqs,
    removedPageIds,
    remainingPageIds,
    failures,
    blockers,
  };
}
  Object.assign(ctx, { cleanup });
}
