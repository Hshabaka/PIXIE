// PIXIE ui/app/sync/resolve: resolving a held page as one explicit sync attempt, queued behind whatever is running rather than overlapping it.
// Extracted from run.mjs. ctx and S are passed in.
import { failureSummary, summarizeLedger } from '../../../features/pages/sync-history.mjs';

export function createResolve(ctx, S) {
  const { session } = ctx;
const resolve = async (page) => {
  if (!page) return;
  if (S.syncing || S.quarantineResolving) {
    // Preserve the explicit final choice and run it as the
    // next single-flight operation. Live overlap let an auto
    // sync fail after resolution succeeded and overwrite the
    // terminal status with Syncing/retrying.
    S.queuedResolvePage = page;
    ctx.render();
    return;
  }
  ctx.clearRetryTimers();
  clearTimeout(S.syncTimer);
  const generation = ctx.beginSyncAttempt();
  const started = performance.now();
  try {
    const result = (await ctx.guardedOperationRun(() => session.resolvePage(page))).value;
    ctx.setDiagnostics(
      `Conflict resolution: ${result.durationMs} ms; status ${result.status}; ` +
      `Graph requests ${result.requests?.graphRequests ?? 'n/a'}; ` +
      `Ledger: ${ctx.formatLedger(result.requests?.ledger ?? [])}.`,
    );
    ctx.recordSyncHistory({
      trigger: 'manual',
      outcome: ['pending-operation', 'held', 'conflict'].includes(result.status) ? 'held' : 'synced',
      totalMs: result.durationMs,
      pushed: (['conflict', 'pending-operation', 'held'].includes(result.status) ? 0 : 1)
        + (result.reparented ?? 0), fetched: 0,
      held: session.reviewState().held.length,
      conflicts: result.status === 'conflict' ? 1 : 0,
      ledger: summarizeLedger(result.requests?.ledger ?? []),
    });
    S.retryAttempt = 0;
    S.syncActivity = null;
    void ctx.mirrorInBackground();
  } catch (error) {
    ctx.setDiagnostics(ctx.failureDiagnostics('Conflict resolution', error, started));
    ctx.recordSyncHistory({
      trigger: 'manual', outcome: 'failed',
      totalMs: error?.syncDiagnostics?.durationMs ?? Math.round(performance.now() - started),
      pushed: 0, fetched: 0,
      held: error?.syncDiagnostics?.held?.length ?? 0,
      conflicts: error?.syncDiagnostics?.conflicts?.length ?? 0,
      ledger: summarizeLedger(error?.syncDiagnostics?.requests?.ledger ?? []),
      failure: failureSummary(error),
    });
    // Retry the explicit resolution itself, preserving the
    // chosen final page, instead of a generic sync that would
    // rediscover the same conflict from the stale base.
    ctx.scheduleRetry(error, () => ctx.resolve(page));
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

  return { resolve };
}
