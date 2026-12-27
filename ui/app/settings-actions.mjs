// PIXIE ui/app/settings-actions: Devices, lifecycle snapshot/cleanup, deleted pages, automation controller, deactivate/reactivate.
// Installed by ui/app.mjs with the shared ctx (elements, session,
// injected deps) and S (the one mutable UI state object). UI imports
// Features and ui components only.
import { pageTitle } from '../../features/pages/page-library.mjs';

import { describeFinalDelete } from '../../features/pages/deleted-pages-model.mjs';

import { failureSummary, summarizeLedger } from '../../features/pages/sync-history.mjs';
import { normalizeSettings } from '../../features/settings/settings-model.mjs';
import { createAutomationController } from '../../features/settings/automation-controller.mjs';
import { ACCOUNT_BINDING_KEY } from '../../features/account/account-binding.mjs';


export function installSettingsActions(ctx) {
  const { el, session, deviceId, isSignedIn, describe } = ctx;
  const S = ctx.state;
function renderDevices(result) {
  S.lastDevices = result;
  S.cards = result.cards;
  const previous = el['device-list'].value;
  el['device-list'].replaceChildren(...S.cards.map((card) => {
    const option = document.createElement('option');
    option.value = card.deviceId;
    option.textContent = `${card.name}${card.deviceId === deviceId ? ' (this device)' : ''} — ${card.active ? 'active' : 'deactivated'} — applied op ${card.appliedOp}`;
    return option;
  }));
  el['device-list'].value = S.cards.some((card) => card.deviceId === previous) ? previous : deviceId;
  el['devices-status'].textContent = [
    ...S.cards.map((card) => `${card.name}${card.deviceId === deviceId ? ' (this device)' : ''}: ${card.active ? 'active' : 'deactivated'}, applied op ${card.appliedOp}, last sync ${card.lastSyncAt ?? 'not recorded'}`),
    `Delete/restore log: ${result.operations.length ? result.operations.map((op) => `#${op.seq}${op.type ? ` ${op.type}` : ''}`).join(', ') : 'empty'}`,
    `Latest snapshot: ${result.snapshots.length ? `through operation ${result.snapshots.at(-1).snapshot.throughSeq}` : 'none'}`,
  ].join('\n');
  if (!S.settings.deviceName && result.ownName) {
    S.settings = normalizeSettings({ ...S.settings, deviceName: result.ownName });
    ctx.persist();
  }
  ctx.render();
  return result;
}
async function refreshDevices() {
  return renderDevices(await session.refreshDevices());
}
async function settingsAction(label, action) {
  if (S.syncing || S.quarantineResolving) {
    el['devices-status'].textContent = `${label} queued: it will run when the current sync finishes.`;
    S.queuedExplicitOperations.push(() => settingsAction(label, action));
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
    if (settled) ctx.drainQueuedOperation();
  }
}
el['refresh-devices'].addEventListener('click', () => {
  void settingsAction('Refresh devices', refreshDevices);
});
// Snapshot/cleanup buttons live in the OneDrive panel, so
// their running/success/failure status is written to that
// panel's own status line (never only to the hidden Device
// panel), with the actual ledger in Diagnostics and an entry
// in Recent syncs. A press while S.syncing or signed out says
// so visibly instead of silently doing nothing.
async function lifecycleAction(label, operation, action, describeResult, counts, options = {}) {
  const { statusId = 'snapshot-status', trigger = 'manual', onSettled = null } = options;
  const setStatus = (text) => {
    if (statusId === 'automation-status') S.automationLiveStatus = text;
    el[statusId].textContent = text;
  };
  if (S.syncing || S.quarantineResolving) {
    setStatus( `${label} queued: it will run when the current sync finishes.`);
    S.queuedExplicitOperations.push(() => lifecycleAction(label, operation, action, describeResult, counts, options));
    return null;
  }
  if (!isSignedIn()) {
    setStatus(`${label} not started: sign in with Microsoft first.`);
    // onSettled fires exactly once at actual completion,
    // including not-started, so a queued automation run still
    // records its marker/retry instead of vanishing.
    onSettled?.(null, Object.assign(
      new Error('not signed in'), { code: 'not-signed-in' },
    ));
    return null;
  }
  clearTimeout(S.syncTimer);
  const generation = ctx.beginSyncAttempt({ background: true });
  const started = performance.now();
  setStatus(`${label} running…`);
  ctx.render();
  try {
    const result = (await ctx.guardedOperationRun(action)).value;
    const held = ['blocked', 'partial'].includes(result.status);
    const outcomeText = describeResult(result);
    setStatus(outcomeText);
    ctx.setDiagnostics(
      `${label}: ${outcomeText.split('\n')[0]} ${result.durationMs} ms; ` +
      `Graph requests ${result.requests?.graphRequests ?? 'n/a'}; ` +
      `Ledger: ${ctx.formatLedger(result.requests?.ledger ?? [])}.`,
    );
    const { writes, reads } = counts(result);
    ctx.recordSyncHistory({
      operation, writes, reads,
      trigger, outcome: held ? 'held' : 'synced',
      totalMs: result.durationMs,
      pushed: 0, fetched: 0,
      held: session.heldCount?.() ?? 0,
      conflicts: session.reviewState().conflicts.length,
      ledger: summarizeLedger(result.requests?.ledger ?? []),
    });
    onSettled?.(result, null);
    return result;
  } catch (error) {
    setStatus(
      `${label} failed; nothing was silently changed.\n${describe(error)}`);
    ctx.setDiagnostics(ctx.failureDiagnostics(label, error, started));
    ctx.recordSyncHistory({
      operation, writes: 0, reads: 0,
      trigger, outcome: 'failed',
      totalMs: error?.syncDiagnostics?.durationMs ?? Math.round(performance.now() - started),
      pushed: 0, fetched: 0,
      held: session.heldCount?.() ?? 0,
      conflicts: session.reviewState().conflicts.length,
      ledger: summarizeLedger(error?.syncDiagnostics?.requests?.ledger ?? []),
      failure: failureSummary(error),
    });
    ctx.scheduleRetry(error, null, { allowRetry: false });
    onSettled?.(null, error);
    return null;
  } finally {
    const settled = ctx.finishSyncAttempt(generation);
    ctx.persist();
    ctx.render();
    if (settled) ctx.drainQueuedOperation();
  }
}

function restoreDeletedPage(pageId) {
  const page = session.getLocal(pageId);
  if (!page || !page.deleted) return;
  const restored = { ...page, deleted: false };
  session.setLocal(restored);
  S.selectedId = pageId;
  ctx.persist();
  el['deleted-status'].textContent = isSignedIn()
    ? `Restoring "${pageTitle(page)}" and syncing the restore operation...`
    : `"${pageTitle(page)}" restored on this device. Sign in and sync to record the restore operation.`;
  ctx.render();
  if (isSignedIn()) void ctx.pushSelected(session.getLocal(pageId));
  else ctx.scheduleAutoSync();
}
function finalDeletePage(pageId) {
  const page = session.getLocal(pageId);
  if (!page || !page.deleted) return;
  void lifecycleAction('Final delete', 'cleanup',
    async () => {
      if (!globalThis.confirm(
        `Delete "${pageTitle(page)}" permanently? This runs the guarded cleanup: it removes only deletions every active device applied, with a snapshot covering them. Other eligible deleted pages may be finalized too.`)) {
        return { status: 'cancelled', cleanedSeqs: [], remainingSeqs: [], removedPageIds: [], durationMs: 0, requests: { graphRequests: 0, ledger: [] } };
      }
      const result = await session.cleanup();
      for (const id of result.removedPageIds) {
        const removed = session.getLocal(id);
        if (removed && !session.isDirty(removed)) session.markAbsent(removed);
      }
      return result;
    },
    (result) => describeFinalDelete(result, { id: pageId, title: pageTitle(page) }),
    (result) => ({
      writes: (result.cleanedSeqs?.length ?? 0) + (result.removedPageIds?.length ?? 0),
      reads: result.remainingSeqs?.length ?? 0,
    }),
    { statusId: 'deleted-status' });
}
el.snapshot.addEventListener('click', () => {
  void lifecycleAction('Snapshot', 'snapshot',
    () => session.createSnapshot(),
    (result) => {
      renderDevices({
        ...result.devices,
        snapshots: [...(result.devices.snapshots ?? []), result],
      });
      return `Snapshot created and read back from OneDrive: ${result.path}\n` +
        `Latest snapshot covers operations through #${result.snapshot.throughSeq}. ` +
        'Weekly automation is in Settings > Automation.';
    },
    () => ({ writes: 1, reads: 1 }));
});
el.cleanup.addEventListener('click', () => {
  void lifecycleAction('Cleanup', 'cleanup',
    async () => {
      if (!globalThis.confirm('Clean up only operations every active device applied, with a snapshot covering them?')) {
        return { status: 'cancelled', cleanedSeqs: [], remainingSeqs: [], removedPageIds: [], durationMs: 0, requests: { graphRequests: 0, ledger: [] } };
      }
      const result = await session.cleanup();
      for (const id of result.removedPageIds) {
        const page = session.getLocal(id);
        if (page && !session.isDirty(page)) session.markAbsent(page);
      }
      if (S.lastDevices) {
        renderDevices({
          ...S.lastDevices,
          operations: S.lastDevices.operations.filter((op) => result.remainingSeqs.includes(op.seq)),
        });
      }
      return result;
    },
    (result) => result.status === 'cancelled'
      ? 'Cleanup cancelled. Nothing was removed.'
      : result.status === 'nothing'
        ? 'Cleanup: deletion log is already empty. Nothing was removed.'
        : result.status === 'blocked'
          ? `Cleanup blocked safely: snapshot covers through #${result.blockers.snapshotSeq}, ` +
            `latest operation #${result.blockers.latestSeq}` +
            (result.blockers.lagging.length
              ? `; lagging active device(s): ${result.blockers.lagging.map((d) => `${d.name} applied op ${d.appliedOp}`).join(', ')}`
              : '') +
            '. Nothing was removed.'
          : `Cleanup ${result.status}: removed operation(s) ${result.cleanedSeqs.map((seq) => `#${seq}`).join(', ')}` +
            (result.remainingSeqs.length ? `; remaining ${result.remainingSeqs.map((seq) => `#${seq}`).join(', ')}` : '') + '.',
    (result) => ({
      writes: result.cleanedSeqs.length + result.removedPageIds.length,
      reads: result.remainingSeqs.length,
    }));
});
function describeAutomation(result) {
  const snapshotText = result.snapshot
    ? `Snapshot created and read back through operation #${result.snapshot.snapshot.throughSeq}.`
    : result.snapshotSkipped
      ? 'Snapshot already landed for this week; no duplicate created.'
      : 'Weekly snapshot off.';
  const cleanupText = !result.cleanup
    ? 'Cleanup off.'
    : result.cleanup.status === 'blocked'
      ? `Cleanup blocked safely: snapshot covers through #${result.cleanup.blockers.snapshotSeq}, latest operation #${result.cleanup.blockers.latestSeq}` +
        (result.cleanup.blockers.lagging.length
          ? `; lagging active device(s): ${result.cleanup.blockers.lagging.map((d) => `${d.name} applied op ${d.appliedOp}`).join(', ')}`
          : '') + '. It retries on next open/online.'
      : result.cleanup.status === 'nothing'
        ? 'Cleanup: deletion log already empty.'
        : `Cleanup ${result.cleanup.status}: removed operation(s) ${result.cleanup.cleanedSeqs.map((seq) => `#${seq}`).join(', ') || 'none'}` +
          (result.cleanup.remainingSeqs.length
            ? `; remaining ${result.cleanup.remainingSeqs.map((seq) => `#${seq}`).join(', ')}` : '') + '.';
  const retentionText = !result.retention
    ? 'Retention off.'
    : `Retention ${result.retention.status}: removed ${result.retention.removed.length} old snapshot(s), kept ${result.retention.keep.length}` +
      (result.retention.protectedThroughSeq
        ? `; snapshot covering incomplete deletion through #${result.retention.protectedThroughSeq} kept` : '') + '.';
  return `${snapshotText} ${cleanupText} ${retentionText}`;
}

// Automation controller: handled marker is recorded when the
// run actually settles, including queued-behind-sync runs;
// blocked/failed runs stay due and the idle timer wakes this
// tab when the retry throttle expires.
const automation = createAutomationController({
  isEnabled: () => S.settings.weeklySnapshot,
  isSignedIn,
  isOnline: () => navigator.onLine,
  getState: () => S.automationState,
  setState: (state) => { S.automationState = state; },
  describeResult: describeAutomation,
  execute: async ({ dueAt, force }) => {
    const outcome = await session.runAutomation({
      dueAt,
      forceSnapshot: force,
      weeklySnapshot: S.settings.weeklySnapshot,
      cleanupAfterSnapshot: S.settings.cleanupAfterSnapshot,
      snapshotRetention: S.settings.snapshotRetention,
    });
    for (const id of outcome.cleanup?.removedPageIds ?? []) {
      const page = session.getLocal(id);
      if (page && !session.isDirty(page)) session.markAbsent(page);
    }
    return outcome;
  },
  runLifecycle: (action, { trigger, onSettled }) => lifecycleAction(
    'Automation', 'automation', action, describeAutomation,
    (outcome) => ({
      writes: (outcome.snapshot ? 1 : 0)
        + (outcome.cleanup?.cleanedSeqs.length ?? 0)
        + (outcome.cleanup?.removedPageIds.length ?? 0)
        + (outcome.retention?.removed.length ?? 0),
      reads: outcome.retention?.keep.length ?? 0,
    }),
    { statusId: 'automation-status', trigger, onSettled },
  ),
  onSettled: () => {
    S.automationLiveStatus = '';
    ctx.persist();
    ctx.render();
  },
});
const runAutomation = (options) => automation.run(options);
const scheduleAutomationTimer = () => automation.schedule();

async function setSelectedActive(active) {
  const card = S.cards.find((item) => item.deviceId === el['device-list'].value);
  if (!card) throw new Error('Refresh devices and select one first.');
  const verb = active ? 'Reactivate' : 'Deactivate';
  if (!globalThis.confirm(`${verb} ${card.name}?`)) return;
  const updated = await session.setDeviceActive(card.deviceId, active);
  await refreshDevices();
  el['devices-status'].textContent = `${updated.name} is now ${updated.active ? 'active' : 'deactivated'}.`;
}
el.deactivate.addEventListener('click', () => { void settingsAction('Deactivate', () => setSelectedActive(false)); });
el.reactivate.addEventListener('click', () => { void settingsAction('Reactivate', () => setSelectedActive(true)); });
el['device-list'].addEventListener('change', ctx.render);
  Object.assign(ctx, { describeAutomation, finalDeletePage, lifecycleAction, refreshDevices, renderDevices, restoreDeletedPage, runAutomation, scheduleAutomationTimer, setSelectedActive, settingsAction });
  ctx.automation = automation;
}
