// PIXIE features/pages/sync/pull-watermark: the sequence-cache refresh a Pull
// starts as soon as it proves a delete/restore/absent signal, overlapped with
// the remaining page fetches instead of paid serially after Pull. Read-only
// accounting: acknowledgement still waits for the clean/held decision.
export function makeWatermarkStarter(ctx, S) {
  let promise = null;
  const start = () => {
    ctx.startPresenceIdentity();
    if (ctx.cleanForAcknowledgement()) ctx.startPresenceRefresh();
    promise ??= ctx.lifecycle.readOperationWatermark().then(
      (watermark) => ({ watermark }),
      (error) => ({ error }),
    );
  };
  return { start, settled: () => promise };
}

// The watermark the ack will acknowledge against: the overlapped read when it
// landed, otherwise one direct read.
export async function resolveWatermark(ctx, watermarkPromise) {
  const settled = watermarkPromise ? await watermarkPromise : null;
  if (settled?.error) throw settled.error;
  return settled?.watermark ?? await ctx.lifecycle.readOperationWatermark();
}
