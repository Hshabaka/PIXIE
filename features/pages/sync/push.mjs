// PIXIE features/pages/sync/push: Page Push: review/merge/conflict, parent-delete reparenting, related results, bounded-parallel dirty pushes.
// Installed by sync-session.mjs on the shared ctx and S (the one
// mutable session state object). Cross-module calls go through
// ctx; no module keeps a private copy of another module's state.
import { parsePage, serializePage } from '../../../core/page.mjs';
import { PROOF_PAGE_ID } from '../page-library.mjs';
import { deletedTagGuard, relationGuard } from './push-guards.mjs';
import { planReview, runIndexReview } from './push-review.mjs';
import {
  reparentChildrenAfterDelete as reparentWithState,
  withRelatedResults as relatedWithState,
} from './push-related.mjs';

export function installPush(ctx) {
  const S = ctx.state;
async function pushOnePageInner(page, restartDepth = 0) {
  const started = performance.now();
  const requestsBefore = ctx.requestSnapshot();
  const timings = { layoutMs: 0, activeMs: 0, reviewMs: 0, writeMs: 0, finishMs: 0 };
  ctx.engine.setLocal(page);
  const held = relationGuard(ctx, S, page) ?? deletedTagGuard(ctx, S, page);
  if (held) {
    return {
      ...held.result, durationMs: Math.round(performance.now() - started), timings,
      requests: ctx.requestDelta(requestsBefore), appliedOp: S.appliedOp, ownName: S.ownName,
      reviewReason: held.reviewReason,
    };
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
  const remoteBeforePredicted = remoteEntry
    ? { page: parsePage(remoteEntry.text), rev: remoteEntry.rev } : null;
  const predicted = ctx.predictedPushTransition(page, remoteBeforePredicted, hadBaseBefore);
  phase = performance.now();
  const { result, allocationOutcome } = await ctx.writeWithAllocation(
    predicted,
    () => ctx.engine.push(page, { reviewedEntry: remoteEntry }),
  );
  timings.writeMs = Math.round(performance.now() - phase);
  S.heldIds.delete(page.id);
  if (result.status === 'conflict') {
    S.conflicts.set(page.id, result);
    return {
      ...result, durationMs: Math.round(performance.now() - started), timings,
      requests: ctx.requestDelta(requestsBefore), appliedOp: S.appliedOp, ownName: S.ownName, reviewReason,
    };
  }
  S.conflicts.delete(page.id);
  S.pullHeldEntries.delete(page.id); // proven write supersedes held remote copy
  // The conditional write just proved the new cloud revision.
  // Record it in the Pull index so the next explicit Push of
  // this page (for example Restore right after Delete) reuses
  // it instead of paying a fresh review read for a revision
  // this device itself just wrote.
  if (result.rev) {
    if (!S.pullIndex) S.pullIndex = new Map();
    S.pullIndex.set(page.id, result.rev);
    if (result.id) S.pullItemIds.set(page.id, result.id);
  }
  const finalPage = result.page ?? page;
  phase = performance.now();
  const { appended, warning, pendingOperation } = await ctx.queueFinish(() => ctx.finish(
    result.remoteBefore ?? null, finalPage, hadBaseBefore, { allocationOutcome },
  ));
  timings.finishMs = Math.round(performance.now() - phase);
  return {
    ...result,
    // Never report synced/merged until the operation record
    // has landed; a pending record is its own explicit state.
    status: pendingOperation ? 'pending-operation' : result.status,
    page: finalPage,
    appended,
    warning,
    pendingOperation,
    durationMs: Math.round(performance.now() - started),
    timings,
    requests: ctx.requestDelta(requestsBefore),
    appliedOp: S.appliedOp,
    ownName: S.ownName,
    reviewReason,
  };
}

async function pushPageInner(page) {
  const started = performance.now();
  const requestsBefore = ctx.requestSnapshot();
  const result = await ctx.pushOnePageInner(page);
  if (!['synced', 'merged', 'already-deleted'].includes(result.status)
      || !(result.page ?? page).deleted) {
    return { ...result, relatedResults: [] };
  }
  const relatedResults = await reparentWithState(ctx, S, result.page ?? page);
  return relatedWithState(ctx, S, result, relatedResults, started, requestsBefore);
}

async function pushDirty() {
  const localById = new Map(ctx.engine.listLocal().map((page) => [page.id, page]));
  const depthCache = new Map();
  const depth = (page) => {
    if (depthCache.has(page.id)) return depthCache.get(page.id);
    const chain = [];
    const seen = new Set();
    let current = page;
    while (current?.parentId && localById.has(current.parentId)
      && !seen.has(current.id) && !depthCache.has(current.id)) {
      seen.add(current.id);
      chain.push(current);
      current = localById.get(current.parentId);
    }
    let value = current && depthCache.has(current.id)
      ? depthCache.get(current.id) : 0;
    for (let i = chain.length - 1; i >= 0; i -= 1) {
      value += 1;
      depthCache.set(chain[i].id, value);
    }
    if (!chain.length) depthCache.set(page.id, 0);
    return depthCache.get(page.id);
  };
  const dirty = ctx.engine.dirtyPages(PROOF_PAGE_ID)
    .sort((a, b) => depth(a) - depth(b) || a.order - b.order || a.id.localeCompare(b.id));
  const pending = new Map();
  for (const page of dirty) {
    // Created and deleted before ever syncing: nothing exists in
    // the cloud to delete, so no marker or operation is uploaded.
    if (page.deleted && !ctx.engine.basePage(page.id) && !ctx.engine.isAbsent(page.id)) {
      ctx.engine.markAbsent(page);
      S.heldIds.delete(page.id);
    } else pending.set(page.id, page);
  }
  const resultsById = new Map();
  const errors = [];
  const succeeded = (result) => ['synced', 'merged', 'already-deleted'].includes(result?.status);
  // Independent dirty pages upload with bounded parallelism.
  // A dirty parent always completes before its child starts; if
  // the parent conflicts/fails, the child is held locally rather
  // than uploaded pointing at a parent the cloud does not have.
  // Result order remains the deterministic parent-first order.
  while (pending.size) {
    let progressed = false;
    for (const page of [...pending.values()]) {
      if (!page.parentId || !resultsById.has(page.parentId)) continue;
      if (!succeeded(resultsById.get(page.parentId))) {
        resultsById.set(page.id, {
          status: 'held', reason: 'parent-not-synced', page,
          conflicts: [{ line: -1, reason: 'parent-not-synced', parentId: page.parentId }],
        });
        S.heldIds.add(page.id);
        pending.delete(page.id);
        progressed = true;
      }
    }
    const ready = [...pending.values()]
      .filter((page) => !page.parentId || !pending.has(page.parentId));
    if (!ready.length) {
      if (progressed) continue;
      // Parent cycle: let the relation guard judge one page
      // explicitly instead of spinning or uploading the cycle.
      ready.push(pending.values().next().value);
    }
    let cursor = 0;
    async function worker() {
      while (cursor < ready.length) {
        const captured = ready[cursor++];
        const page = ctx.engine.getLocal(captured.id) ?? captured;
        pending.delete(page.id);
        try {
          const result = await ctx.pushPage(page);
          resultsById.set(page.id, result);
          for (const related of result.relatedResults ?? []) {
            if (pending.has(related.page.id)) {
              pending.delete(related.page.id);
              resultsById.set(related.page.id, related);
            }
          }
        } catch (error) {
          errors.push(error);
          resultsById.set(page.id, { status: 'failed', page, error });
        }
      }
    }
    await Promise.all(Array.from({ length: Math.min(4, ready.length) }, worker));
  }
  const results = dirty
    .filter((page) => resultsById.has(page.id))
    .map((page) => resultsById.get(page.id));
  if (errors.length) {
    errors[0].pushResults = results;
    throw errors[0];
  }
  return results;
}

  Object.assign(ctx, {
    pushOnePageInner,
    pushPageInner,
    pushDirty,
    reparentChildrenAfterDelete: (page) => reparentWithState(ctx, S, page),
    withRelatedResults: (result, related, started, before) =>
      relatedWithState(ctx, S, result, related, started, before),
  });
}
