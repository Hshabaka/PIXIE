// PIXIE features/pages/sync/push-guards: the two holds a Push takes before it
// uploads anything. A page whose relations block the write is held with the
// relation conflict, and a page newly assigning a definition this device knows
// is deleted is held before upload with the assignment preserved locally. A
// pre-existing assignment never traps editing: concurrent assign-versus-delete
// surfaces as a held issue instead.
import { normalizePage } from '../../../core/page.mjs';

export function relationGuard(ctx, S, page) {
  const relationBlock = ctx.blockingRelationIssues(page);
  if (!relationBlock.length) return null;
  const result = ctx.relationConflict(page, relationBlock);
  S.conflicts.set(page.id, result);
  S.heldIds.add(page.id);
  return { result, reviewReason: 'relation-guard' };
}

export function deletedTagGuard(ctx, S, page) {
  const deletedTagIds = page.deleted ? []
    : ctx.tagSession.newlyAssignedDeletedIds(page, ctx.engine.basePage(page.id));
  if (!deletedTagIds.length) return null;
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
  return { result, reviewReason: 'tag-guard' };
}
