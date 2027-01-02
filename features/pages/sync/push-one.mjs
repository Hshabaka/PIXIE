// PIXIE features/pages/sync/push-one: the decision path for one page push: guards, layout, base resolution, review, write and finish.
// Extracted from push.mjs. ctx and S are passed in, so the branches read
// the live state instead of capturing the installing closure.
import { serializePage } from '../../../core/page.mjs';
import { deletedTagGuard, relationGuard } from './push-guards.mjs';
import { planReview, runIndexReview } from './push-review.mjs';
import { finishWrite, writePage } from './push-write.mjs';

// ctx-contract: requires=engine,pushOnePageInner,requestDelta,requestSnapshot,requireActive,store install-requires=- provides=-
export function createPushOnePageInner(ctx, S) {
  return async function pushOnePageInner(page, restartDepth = 0) {
  const started = performance.now();
  const requestsBefore = ctx.requestSnapshot();
  const timings = { layoutMs: 0, activeMs: 0, reviewMs: 0, writeMs: 0, finishMs: 0 };
  ctx.engine.setLocal(page);
  const held = relationGuard(ctx, S, page) ?? deletedTagGuard(ctx, S, page);
  if (held) {
    return resultEnvelope(ctx, S, held.result,
      { started, timings, requestsBefore, reviewReason: held.reviewReason });
  }
  let phase = performance.now();
  await ctx.store.ensureLayout();
  timings.layoutMs = Math.round(performance.now() - phase);
  // Fresh presence/deactivation check and cloud review read are
  // independent; run them in parallel. Upload still waits for
  // both, so a deactivated device never uploads.
  const timed = async (key, action) => {
    const at = performance.now();
    try { return await action(); } finally {
      timings[key] = Math.round(performance.now() - at);
    }
  };
  // Request budget for a small edit: reuse the just-completed
  // Pull index when its revision still equals the exact base
  // (or the page is brand-new and absent from the index). The
  // conditional PUT (If-Match) guards any writer landing after
  // the index; a mismatch re-reviews fresh and merges/conflicts.
  // A changed index revision (held/returning) still pays the
  // full review read, because merge needs the remote text.
  //
  // Explicit Push after reload used to pay resolve-index +
  // review-content for the parent and again for every reparented
  // child (live parent delete: 5678ms/9 Graph), even though the
  // exact base page/revision were persisted. Now: a persisted
  // base item id is reused directly (conditional PUT is the
  // guard; a cloud move 412s into fresh review/merge/conflict),
  // and a legacy base without an id pays ONE scoped pages-index
  // overlapped with the device-active stat. That index proves
  // the parent revision and seeds every child's id/revision, so
  // reparenting is one conditional PUT per child, no re-review.
  const basePage = ctx.engine.basePage(page.id);
  const baseRev = ctx.engine.baseRev(page.id);
  const baseItemId = ctx.engine.baseItemId?.(page.id) ?? S.pullItemIds.get(page.id) ?? null;
  const plan = planReview(ctx, S, page, { basePage, baseRev, baseItemId });
  let reviewReason = plan.reason;
  const reviewFromIndex = () => runIndexReview(ctx, S, page,
    { basePage, baseRev, baseItemId, setReason: (reason) => { reviewReason = reason; } });
  const [, remoteEntry] = await Promise.all([
    timed('activeMs', () => ctx.requireActive('Push')),
    timed('reviewMs', async () => (plan.reason === 'pages-index-review'
      ? reviewFromIndex()
      : plan.entry)),
  ]);
  const newerLocal = ctx.engine.getLocal(page.id);
  if (restartDepth < 3 && newerLocal
      && serializePage(newerLocal) !== serializePage(page)) {
    // Edit saved during guard/review: push the newer copy
    // through the same guards instead of the stale snapshot.
    return ctx.pushOnePageInner(newerLocal, restartDepth + 1);
  }
  const hadBaseBefore = Boolean(basePage);
  const written = await writePage(ctx, S, page, { remoteEntry, basePage, timings });
  const { result, allocationOutcome } = written;
  if (result.status === 'conflict') {
    S.conflicts.set(page.id, result);
    return resultEnvelope(ctx, S, result, { started, timings, requestsBefore, reviewReason });
  }
  const { finalPage, appended, warning, pendingOperation } = await finishWrite(
    ctx, page, { result, allocationOutcome, hadBaseBefore, timings });
  // Never report synced/merged until the operation record has landed;
  // a pending record is its own explicit state.
  return resultEnvelope(ctx, S, {
    ...result,
    status: pendingOperation ? 'pending-operation' : result.status,
    page: finalPage,
    appended,
    warning,
    pendingOperation,
  }, { started, timings, requestsBefore, reviewReason });
}
}

function resultEnvelope(ctx, S, extra, { started, timings, requestsBefore, reviewReason }) {
  return {
    ...extra,
    durationMs: Math.round(performance.now() - started),
    timings,
    requests: ctx.requestDelta(requestsBefore),
    appliedOp: S.appliedOp,
    ownName: S.ownName,
    reviewReason,
  };
}
