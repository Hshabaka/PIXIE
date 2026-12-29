// PIXIE ui/app/settings/action: one plain Settings action, run under the sync guard with its own status line.
// Extracted from actions.mjs. Every value it uses comes off the ctx it is
// given, so nothing is captured from the installing closure.
export async function runSettingsAction(ctx, label, action) {
  const { el } = ctx;
  const S = ctx.state;
  if (S.syncing || S.quarantineResolving) {
    el['devices-status'].textContent = `${label} queued: it will run when the current sync finishes.`;
    S.queuedExplicitOperations.push(() => ctx.settingsAction(label, action));
    return null;
  }
  clearTimeout(S.syncTimer);
  const generation = ctx.beginSyncAttempt({ background: true });
  const started = performance.now();
  try { return (await ctx.guardedOperationRun(action)).value; } catch (error) {
    el['devices-status'].textContent = ctx.failureDiagnostics(label, error, started);
    ctx.setDiagnostics(ctx.failureDiagnostics(label, error, started));
    ctx.scheduleRetry(error, null, { allowRetry: false });
    return null;
  } finally {
    const settled = ctx.finishSyncAttempt(generation);
    ctx.persist();
    ctx.render();
    if (settled) {
      ctx.drainQueuedOperation();
      ctx.settleAutoSync();
    }
  }
}
