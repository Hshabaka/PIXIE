// PIXIE ui/app/tags/tag-action: run one tag definition operation with its
// status line, its Recent-syncs record, and its retry rules. It queues
// behind a running sync instead of racing it, and never silently changes a
// definition.
import { failureSummary, summarizeLedger } from '../../../features/pages/sync-history.mjs';

// ctx-contract: requires=beginSyncAttempt,drainQueuedOperation,failureDiagnostics,finishSyncAttempt,formatLedger,guardedOperationRun,persist,recordSyncHistory,render,scheduleRetry,setDiagnostics,settleAutoSync install-requires=- provides=-
export function createTagAction({
  ctx, el, S, session, isSignedIn, describe,
}) {
  async function tagAction(label, budget, action, describeResult, counts = () => ({ writes: 1, reads: 0 })) {
    if (S.syncing || S.quarantineResolving) {
      el['tags-status'].textContent = `Tag ${label} queued: it will run when the current sync finishes.`;
      S.queuedExplicitOperations.push(() => tagAction(label, budget, action, describeResult, counts));
      return null;
    }
    if (!isSignedIn()) {
      el['tags-status'].textContent = `Tag ${label} not started: sign in with Microsoft first.`;
      return null;
    }
    clearTimeout(S.syncTimer);
    const generation = ctx.beginSyncAttempt({ background: true });
    const started = performance.now();
    try {
      const result = (await ctx.guardedOperationRun(action)).value;
      const held = ['blocked', 'conflict', 'partial'].includes(result.status);
      ctx.setDiagnostics(
        `Tag ${label}: status ${result.status}; ${result.durationMs} ms; ` +
        `Graph requests ${result.requests?.graphRequests ?? 'n/a'}; ` +
        `Ledger: ${ctx.formatLedger(result.requests?.ledger ?? [])}. Budget: ${budget}.`,
      );
      const tagCounts = held ? { writes: 0, reads: result.fetched ?? 0 } : counts(result);
      ctx.recordSyncHistory({
        operation: `tag-${label.replaceAll(' ', '-')}`,
        writes: tagCounts.writes, reads: tagCounts.reads,
        trigger: 'tag', outcome: held ? 'held' : 'synced',
        totalMs: result.durationMs,
        pushed: 0, fetched: 0,
        held: session.tagHeldIssues().length,
        conflicts: session.tags.conflicts().length,
        ledger: summarizeLedger(result.requests?.ledger ?? []),
      });
      el['tags-status'].textContent = describeResult(result);
      return result;
    } catch (error) {
      ctx.setDiagnostics(ctx.failureDiagnostics(`Tag ${label}`, error, started));
      ctx.recordSyncHistory({
        operation: `tag-${label.replaceAll(' ', '-')}`, writes: 0, reads: 0,
        trigger: 'tag', outcome: 'failed',
        totalMs: error?.syncDiagnostics?.durationMs ?? Math.round(performance.now() - started),
        pushed: 0, fetched: 0,
        held: session.tagHeldIssues().length,
        conflicts: session.tags.conflicts().length,
        ledger: summarizeLedger(error?.syncDiagnostics?.requests?.ledger ?? []),
        failure: failureSummary(error),
      });
      el['tags-status'].textContent =
        `Tag ${label} failed; nothing was silently changed.\n${describe(error)}`;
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

  return tagAction;
}
