// PIXIE core/lifecycle/cleanup: Guarded final-deletion cleanup. This file is
// the orchestration only: evidence (cleanup-evidence), marker proof
// (cleanup-markers) and the removal pass (cleanup-removals) live in their own
// files, and the guards are unchanged by that division.
// Installed by lifecycle.mjs on the shared ctx and S (the one
// mutable lifecycle state object). Cross-module calls go through
// ctx.
import { readVerdict, seedMarkers, startEvidence } from './cleanup-evidence.mjs';
import { findDeletedMarkers, readEligibleBodies } from './cleanup-markers.mjs';
import { removeMarkers, removeOperations } from './cleanup-removals.mjs';

export function installCleanup(ctx) {
  const S = ctx.state;
// knownSnapshotSeq is coverage this session already proved by content readback
// (its own snapshot creation) or by a verified readSnapshots. It is only a hint
// for where coverage should be: before any removal it is revalidated against a
// fresh backups/ index, so a since-deleted snapshot blocks cleanup instead of
// being trusted from memory. Cards and operations are likewise read fresh, so
// no guard is stale.
async function cleanup({ knownSnapshotSeq = null, knownPages = [] } = {}) {
  seedMarkers(S, knownPages);
  const {
    opIndexPromise, presenceCardsPromise, coveragePromise, pagesIndexPromise,
  } = startEvidence(ctx, knownSnapshotSeq);
  const [opIndex, presenceCards, snapshotSeq] = await Promise.all([
    opIndexPromise, presenceCardsPromise, coveragePromise,
  ]);
  const operations = opIndex.operations;
  const watermark = Math.max(operations.at(-1)?.seq ?? 0, opIndex.watermark ?? 0);
  const { blockers, eligible, fullCleanup } = readVerdict({
    operations, presenceCards, snapshotSeq, watermark,
  });
  if (operations.length && !eligible.length) {
    await pagesIndexPromise; // settle speculative index for a complete ledger
    return {
      status: 'blocked', cleanedSeqs: [],
      remainingSeqs: operations.map((op) => op.seq),
      removedPageIds: [], remainingPageIds: [], failures: [], blockers,
    };
  }
  const { eligibleBodies, latestEligibleByPage } = await readEligibleBodies(ctx, S, eligible);
  const { markers, deletedMarkerIds } = await findDeletedMarkers(ctx, S, {
    pagesIndexPromise, eligibleBodies, latestEligibleByPage, fullCleanup, operations, watermark,
  });
  // Partial cleanup retains an eligible delete operation while its marker still
  // exists, so the proof survives until a full cleanup can use it.
  const removableOps = eligible.filter((op) => {
    if (fullCleanup) return true;
    const body = eligibleBodies.find((item) => item?.seq === op.seq);
    return !(body?.type === 'delete' && deletedMarkerIds.has(body.pageId));
  });
  if (!operations.length && !markers.length) {
    return {
      status: 'nothing', cleanedSeqs: [], remainingSeqs: [],
      removedPageIds: [], remainingPageIds: [], failures: [], blockers,
    };
  }
  // Removal order is the convergence guarantee: markers first and proven gone,
  // then the operation records that were their proof. Partial progress is
  // reported explicitly (status 'partial', named failures, only verified
  // removals claimed) rather than thrown after some deletes already landed.
  const markerPass = await removeMarkers(ctx, S, markers);
  const removedPageIds = markerPass.markerResults.filter((r) => r.removed).map((r) => r.pageId);
  const remainingPageIds = markerPass.markerResults.filter((r) => !r.removed).map((r) => r.pageId);
  const opPass = await removeOperations(ctx, S, { removableOps, remainingPageIds });
  const failures = [...markerPass.failures, ...opPass.failures];
  const cleanedSeqs = opPass.opResults.filter((r) => r.removed).map((r) => r.seq);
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
