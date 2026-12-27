// PIXIE ui/app/settings-actions: shared Settings action runner: device rendering, queued explicit operations, guarded lifecycle actions.
// Installed by ui/app.mjs with the shared ctx and S. UI imports
// Features and ui components only.
import { failureSummary, summarizeLedger } from '../../features/pages/sync-history.mjs';
import { normalizeSettings } from '../../features/settings/settings-model.mjs';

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
    if (settled) ctx.drainQueuedOperation();
  }
}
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
    S.queuedExplicitOperations.push(() => ctx.lifecycleAction(label, operation, action, describeResult, counts, options));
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

  Object.assign(ctx, { lifecycleAction, refreshDevices, renderDevices, settingsAction });
}
