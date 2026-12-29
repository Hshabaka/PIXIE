// PIXIE features/pages/sync/state-io: exporting a session's state and importing it back, field by field, with the tag session's own state included.
// Extracted from sync-session.mjs. ctx and S are passed in.
export function createStateIo(ctx, S) {
  return {
    exportState: () => ({
      engine: ctx.engine.exportState(),
      appliedOp: S.appliedOp,
      ownActive: S.ownActive,
      ownName: S.ownName,
      presenceKnown: S.presenceKnown,
      pendingOps: S.pendingOps,
      conflicts: [...S.conflicts.entries()],
      held: [...S.heldIds],
      ownCard: S.ownCard,
      presenceCards: ctx.lifecycle.exportPresenceCards?.() ?? [],
      snapshotState: ctx.lifecycle.exportSnapshotState?.() ?? null,
      operations: ctx.lifecycle.exportOperations?.() ?? [],
      sequence: ctx.lifecycle.exportSequence?.() ?? null,
      deferredWatermarkCheck: ctx.acknowledgementDebt(),
      sequenceRefreshNeeded: S.sequenceRefreshNeeded,
      locallyAuthoredUnknownTagIds: [...S.locallyAuthoredUnknownTagIds],
      tags: ctx.tagSession.exportState(),
    }),
    importState: (state) => {
      ctx.engine.importState(state?.engine);
      S.appliedOp = Number.isInteger(state?.appliedOp) ? state.appliedOp : 0;
      S.ownActive = state?.ownActive !== false;
      S.ownName = typeof state?.ownName === 'string' ? state.ownName : '';
      S.presenceKnown = state?.presenceKnown === true;
      S.pendingOps = Array.isArray(state?.pendingOps) ? state.pendingOps : [];
      S.conflicts = new Map(state?.conflicts ?? []);
      S.heldIds = new Set(state?.held ?? []);
      S.ownCard = state?.ownCard?.rev ? state.ownCard : null;
      S.ownCardVerified = false;
      if (S.ownCard) ctx.lifecycle.seedPresence?.(S.ownCard);
      ctx.lifecycle.seedPresenceCards?.(state?.presenceCards);
      ctx.lifecycle.seedSnapshotState?.(state?.snapshotState);
      ctx.lifecycle.seedOperations?.(state?.operations);
      ctx.lifecycle.seedSequence?.(state?.sequence);
      S.deferredWatermarkCheck = state?.deferredWatermarkCheck === true
        || (S.ownCard !== null && S.appliedOp > (S.ownCard.appliedOp ?? 0));
      S.sequenceRefreshNeeded = state?.sequenceRefreshNeeded === true;
      S.locallyAuthoredUnknownTagIds = new Set(
        Array.isArray(state?.locallyAuthoredUnknownTagIds)
          ? state.locallyAuthoredUnknownTagIds : [],
      );
      ctx.tagSession.importState(state?.tags);
    },
  };
}
