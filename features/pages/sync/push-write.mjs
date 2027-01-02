// PIXIE features/pages/sync/push-write: the conditional write a reviewed Push
// makes, the session bookkeeping it owes afterwards, and the operation record
// it finishes with. The conditional PUT is the guard: a writer landing after
// the review turns into a fresh review, a merge or a conflict.
import { parsePage } from '../../../core/page.mjs';

// ctx-contract: requires=engine,finish,predictedPushTransition,queueFinish,writeWithAllocation install-requires=- provides=-
export async function writePage(ctx, S, page, { remoteEntry, basePage, timings }) {
  const remoteBefore = remoteEntry
    ? { page: parsePage(remoteEntry.text), rev: remoteEntry.rev } : null;
  const predicted = ctx.predictedPushTransition(page, remoteBefore, Boolean(basePage));
  const at = performance.now();
  const { result, allocationOutcome } = await ctx.writeWithAllocation(
    predicted,
    () => ctx.engine.push(page, { reviewedEntry: remoteEntry }),
  );
  timings.writeMs = Math.round(performance.now() - at);
  S.heldIds.delete(page.id);
  if (result.status === 'conflict') return { result, allocationOutcome };
  S.conflicts.delete(page.id);
  // A proven write supersedes the held remote copy.
  S.pullHeldEntries.delete(page.id);
  // The conditional write just proved the new cloud revision. Record it so the
  // next explicit Push of this page (Restore right after Delete) reuses it
  // instead of paying a fresh review read for a revision this device wrote.
  if (result.rev) {
    if (!S.pullIndex) S.pullIndex = new Map();
    S.pullIndex.set(page.id, result.rev);
    if (result.id) S.pullItemIds.set(page.id, result.id);
  }
  return { result, allocationOutcome };
}

export async function finishWrite(ctx, page, { result, allocationOutcome, hadBaseBefore, timings }) {
  const finalPage = result.page ?? page;
  const at = performance.now();
  const done = await ctx.queueFinish(() => ctx.finish(
    result.remoteBefore ?? null, finalPage, hadBaseBefore, { allocationOutcome },
  ));
  timings.finishMs = Math.round(performance.now() - at);
  return { finalPage, ...done };
}
