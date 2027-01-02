// PIXIE core/lifecycle/retention: Approved snapshot retention plan/preview/prune and coverage revalidation.
// Installed by lifecycle.mjs on the shared ctx and S (the one
// mutable lifecycle state object). Cross-module calls go through
// ctx; cleanup guards are unchanged by this division.
import { isRevMismatch } from './records.mjs';
import { snapshotRetentionPlan } from '../deletion-log.mjs';

// ctx-contract: requires=listEntries,mapBounded,readOperationIndex,readPresenceCards,readSnapshotIndex,readSnapshots,state,store install-requires=state provides=previewSnapshotRetention,pruneSnapshotRetention,revalidateSnapshotCoverage,snapshotRetentionState
export function installRetention(ctx) {
  const S = ctx.state;
// Approved retention plan over content-verified snapshots.
// protectedThroughSeq is the latest operation whose deletion
// cleanup has not completed; the newest snapshot covering it
// is never a candidate. Preview and execution share this plan.
async function snapshotRetentionState(options = {}) {
  const [opIndex, presenceCards, snapshots] = await Promise.all([
    ctx.readOperationIndex(), ctx.readPresenceCards(),
    ctx.readSnapshots({ verifyAll: true }),
  ]);
  const active = presenceCards.filter((card) => card.active !== false);
  const snapshotSeq = Math.max(0, ...snapshots
    .filter((entry) => entry.verified)
    .map((entry) => entry.snapshot.throughSeq ?? 0));
  const latestSeq = opIndex.operations.at(-1)?.seq ?? 0;
  const watermark = Math.max(latestSeq, opIndex.watermark ?? 0);
  const cleanupFloorSeq = active.length
    ? Math.min(...active.map((card) => card.appliedOp ?? 0), snapshotSeq)
    : 0;
  const protectedThroughSeq = latestSeq > 0
    ? latestSeq
    : (watermark > snapshotSeq ? watermark : 0);
  return {
    ...snapshotRetentionPlan(snapshots, {
      cleanupFloorSeq, protectedThroughSeq, ...options,
    }),
    latestSeq,
    watermark,
    snapshotSeq,
  };
}

async function previewSnapshotRetention(options = {}) {
  return ctx.snapshotRetentionState(options);
}

// Execute the approved retention policy: conditional deletes
// by exact revision, bounded parallel, then one scoped backups/
// index verifies absence. A candidate without a revision, or
// whose revision moved, is kept and named; nothing is reported
// removed while it is still listed.
async function pruneSnapshotRetention(options = {}) {
  const plan = await ctx.snapshotRetentionState(options);
  const removable = plan.candidates.filter((entry) => entry.rev);
  const skipped = plan.candidates.filter((entry) => !entry.rev)
    .map((entry) => ({ ...entry, reason: 'missing-revision-keep' }));
  const removed = [];
  const failed = [];
  await ctx.mapBounded(removable, async (entry) => {
    try {
      await ctx.store.remove(entry.path, entry.rev, { verify: false });
      removed.push(entry);
    } catch (error) {
      failed.push({
        ...entry,
        reason: isRevMismatch(error)
          ? 'revision-moved-keep'
          : `delete-failed-keep: ${error?.code ?? error?.message ?? String(error)}`,
      });
    }
  }, 8);
  if (removed.length) {
    const remaining = new Set((await ctx.listEntries('backups/'))
      .map((entry) => entry.path));
    const unverified = removed.filter((entry) => remaining.has(entry.path));
    for (const entry of unverified) {
      failed.push({ ...entry, reason: 'delete-unverified-keep' });
    }
    const verifiedRemoved = removed.filter((entry) => !remaining.has(entry.path));
    removed.length = 0;
    removed.push(...verifiedRemoved);
    const removedPaths = new Set(removed.map((entry) => entry.path));
    for (const path of removedPaths) S.snapshotCache.delete(path);
    if (S.snapshotIndexCache) {
      S.snapshotIndexCache = S.snapshotIndexCache
        .filter((entry) => !removedPaths.has(entry.path));
    }
  }
  return {
    ...plan,
    status: failed.length || skipped.length ? 'partial' : 'pruned',
    removed: removed.sort((a, b) => String(a.path).localeCompare(String(b.path))),
    skipped: [...skipped, ...failed],
  };
}

// Revalidate previously proved snapshot coverage against a
// fresh backups/ index before cleanup removes anything: the
// covering snapshot may have been deleted (retention elsewhere,
// manual removal) since it was proved, and a bare remembered
// number must never authorize final deletion on its own. One
// scoped index, overlapped with the other cleanup indexes, is
// the whole cost when the exact path+revision is still listed
// in the verified-coverage cache; only when the cache cannot
// prove coverage for this watermark is the highest remaining
// snapshot's content verified (reusing the same index, so no
// second listing). Ordinary sync never pays any of this.
async function revalidateSnapshotCoverage(watermark) {
  const index = await ctx.readSnapshotIndex();
  const cachedCoverage = Math.max(0, ...index.map((entry) => {
    const cached = S.snapshotCache.get(entry.path);
    return cached && entry.rev && cached.rev === entry.rev
      ? cached.snapshot.throughSeq ?? 0 : 0;
  }));
  if (cachedCoverage >= watermark) return cachedCoverage;
  const snapshots = await ctx.readSnapshots({ index });
  return snapshots.at(-1)?.snapshot.throughSeq ?? 0;
}
  Object.assign(ctx, { snapshotRetentionState, previewSnapshotRetention, pruneSnapshotRetention, revalidateSnapshotCoverage });
}
