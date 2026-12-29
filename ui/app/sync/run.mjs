// PIXIE ui/app/sync/run: sync-all, page Push, conflict resolution.
// Single-flight attempts with diagnostics and Recent-syncs history;
// explicit resolution retries itself, never a generic sync.
// Installed on shared ctx/S.
import { shouldScheduleAutoSync } from '../../../features/pages/sync-status.mjs';
import { failureSummary, summarizeLedger } from '../../../features/pages/sync-history.mjs';
import { normalizeSettings } from '../../../features/settings/settings-model.mjs';

export function installSyncRun(ctx) {
  const { session, isSignedIn } = ctx;
  const S = ctx.state;
async function syncNow({ trigger = 'manual' } = {}) {
  if (!isSignedIn()) return;
  if (S.quarantineResolving) {
    S.queuedSyncTrigger = trigger;
    return;
  }
  if (S.syncing) {
    // Coalesce to one follow-up instead of overlapping the
    // active attempt and letting completions race on status,
    // diagnostics, and the shared session.
    S.queuedSyncTrigger = trigger;
    return;
  }
  if (!navigator.onLine) {
    S.syncActivity = { kind: 'offline' };
    ctx.persist();
    ctx.render();
    return;
  }
  ctx.clearRetryTimers();
  clearTimeout(S.syncTimer);
  const generation = ctx.beginSyncAttempt({ background: trigger !== 'manual' });
  const started = performance.now();
  try {
    const locked = await ctx.guardedOperationRun(
      () => session.syncAll(), { coalesce: trigger === 'auto' },
    );
    if (locked.status === 'coalesced') {
      // Another tab owns the sync slot; its result is the
      // coalesced auto sync. Do not overwrite diagnostics or
      // history with a duplicate no-change attempt.
      S.syncActivity = null;
      return;
    }
    const result = locked.value;
    const pull = result.pull;
    const t = pull.timings ?? {};
    const pr = pull.requests ?? {};
    const pushTimings = result.pushes.map((push) => {
      const pt = push.timings ?? {};
      return `active ${pt.activeMs ?? 0} ∥ review ${pt.reviewMs ?? 0} (${push.reviewReason ?? 'fresh-review-read'}), write ${pt.writeMs ?? 0}, finish ${pt.finishMs ?? 0}`;
    }).join('; ') || 'none';
    const ledger = ctx.formatLedger(result.requests.ledger ?? []);
    ctx.setDiagnostics(
      `Last sync: ${result.durationMs} ms total = Pull+guard phase ${result.timings.phase1Ms ?? result.timings.pullMs} ` +
      `(Pull ${result.timings.pullMs}, active guard ${result.timings.activeMs ?? 0} overlapped, guard wait ${result.timings.activeWaitMs ?? 0}) ` +
      `+ Push ${result.timings.pushMs} + other ${result.timings.otherMs}. ` +
      `Pull detail: layout ${t.layoutMs ?? 0}, index ${t.indexMs ?? 0}, fetch ${t.fetchMs ?? 0}, ` +
      `presence ${t.presenceMs ?? 0}, watermark ${t.watermarkMs ?? 0}, pending ${t.pendingMs ?? 0}; ` +
      `Graph requests ${pr.graphRequests ?? 'n/a'} (children ${pr.childrenRequests ?? 'n/a'}, content reads ${pr.contentReads ?? 'n/a'}, writes ${pr.writes ?? 'n/a'}). ` +
      `Push detail: ${pushTimings}; Graph requests total ${result.requests.graphRequests ?? 'n/a'}, auth ${result.requests.authMs ?? 'n/a'} ms, Graph time ${result.requests.graphMs ?? 'n/a'} ms. ` +
      `Ledger: ${ledger}. ` +
      `Scoped pages index listed ${pull.metrics.listed}, fetched ${pull.metrics.fetched}, ` +
      `unchanged ${pull.metrics.unchanged}, held at Pull ${pull.held.length}, held remaining ${result.held.length}. ` +
      `Pushed ${result.pushed}; conflicts ${result.conflicts.length}; pending delete/restore records ${result.pendingOperations?.length ?? 0}. ` +
      (result.tagRefreshScheduled
        ? 'Tag definition refresh continuing in background; assignments are preserved. '
        : '') +
      (result.tagHeld?.length ? `Tag assignments held: ${result.tagHeld.length} (Settings > Tags). ` : '') +
      (result.tagUnknownIds?.length ? `Unknown tag id(s) preserved: ${result.tagUnknownIds.join(', ')}. ` : '') +
      (session.status().tagRefreshWarning ? `${session.status().tagRefreshWarning} ` : '') +
      (pull.watermarkCheck?.checked
        ? `Delete/restore operation check: watermark ${pull.watermarkCheck.watermark}. `
        : result.postPushWatermark?.scheduled
          ? 'Delete/restore acknowledgement continuing in background. '
          : pull.deferredWatermarkCheck
            ? 'Delete/restore operation check deferred to a later clean sync. ' : '') +
      (pull.warning ? `${pull.warning} ` : '') +
      `Applied delete/restore operation ${session.status().appliedOp}.`,
    );
    ctx.recordSyncHistory({
      trigger, outcome: result.pendingOperations?.length || session.status().tagRefreshWarning ? 'held' : 'synced', totalMs: result.durationMs,
      pushed: result.pushed, fetched: pull.metrics.fetched,
      held: result.held.length, conflicts: result.conflicts.length,
      ledger: summarizeLedger(result.requests.ledger ?? []),
    });
    if (!S.settings.deviceName && session.status().ownName) {
      S.settings = normalizeSettings({ ...S.settings, deviceName: session.status().ownName });
    }
    S.retryAttempt = 0;
    S.syncActivity = null; // pill re-derives from current state
    ctx.persist();
    if (session.status().tagRefreshPending) {
      void session.whenTagsRefreshed().then((tagResult) => {
        if (tagResult?.warning) {
          ctx.setDiagnostics(`${S.lastMetrics} ${tagResult.warning} It will retry on the next sync.`);
        }
        ctx.persist(); ctx.render();
      });
    }
    if (session.status().ackPending) {
      // Background acknowledgement landed after this sync
      // reported: persist the cleared debt/appliedOp and show
      // it. If the app closes first, the persisted debt is
      // repaid by a later clean sync.
      void session.whenAcknowledged().then(() => { ctx.persist(); ctx.render(); });
    }
    void ctx.mirrorInBackground();
  } catch (error) {
    ctx.setDiagnostics(ctx.failureDiagnostics('Last sync', error, started));
    ctx.recordSyncHistory({
      trigger, outcome: 'failed',
      totalMs: error?.syncDiagnostics?.durationMs ?? Math.round(performance.now() - started),
      pushed: 0, fetched: 0,
      held: error?.syncDiagnostics?.held?.length ?? 0,
      conflicts: error?.syncDiagnostics?.conflicts?.length ?? 0,
      ledger: summarizeLedger(error?.syncDiagnostics?.requests?.ledger ?? []),
      failure: failureSummary(error),
    });
    ctx.scheduleRetry(error);
    ctx.persist();
  } finally {
    const settled = ctx.finishSyncAttempt(generation);
    if (settled && !S.queuedResolvePage && !S.queuedSyncTrigger
      && !S.syncActivity && S.settings.autoSync && isSignedIn() && navigator.onLine
      && shouldScheduleAutoSync(session.reviewState())) {
      clearTimeout(S.syncTimer);
      S.syncTimer = setTimeout(
        () => { void ctx.syncNow({ trigger: 'auto' }); },
        S.settings.syncDebounceSeconds * 1000,
      );
    }
    ctx.render();
    if (settled) {
      ctx.drainQueuedOperation();
      ctx.settleAutoSync();
    }
  }
}

async function pushSelected(pageOverride = null) {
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

async function resolve(page) {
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

  Object.assign(ctx, { syncNow, pushSelected, resolve });
}
