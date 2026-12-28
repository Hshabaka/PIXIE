// PIXIE features/pages/sync/pull: Scoped delta Pull. This file is the
// orchestration only: the pending-record retry (pull-pending), the overlapped
// sequence-cache refresh (pull-watermark) and the acknowledgement decision
// (pull-ack) live in their own files, and no guard changed with the division.
// Installed by sync-session.mjs on the shared ctx and S (the one
// mutable session state object). Cross-module calls go through
// ctx; no module keeps a private copy of another module's state.
import { settleAcknowledgement } from './pull-ack.mjs';
import { retryPendingOps } from './pull-pending.mjs';
import { makeWatermarkStarter } from './pull-watermark.mjs';

export function installPull(ctx) {
  const S = ctx.state;
async function pullInner() {
  const started = performance.now();
  const requestsBefore = ctx.requestSnapshot();
  const timings = { layoutMs: 0, pendingMs: 0, presenceMs: 0, indexMs: 0, fetchMs: 0, watermarkMs: 0 };
  let phase = performance.now();
  await ctx.store.ensureLayout();
  timings.layoutMs = Math.round(performance.now() - phase);

  const pending = await retryPendingOps(ctx, S);
  let pendingWarning = pending.warning;
  timings.pendingMs = pending.ms;

  const watermark = makeWatermarkStarter(ctx, S);
  let result;
  try {
    result = await ctx.engine.pull({
      onOperationSignal: watermark.start,
      // A pre-existing deferred debt must not tax an ordinary fetched Pull:
      // only a no-fetch Pull starts the debt check inline, a fetched page
      // leaves it for the background ack after sync returns.
      onNoFetch: () => {
        if (ctx.acknowledgementDebt() && !ctx.dirtyPageIds().length && !S.ackPromise) {
          watermark.start();
        }
      },
    });
  } catch (error) {
    // Sibling pages may already have applied a lifecycle transition before the
    // failure; owe a watermark check so acknowledgement cannot strand at the
    // old appliedOp.
    S.deferredWatermarkCheck = true;
    S.sequenceRefreshNeeded = true;
    S.pullIndexComplete = false;
    throw error;
  }
  timings.indexMs = result.timings?.indexMs ?? 0;
  timings.fetchMs = result.timings?.fetchMs ?? 0;

  const lifecycleNeeded = result.operationReview?.needed === true;
  const requestedName = ctx.deviceName();
  const nameChanged = S.presenceKnown && requestedName
    && requestedName !== 'Unnamed device' && S.ownName && requestedName !== S.ownName;
  const clean = ctx.cleanForAcknowledgement(result.held);
  const deferredBefore = ctx.acknowledgementDebt();
  const ack = await settleAcknowledgement(ctx, S, {
    clean,
    lifecycleNeeded,
    deferredBefore,
    pulled: result.pulled ?? [],
    watermarkPromise: watermark.settled(),
    nameChanged,
  });
  let watermarkCheck = ack.watermarkCheck;
  pendingWarning = [pendingWarning, ack.pendingWarning].filter(Boolean).join(' ');
  timings.watermarkMs = ack.watermarkMs;
  timings.presenceMs = ack.presenceMs;

  // A background ack proved a watermark read before this Pull, so a page
  // fetched here can still hide a newer net-zero pair and owes a fresh
  // deferred check.
  if ((!watermarkCheck.checked || watermarkCheck.background)
      && clean && result.pulled?.length && S.appliedOp > 0) {
    S.deferredWatermarkCheck = true;
    S.sequenceRefreshNeeded = true;
    watermarkCheck = { ...watermarkCheck, deferred: true };
  }

  S.heldIds = new Set(result.held);
  S.pullIndexComplete = true;
  S.pullIndex = new Map((result.index ?? []).map((entry) => [entry.id, entry.rev]));
  S.pullItemIds = new Map((result.index ?? []).map((entry) => [entry.id, entry.itemId ?? null]));
  S.pullHeldEntries = new Map(Object.entries(result.heldEntries ?? {}));
  return {
    ...result,
    appended: pending.appended,
    pendingOps: S.pendingOps.map((op) => ({ ...op })),
    warning: pendingWarning,
    durationMs: Math.round(performance.now() - started),
    timings,
    requests: ctx.requestDelta(requestsBefore),
    appliedOp: S.appliedOp,
    ownActive: S.ownActive,
    ownName: S.ownName,
    tagHeld: ctx.tagSession.heldIssues(),
    tagUnknownIds: ctx.tagSession.unknownIds(),
    watermarkCheck,
    deferredWatermarkCheck: ctx.acknowledgementDebt(),
  };
}

  Object.assign(ctx, { pullInner });
}
