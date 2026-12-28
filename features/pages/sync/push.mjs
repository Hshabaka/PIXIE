// PIXIE features/pages/sync/push: Page Push: review/merge/conflict, parent-delete reparenting, related results, bounded-parallel dirty pushes.
// Installed by sync-session.mjs on the shared ctx and S (the one
// mutable session state object). Cross-module calls go through
// ctx; no module keeps a private copy of another module's state.
import { serializePage } from '../../../core/page.mjs';
import { deleteParentPlan } from '../../../core/page-tree.mjs';
import { PROOF_PAGE_ID } from '../page-library.mjs';
import { deletedTagGuard, relationGuard } from './push-guards.mjs';
import { readReview } from './push-review.mjs';
import { writePage } from './push-write.mjs';

export function installPush(ctx) {
  const S = ctx.state;
async function pushOnePageInner(page, restartDepth = 0) {
  const started = performance.now();
  const requestsBefore = ctx.requestSnapshot();
  const timings = { layoutMs: 0, activeMs: 0, reviewMs: 0, writeMs: 0, finishMs: 0 };
  const held = (guard) => ({
    ...guard.result, durationMs: Math.round(performance.now() - started), timings,
    requests: ctx.requestDelta(requestsBefore), appliedOp: S.appliedOp, ownName: S.ownName,
    reviewReason: guard.reviewReason,
  });
  ctx.engine.setLocal(page);
  const relation = relationGuard(ctx, S, page);
  if (relation) return held(relation);
  const deletedTag = deletedTagGuard(ctx, S, page);
  if (deletedTag) return held(deletedTag);
  let phase = performance.now();
  await ctx.store.ensureLayout();
  timings.layoutMs = Math.round(performance.now() - phase);
  // Fresh presence/deactivation check and cloud review read are independent;
  // run them in parallel. Upload still waits for both, so a deactivated device
  // never uploads.
  const timed = async (key, action) => {
    const at = performance.now();
    try { return await action(); } finally {
      timings[key] = Math.round(performance.now() - at);
    }
  };
  // Request budget for a small edit: reuse the just-completed Pull index when
  // its revision still equals the exact base (or the page is brand-new and
  // absent from the index). The conditional PUT (If-Match) guards any writer
  // landing after the index; a mismatch re-reviews fresh and merges/conflicts.
  const basePage = ctx.engine.basePage(page.id);
  const baseRev = ctx.engine.baseRev(page.id);
  const baseItemId = ctx.engine.baseItemId?.(page.id) ?? S.pullItemIds.get(page.id) ?? null;
  const [, review] = await Promise.all([
    timed('activeMs', () => ctx.requireActive('Push')),
    timed('reviewMs', () => readReview(ctx, S, page, { basePage, baseRev, baseItemId })),
  ]);
  const { entry: remoteEntry, reason: reviewReason } = review;
  const newerLocal = ctx.engine.getLocal(page.id);
  if (restartDepth < 3 && newerLocal
      && serializePage(newerLocal) !== serializePage(page)) {
    // Edit saved during guard/review: push the newer copy through the same
    // guards instead of the stale snapshot.
    return ctx.pushOnePageInner(newerLocal, restartDepth + 1);
  }
  const hadBaseBefore = Boolean(basePage);
  const write = await writePage(ctx, S, { page, remoteEntry, hadBaseBefore });
  timings.writeMs = write.writeMs;
  timings.finishMs = write.finishMs;
  if (write.conflict) {
    return {
      ...write.result, durationMs: Math.round(performance.now() - started), timings,
      requests: ctx.requestDelta(requestsBefore), appliedOp: S.appliedOp, ownName: S.ownName, reviewReason,
    };
  }
  return {
    ...write.result,
    // Never report synced/merged until the operation record has landed; a
    // pending record is its own explicit state.
    status: write.pendingOperation ? 'pending-operation' : write.result.status,
    page: write.finalPage,
    appended: write.appended,
    warning: write.warning,
    pendingOperation: write.pendingOperation,
    durationMs: Math.round(performance.now() - started),
    timings,
    requests: ctx.requestDelta(requestsBefore),
    appliedOp: S.appliedOp,
    ownName: S.ownName,
    reviewReason,
  };
}

// Owner delete-parent rule: children are not moved while the
// delete is merely local or conflicted. Only after the parent
// delete is proven in the cloud do live direct children move to
// the nearest live ancestor (grandparent first) or root, each by
// its own conditional page write so a concurrent child edit
// merges and a concurrent child move conflicts visibly. Cascade
// happens only through deletePage(..., { cascade: true }).
async function reparentChildrenAfterDelete(finalPage) {
  if (!finalPage?.deleted) return [];
  const plan = deleteParentPlan(ctx.candidatePages(finalPage), finalPage.id);
  const results = [];
  let cursor = 0;
  async function worker() {
    while (cursor < plan.reparent.length) {
      const move = plan.reparent[cursor++];
      const child = ctx.engine.getLocal(move.pageId);
      if (!child || child.deleted || child.parentId !== finalPage.id) continue;
      if (S.conflicts.has(child.id) || S.heldIds.has(child.id)) {
        results.push({
          status: 'held', reason: 'child-conflict-held', page: child,
          reparent: move,
          conflicts: [{ line: -1, reason: 'child-conflict-held', pageId: child.id }],
        });
        continue;
      }
      const moved = { ...child, parentId: move.toParentId };
      ctx.engine.setLocal(moved);
      try {
        const result = await ctx.pushOnePageInner(moved);
        results.push({ ...result, reparent: move });
      } catch (error) {
        S.heldIds.add(child.id);
        results.push({
          status: 'failed', reason: 'child-reparent-failed', page: moved,
          reparent: move, error,
          warning: `Parent deleted, but moving child ${child.id} is pending: ${error.message}`,
        });
      }
    }
  }
  await Promise.all(Array.from(
    { length: Math.min(4, plan.reparent.length) }, worker,
  ));
  return results.sort((a, b) => plan.reparent.findIndex((move) => move.pageId === a.page.id)
    - plan.reparent.findIndex((move) => move.pageId === b.page.id));
}
function withRelatedResults(result, relatedResults, started, requestsBefore) {
  if (!relatedResults.length) return { ...result, relatedResults };
  const relatedConflict = relatedResults.find((item) => item.status === 'conflict');
  const relatedHeld = relatedResults.find((item) =>
    ['held', 'failed', 'pending-operation'].includes(item.status));
  const warnings = relatedResults.map((item) => item.warning).filter(Boolean);
  return {
    ...result,
    status: result.status === 'pending-operation' ? result.status
      : relatedConflict ? 'conflict'
      : relatedHeld ? 'held' : result.status,
    conflicts: relatedConflict
      ? [...(result.conflicts ?? []), ...(relatedConflict.conflicts ?? [])]
      : result.conflicts,
    warning: [result.warning, ...warnings].filter(Boolean).join('\n'),
    relatedResults,
    reparented: relatedResults.filter((item) =>
      ['synced', 'merged'].includes(item.status)).length,
    durationMs: Math.round(performance.now() - started),
    requests: ctx.requestDelta(requestsBefore),
    appliedOp: S.appliedOp,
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
  const relatedResults = await ctx.reparentChildrenAfterDelete(result.page ?? page);
  return ctx.withRelatedResults(result, relatedResults, started, requestsBefore);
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

  Object.assign(ctx, { pushOnePageInner, reparentChildrenAfterDelete, withRelatedResults, pushPageInner, pushDirty });
}
