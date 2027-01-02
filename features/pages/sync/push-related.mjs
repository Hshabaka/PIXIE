// PIXIE features/pages/sync/push-related: what a proven parent delete owes its
// children, and how a child's own push result folds back into the parent's.
// State is passed in: the caller owns the session state and the timing.
import { deleteParentPlan } from '../../../core/page-tree.mjs';

// Owner delete-parent rule: children are not moved while the
// delete is merely local or conflicted. Only after the parent
// delete is proven in the cloud do live direct children move to
// the nearest live ancestor (grandparent first) or root, each by
// its own conditional page write so a concurrent child edit
// merges and a concurrent child move conflicts visibly. Cascade
// happens only through deletePage(..., { cascade: true }).
// ctx-contract: requires=candidatePages,engine,pushOnePageInner,requestDelta install-requires=- provides=-
export async function reparentChildrenAfterDelete(ctx, S, finalPage) {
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
export function withRelatedResults(ctx, S, result, relatedResults, started, requestsBefore) {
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
