// PIXIE features/pages/sync/push-result: the one result envelope a page push returns, so every branch reports the same fields.
// Extracted from push-one.mjs. Pure: the clock reading, the timings, the
// request delta and the two state fields are all passed in.
export function resultEnvelope(ctx, S, extra, { started, timings, requestsBefore, reviewReason }) {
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
