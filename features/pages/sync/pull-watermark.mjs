// PIXIE features/pages/sync/pull-watermark: the sequence-cache refresh a Pull
// starts as soon as it proves a delete, restore or absent signal, overlapped
// with the remaining page fetches instead of paid serially after Pull.
// Read-only accounting: acknowledgement still waits for the clean/held call.
// ctx-contract: requires=cleanForAcknowledgement,lifecycle,startPresenceIdentity,startPresenceRefresh install-requires=- provides=-
export function makeWatermarkStarter(ctx) {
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

// The watermark the acknowledgement resolves against: the overlapped read
// when it landed, otherwise one direct read.
export async function resolveWatermark(ctx, settled) {
  const done = settled ? await settled : null;
  if (done?.error) throw done.error;
  return done?.watermark ?? await ctx.lifecycle.readOperationWatermark();
}
