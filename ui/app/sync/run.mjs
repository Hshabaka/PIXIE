// PIXIE ui/app/sync/run: sync-all, page Push, conflict resolution.
// Single-flight attempts with diagnostics and Recent-syncs history;
// explicit resolution retries itself, never a generic sync.
// Installed on shared ctx/S.
import { failureSummary, summarizeLedger } from '../../../features/pages/sync-history.mjs';
import { syncReportText } from './report-text.mjs';
import { createPushSelected } from './push-selected.mjs';
import { createResolve } from './resolve.mjs';
import { syncEntryDecision } from './entry.mjs';
import { afterSuccessfulSync, scheduleNextAutoSync } from './after-sync.mjs';

export function installSyncRun(ctx) {
  const { session, isSignedIn } = ctx;
  const S = ctx.state;
async function syncNow({ trigger = 'manual' } = {}) {
  const decision = syncEntryDecision({
    S, signedIn: isSignedIn(), online: navigator.onLine, trigger,
  });
  if (decision === 'skip') return;
  if (decision === 'queued') {
    // Coalesce to one follow-up instead of overlapping the active
    // attempt and letting completions race on status, diagnostics
    // and the shared session.
    S.queuedSyncTrigger = trigger;
    return;
  }
  if (decision === 'offline') {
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
    ctx.setDiagnostics(syncReportText({
      result, pull, pushTimings, ledger,
      tagRefreshWarning: session.status().tagRefreshWarning,
      appliedOp: session.status().appliedOp,
    }));
    ctx.recordSyncHistory({
      trigger, outcome: result.pendingOperations?.length || session.status().tagRefreshWarning ? 'held' : 'synced', totalMs: result.durationMs,
      pushed: result.pushed, fetched: pull.metrics.fetched,
      held: result.held.length, conflicts: result.conflicts.length,
      ledger: summarizeLedger(result.requests.ledger ?? []),
    });
    afterSuccessfulSync({ ctx, S, session });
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
    scheduleNextAutoSync({ ctx, S, session, isSignedIn, settled });
    ctx.render();
    if (settled) {
      ctx.drainQueuedOperation();
      ctx.settleAutoSync();
    }
  }
}

const { pushSelected } = createPushSelected(ctx, S);
const { resolve } = createResolve(ctx, S);

  Object.assign(ctx, { syncNow, pushSelected, resolve });
}
