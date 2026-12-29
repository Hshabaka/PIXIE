// PIXIE features/pages/sync/status-view: what the UI and the tests read from a session - the review state, the status line, and the two promises they can wait on.
// Extracted from sync-session.mjs. ctx and S are passed in.
import { PROOF_PAGE_ID } from '../page-library.mjs';

export function createStatusView(ctx, S) {
  return {
    reviewState: () => ({
      conflicts: [...S.conflicts.keys()],
      held: [...S.heldIds],
      dirty: ctx.engine.dirtyIds(PROOF_PAGE_ID),
      relationIssues: ctx.relationIssues(),
      pendingOps: S.pendingOps.map((op) => ({ ...op })),
      deferredWatermarkCheck: ctx.acknowledgementDebt(),
      tagHeld: ctx.tagSession.heldIssues(),
      tagUnknownIds: ctx.tagSession.unknownIds(),
      tagConflicts: ctx.tagSession.conflicts().map((conflict) => conflict.id),
    }),
    status: () => ({
      appliedOp: S.appliedOp,
      ownActive: S.ownActive,
      ownName: S.ownName,
      presenceKnown: S.presenceKnown,
      pendingOps: [...S.pendingOps],
      held: [...S.heldIds],
      relationIssues: ctx.relationIssues(),
      deferredWatermarkCheck: ctx.acknowledgementDebt(),
      ackPending: S.ackPromise !== null,
      tagRefreshPending: S.tagRefreshPromise !== null,
      tagRefreshWarning: S.tagRefreshWarningState,
      lastTagRefresh: S.lastTagRefresh,
      tagHeld: ctx.tagSession.heldIssues(),
      tagUnknownIds: ctx.tagSession.unknownIds(),
    }),
    // Settles when a scheduled background acknowledgement lands (or
    // immediately when none is in flight).
    whenAcknowledged: () => S.ackPromise ?? Promise.resolve(null),
    // Settles when a scheduled background unknown-tag refresh lands/fails.
    whenTagsRefreshed: () => S.tagRefreshPromise ?? Promise.resolve(S.lastTagRefresh),
  };
}
