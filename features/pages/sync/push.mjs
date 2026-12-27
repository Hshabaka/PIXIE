// PIXIE features/pages/sync/push: Page Push: review/merge/conflict, parent-delete reparenting, related results, bounded-parallel dirty pushes.
// Installed by sync-session.mjs on the shared ctx and S (the one
// mutable session state object). Cross-module calls go through
// ctx; no module keeps a private copy of another module's state.
import { normalizePage, pagePath, parsePage, serializePage } from '../../../core/page.mjs';
import { deleteParentPlan } from '../../../core/page-tree.mjs';
import { PROOF_PAGE_ID } from '../page-library.mjs';

export function installPush(ctx) {
  const S = ctx.state;
async function pushOnePageInner(page, restartDepth = 0) {
  const started = performance.now();
  const requestsBefore = ctx.requestSnapshot();
  const timings = { layoutMs: 0, activeMs: 0, reviewMs: 0, writeMs: 0, finishMs: 0 };
  ctx.engine.setLocal(page);
  const relationBlock = ctx.blockingRelationIssues(page);
  if (relationBlock.length) {
    const result = ctx.relationConflict(page, relationBlock);
    S.conflicts.set(page.id, result);
    S.heldIds.add(page.id);
    return {
      ...result, durationMs: Math.round(performance.now() - started), timings,
      requests: ctx.requestDelta(requestsBefore), appliedOp: S.appliedOp, ownName: S.ownName,
      reviewReason: 'relation-guard',
    };
  }
  // Newly assigning a definition this device knows is deleted
  // is held before upload with the assignment preserved in the
  // local page; restore the tag or unassign it, then sync. A
  // pre-existing assignment never traps editing (concurrent
  // assign-versus-delete surfaces as a held issue instead).
  const deletedTagIds = page.deleted ? []
    : ctx.tagSession.newlyAssignedDeletedIds(page, ctx.engine.basePage(page.id));
  if (deletedTagIds.length) {
    const result = {
      status: 'conflict', reviewed: true, reason: 'tag-deleted',
      conflicts: deletedTagIds.map((tagId) => ({
        line: -1, reason: 'tag-deleted-assigned', tagId, pageIds: [page.id],
      })),
      local: normalizePage(page),
      remote: ctx.engine.basePage(page.id),
      remoteRev: ctx.engine.baseRev(page.id),
    };
    S.conflicts.set(page.id, result);
    S.heldIds.add(page.id);
    return {
      ...result, durationMs: Math.round(performance.now() - started), timings,
      requests: ctx.requestDelta(requestsBefore), appliedOp: S.appliedOp, ownName: S.ownName,
      reviewReason: 'tag-guard',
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
  let reviewedEntry;
  let reviewReason;
  if (S.pullIndex && basePage && S.pullIndex.get(page.id) === baseRev) {
    reviewedEntry = { text: serializePage(basePage), rev: baseRev, id: baseItemId };
    reviewReason = 'pull-index-reused';
  } else if (S.pullIndexComplete && !basePage && !ctx.engine.isAbsent(page.id) && !S.pullIndex.has(page.id)) {
    reviewedEntry = null;
    reviewReason = 'pull-index-absent-new-page';
  } else if (S.pullHeldEntries.has(page.id)
      && S.pullHeldEntries.get(page.id).rev === S.pullIndex?.get(page.id)) {
    // Pull already fetched this exact remote revision for the
    // held edit. Re-reading it before merge/conflict detection is
    // redundant; the conditional merged PUT still guards a writer
    // landing after Pull and falls back to fresh review on 412.
    const held = S.pullHeldEntries.get(page.id);
    reviewedEntry = { text: serializePage(held.page), rev: held.rev, id: held.id ?? baseItemId };
    reviewReason = 'pull-held-entry-reused';
  } else if (S.pullIndexComplete && basePage && !S.pullIndex.has(page.id)) {
    // Complete index proved permanent absence; engine turns a
    // live local edit into the explicit remote-deleted conflict
    // and an accepted deletion into already-deleted. No PUT.
    reviewedEntry = null;
    reviewReason = 'pull-index-absent';
  } else if (basePage && baseRev && baseItemId && !S.pullIndexComplete) {
    // Never when a complete index already proved this page
    // absent/changed: that is the returning-after-cleanup case,
    // where an optimistic PUT could resurrect a permanently
    // removed page. A write-seeded partial index is not proof.
    reviewedEntry = { text: serializePage(basePage), rev: baseRev, id: baseItemId };
    reviewReason = 'known-base-reused';
  } else {
    reviewReason = 'pages-index-review';
  }
  async function reviewFromIndex() {
    if (!ctx.store.listEntries) {
      reviewReason = 'fresh-review-read';
      return ctx.store.readContent
        ? ctx.store.readContent(pagePath(page.id), { reason: 'page-review' })
        : ctx.store.read(pagePath(page.id), { reason: 'page-review' });
    }
    const entries = await ctx.store.listEntries('pages/');
    S.pullIndexComplete = true;
    S.pullIndex = new Map();
    S.pullItemIds = new Map();
    for (const entry of entries) {
      const id = entry.path.slice('pages/'.length).replace(/\.json$/, '');
      S.pullIndex.set(id, entry.rev ?? null);
      S.pullItemIds.set(id, entry.id ?? null);
    }
    const entry = entries.find((item) => item.path === pagePath(page.id)) ?? null;
    if (!entry) {
      reviewReason = 'pages-index-absent';
      return null;
    }
    if (basePage && entry.rev && entry.rev === baseRev) {
      reviewReason = 'pages-index-reused';
      return { text: serializePage(basePage), rev: baseRev, id: entry.id ?? baseItemId };
    }
    // Cloud moved since base (or an unknown page already exists):
    // merge/conflict needs the exact remote text. The listing
    // just cached this item id/revision, so this is content-only.
    reviewReason = 'pages-index-changed-content';
    return ctx.store.readContent
      ? ctx.store.readContent(pagePath(page.id), { reason: 'page-review', knownRev: entry.rev ?? null })
      : ctx.store.read(pagePath(page.id), { reason: 'page-review' });
  }
  const [, remoteEntry] = await Promise.all([
    timed('activeMs', () => ctx.requireActive('Push')),
    timed('reviewMs', async () => (reviewReason === 'pages-index-review'
      ? reviewFromIndex()
      : reviewedEntry)),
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
