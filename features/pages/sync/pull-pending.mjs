// PIXIE features/pages/sync/pull-pending: the pending delete/restore record a
// Pull owes before it reads. Appending is a write, so it takes a fresh active
// guard first and a deactivated device writes nothing; a failure becomes a
// named warning on the Pull result instead of failing the whole Pull.
// ctx-contract: requires=appendPending,requireActive install-requires=- provides=-
export async function retryPendingOps(ctx, S) {
  if (!S.pendingOps.length) return { appended: [], warning: '', ms: 0 };
  const started = performance.now();
  try {
    await ctx.requireActive('delete/restore log append', { force: true });
    const appended = await ctx.appendPending();
    return { appended, warning: '', ms: Math.round(performance.now() - started) };
  } catch (error) {
    return {
      appended: [],
      warning: `Delete/restore operation record is still pending and will retry: ${error.message}`,
      ms: Math.round(performance.now() - started),
    };
  }
}
