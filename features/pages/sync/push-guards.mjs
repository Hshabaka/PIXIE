// PIXIE features/pages/sync/push-guards: the two holds a Push takes before it
// uploads anything. A page whose relations block the write is held with the
// relation conflict; a page that newly assigns a definition this device knows
// is deleted is held with the assignment kept locally, so a restore or an
// unassign unblocks it. A pre-existing assignment never traps editing.
import { normalizePage } from '../../../core/page.mjs';

// ctx-contract: requires=blockingRelationIssues,engine,relationConflict,tagSession install-requires=- provides=-
export function relationGuard(ctx, S, page) {
  const blocked = ctx.blockingRelationIssues(page);
  if (!blocked.length) return null;
  const result = ctx.relationConflict(page, blocked);
  S.conflicts.set(page.id, result);
  S.heldIds.add(page.id);
  return { result, reviewReason: 'relation-guard' };
}

export function deletedTagGuard(ctx, S, page) {
  const ids = page.deleted ? []
    : ctx.tagSession.newlyAssignedDeletedIds(page, ctx.engine.basePage(page.id));
  if (!ids.length) return null;
  const result = {
    status: 'conflict', reviewed: true, reason: 'tag-deleted',
    conflicts: ids.map((tagId) => ({
      line: -1, reason: 'tag-deleted-assigned', tagId, pageIds: [page.id],
    })),
    local: normalizePage(page),
    remote: ctx.engine.basePage(page.id),
    remoteRev: ctx.engine.baseRev(page.id),
  };
  S.conflicts.set(page.id, result);
  S.heldIds.add(page.id);
  return { result, reviewReason: 'tag-guard' };
}
