// PIXIE ui/app/sync/push-selected: pushing one page the user chose, as one explicit sync attempt with its own history entry.
// Extracted from run.mjs. ctx and S are passed in, so both read the live
// state instead of capturing the installing closure.
import { failureSummary, summarizeLedger } from '../../../features/pages/sync-history.mjs';
import { normalizeSettings } from '../../../features/settings/settings-model.mjs';

export function createPushSelected(ctx, S) {
  const { session } = ctx;
const pushSelected = async (pageOverride = null) => {
  const page = pageOverride ?? ctx.currentEditedPage();
  if (!page) return;
  session.setLocal(page);
  ctx.persist();
  if (S.syncing || S.quarantineResolving) {
    S.queuedSyncTrigger = 'manual';
    ctx.render();
    return;
  }
  ctx.clearRetryTimers();
  clearTimeout(S.syncTimer);
  const generation = ctx.beginSyncAttempt();
  const started = performance.now();
  try {
    const result = (await ctx.guardedOperationRun(() => session.pushPage(page))).value;
    const pt = result.timings ?? {};
    ctx.setDiagnostics(
      `Last page Push: ${result.durationMs} ms (layout ${pt.layoutMs ?? 0}, active ${pt.activeMs ?? 0} ∥ review ${pt.reviewMs ?? 0} (${result.reviewReason ?? 'fresh-review-read'}), write ${pt.writeMs ?? 0}, finish ${pt.finishMs ?? 0}); status ${result.status}; ` +
      `Graph requests ${result.requests?.graphRequests ?? 'n/a'}; ` +
      `Ledger: ${ctx.formatLedger(result.requests?.ledger ?? [])}. ` +
      `applied operation ${result.appliedOp}.${result.warning ? `\n${result.warning}` : ''}`,
    );
    // Explicit Push/Delete/Restore is a sync attempt too: it
    // belongs in Recent syncs with its ledger, not only in the
    // latest Diagnostics text the next sync overwrites.
    ctx.recordSyncHistory({
      trigger: 'manual',
      outcome: ['pending-operation', 'held'].includes(result.status) ? 'held'
        : result.status === 'conflict' ? 'held' : 'synced',
      totalMs: result.durationMs,
      pushed: (['conflict', 'pending-operation', 'held'].includes(result.status) ? 0 : 1)
        + (result.reparented ?? 0), fetched: 0,
      held: session.reviewState().held.length,
      conflicts: result.status === 'conflict' ? 1 : 0,
      ledger: summarizeLedger(result.requests?.ledger ?? []),
    });
    if (!S.settings.deviceName && result.ownName) {
      S.settings = normalizeSettings({ ...S.settings, deviceName: result.ownName });
    }
    S.retryAttempt = 0;
    S.syncActivity = null;
    void ctx.mirrorInBackground();
  } catch (error) {
    ctx.setDiagnostics(ctx.failureDiagnostics('Last page Push', error, started));
    ctx.recordSyncHistory({
      trigger: 'manual', outcome: 'failed',
      totalMs: error?.syncDiagnostics?.durationMs ?? Math.round(performance.now() - started),
      pushed: 0, fetched: 0,
      held: error?.syncDiagnostics?.held?.length ?? 0,
      conflicts: error?.syncDiagnostics?.conflicts?.length ?? 0,
      ledger: summarizeLedger(error?.syncDiagnostics?.requests?.ledger ?? []),
      failure: failureSummary(error),
    });
    ctx.scheduleRetry(error);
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

  return { pushSelected };
}
