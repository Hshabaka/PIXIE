// PIXIE features/pages/sync/push-write: the conditional write and the finish
// that follows it. The PUT is guarded by the reviewed revision; a conflict is
// recorded and returned without touching the Pull index, a proven write
// records the new revision so the next explicit Push reuses it, and the
// operation record lands through the finish queue so a pending record is its
// own reported state rather than a premature synced.
import { parsePage } from '../../../core/page.mjs';

export async function writePage(ctx, S, { page, remoteEntry, hadBaseBefore }) {
  const remoteBeforePredicted = remoteEntry
    ? { page: parsePage(remoteEntry.text), rev: remoteEntry.rev } : null;
  const predicted = ctx.predictedPushTransition(page, remoteBeforePredicted, hadBaseBefore);
  const writeStart = performance.now();
  const { result, allocationOutcome } = await ctx.writeWithAllocation(
    predicted,
    () => ctx.engine.push(page, { reviewedEntry: remoteEntry }),
  );
  const writeMs = Math.round(performance.now() - writeStart);
  S.heldIds.delete(page.id);
  if (result.status === 'conflict') {
    S.conflicts.set(page.id, result);
    return { result, conflict: true, writeMs, finishMs: 0 };
  }
  S.conflicts.delete(page.id);
  S.pullHeldEntries.delete(page.id); // proven write supersedes held remote copy
  // The conditional write just proved the new cloud revision. Record it in the
  // Pull index so the next explicit Push of this page (for example Restore
  // right after Delete) reuses it instead of paying a fresh review read for a
  // revision this device itself just wrote.
  if (result.rev) {
    if (!S.pullIndex) S.pullIndex = new Map();
    S.pullIndex.set(page.id, result.rev);
    if (result.id) S.pullItemIds.set(page.id, result.id);
  }
  const finalPage = result.page ?? page;
  const finishStart = performance.now();
  const { appended, warning, pendingOperation } = await ctx.queueFinish(() => ctx.finish(
    result.remoteBefore ?? null, finalPage, hadBaseBefore, { allocationOutcome },
  ));
  const finishMs = Math.round(performance.now() - finishStart);
  return {
    result, conflict: false, finalPage, appended, warning, pendingOperation, writeMs, finishMs,
  };
}
