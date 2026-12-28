// PIXIE ui/app/settings-actions: shared Settings action runner: device rendering, queued explicit operations, guarded lifecycle actions.
// Installed by ui/app.mjs with the shared ctx and S. UI imports
// Features and ui components only.
import { failureSummary, summarizeLedger } from '../../features/pages/sync-history.mjs';
import { normalizeSettings } from '../../features/settings/settings-model.mjs';

export function installSettingsActions(ctx) {
  const { el, session, deviceId, isSignedIn, describe } = ctx;
  const S = ctx.state;
// One compact line per device in the Advanced block: name, this-device
// mark, and how long ago it synced, with the single action that flips
// that device beside it.
function renderDeviceRows() {
  el['device-rows'].replaceChildren(...S.cards.map((card) => {
    const row = document.createElement('div');
    row.className = 'settings-device-row';
    row.dataset.deviceId = card.deviceId;
    const text = document.createElement('div');
    text.className = 'settings-row-text';
    const name = document.createElement('p');
    name.className = 'settings-device-name';
    const strong = document.createElement('strong');
    const shownName = card.name && card.name !== card.deviceId ? card.name : 'Unnamed device';
    strong.textContent = shownName;
    name.append(strong);
    if (card.deviceId === deviceId) {
      const mark = document.createElement('span');
      mark.className = 'settings-this-device';
      mark.textContent = 'This device';
      name.append(mark);
    }
    const meta = document.createElement('p');
    meta.className = 'settings-device-meta';
    meta.textContent = `${card.active ? 'Active' : 'Deactivated'}`
      + ` · synced ${syncedLabel(card.lastSyncAt)}`;
    text.append(name, meta);
    const action = document.createElement('button');
    action.type = 'button';
    action.className = 'settings-device-action';
    action.dataset.deviceAction = card.active ? 'disconnect' : 'connect';
    action.dataset.deviceId = card.deviceId;
    action.textContent = card.active ? 'Disconnect' : 'Connect';
    action.setAttribute('aria-label',
      `${card.active ? 'Disconnect' : 'Connect'} ${shownName}`);
    const actions = document.createElement('div');
    actions.className = 'settings-device-actions';
    actions.append(action);
    // Delete hides on this device: removing the card of the device you are
    // holding would just re-register it on the next sync.
    if (!card.active && card.deviceId !== deviceId) {
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'settings-device-action delete';
      remove.dataset.deviceAction = 'delete';
      remove.dataset.deviceId = card.deviceId;
      remove.textContent = 'Delete';
      remove.setAttribute('aria-label', `Delete ${shownName} from the account`);
      actions.append(remove);
    }
    row.append(text, actions);
    return row;
  }));
}
// A device line reads like a person would say it, never an ISO stamp.
function syncedLabel(iso) {
  const ms = Date.parse(iso ?? '');
  if (!Number.isFinite(ms)) return 'not yet';
  const minutes = Math.round((Date.now() - ms) / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? '' : 's'} ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? '' : 's'} ago`;
  const days = Math.round(hours / 24);
  return `${days} day${days === 1 ? '' : 's'} ago`;
}
function renderDevices(result) {
  S.lastDevices = result;
  S.cards = result.cards;
  renderDeviceRows();
  // The rows are the whole picture; this live line only speaks when an
  // action has something to report, so a refresh leaves it quiet.
  el['devices-status'].textContent = '';
  if (!S.settings.deviceName && result.ownName && result.ownName !== deviceId) {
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
    if (settled) {
      ctx.drainQueuedOperation();
      ctx.settleAutoSync();
    }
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
    if (settled) {
      ctx.drainQueuedOperation();
      ctx.settleAutoSync();
    }
  }
}

  Object.assign(ctx, {
    lifecycleAction, refreshDevices, renderDeviceRows, renderDevices, settingsAction, syncedLabel,
  });
}
