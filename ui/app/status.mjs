// PIXIE ui/app/status: Derived sync status, diagnostics/history rendering, retry scheduling, view chrome.
// Installed by ui/app.mjs with the shared ctx (elements, session,
// injected deps) and S (the one mutable UI state object). UI imports
// Features and ui components only.
import { pageTitle } from '../../features/pages/page-library.mjs';

import { deriveSyncStatus, settleSyncActivity, shouldScheduleAutoSync } from '../../features/pages/sync-status.mjs';

import { appendSyncHistory, formatSyncHistoryEntry } from '../../features/pages/sync-history.mjs';




export function installStatus(ctx) {
  const { el, session, dropboxAuth, APP_VERSION, RETRY_DELAYS_SECONDS, isSignedIn, describe } = ctx;
  const S = ctx.state;
function selectedPage() { return S.selectedId ? session.getLocal(S.selectedId) : null; }
// Header pill and Home notice derive from the same current
// session + activity state, so they cannot contradict or go stale.
function currentStatus() {
  const review = session.reviewState();
  const item = (id) => ({ id, title: pageTitle(session.getLocal(id) ?? { id, title: id }) });
  const page = selectedPage();
  return deriveSyncStatus({
    conflicts: review.conflicts.map(item),
    held: review.held.map(item),
    dirty: review.dirty.map(item),
    pendingOps: (review.pendingOps ?? []).map((op) => item(op.pageId)),
    selectedId: S.selectedId,
    selectedDeleted: Boolean(page?.deleted),
    persistFailed: S.persistFailed,
    signedIn: isSignedIn(),
    presenceKnown: session.status().presenceKnown,
    activity: S.syncActivity?.kind === 'retrying'
      ? { ...S.syncActivity, retryInSeconds: Math.max(1, (S.retryAt - Date.now()) / 1000) }
      : S.syncActivity,
  });
}
function setText(element, text) {
  // Reassigning identical live-region text can restart mobile
  // layout/announcement work; ctx.render is called after edits and
  // sync transitions, so unchanged text must stay untouched.
  if (element && element.textContent !== text) element.textContent = text;
}
function setValue(element, value) {
  if (element && element.value !== value) element.value = value;
}
function setDiagnostics(text) { S.lastMetrics = text; setText(el.diagnostics, text); }
function beginSyncAttempt({ background = false } = {}) {
  if (S.syncing) return null;
  S.syncing = true;
  S.operationGeneration += 1;
  S.activeOperationGeneration = S.operationGeneration;
  S.syncActivity = { kind: 'syncing', background };
  ctx.render();
  return S.activeOperationGeneration;
}
function finishSyncAttempt(generation) {
  // A stale completion must never clear a newer operation.
  // Single-flight queueing below should prevent overlap, and
  // this generation guard makes the terminal state race-proof
  // even if a future caller starts work from a timer/event.
  if (generation && generation !== S.activeOperationGeneration) return false;
  S.syncing = false;
  S.activeOperationGeneration = 0;
  // Every completed attempt settles. In particular conflict
  // resolution used to leave activity='syncing' after its
  // finally re-enabled Sync now, so the pill said Syncing
  // forever even though no await was still running.
  S.syncActivity = settleSyncActivity(S.syncActivity);
  return true;
}
function drainQueuedOperation() {
  if (S.syncing) return;
  // Quarantine resolution is serialized against sync AND
  // mirror: it runs only when neither is in flight in this
  // tab (the operation lock serializes it against other tabs),
  // so it can never rewrite state an in-flight operation is
  // still about to ctx.persist.
  if (S.queuedQuarantineResolution) {
    if (S.mirrorRunning) return;
    const resolution = S.queuedQuarantineResolution;
    S.queuedQuarantineResolution = null;
    void resolution();
    return;
  }
  if (S.quarantineResolving) return;
  if (S.queuedExplicitOperations.length) {
    void S.queuedExplicitOperations.shift()();
    return;
  }
  if (S.queuedResolvePage) {
    const page = S.queuedResolvePage;
    S.queuedResolvePage = null;
    void ctx.resolve(page);
    return;
  }
  if (S.queuedSyncTrigger) {
    // A scheduled resolution retry owns the next slot; a queued
    // auto/online sync must not cancel it and rediscover the
    // conflict. Manual Sync now may supersede explicitly.
    if (S.syncActivity?.kind === 'retrying' && S.queuedSyncTrigger !== 'manual') return;
    const trigger = S.queuedSyncTrigger;
    S.queuedSyncTrigger = null;
    if (trigger === 'auto' && !shouldScheduleAutoSync(session.reviewState())) {
      ctx.render();
      return;
    }
    void ctx.syncNow({ trigger });
  }
}
function recordSyncHistory(entry) {
  S.syncHistory = appendSyncHistory(S.syncHistory, {
    at: new Date().toISOString(), appVersion: APP_VERSION, ...entry,
  });
}
function renderSyncHistory() {
  const signature = JSON.stringify(S.syncHistory);
  if (signature === S.syncHistorySignature) return;
  S.syncHistorySignature = signature;
  el['sync-history'].replaceChildren(...(S.syncHistory.length
    ? S.syncHistory.map((entry) => {
      const item = document.createElement('li');
      item.textContent = formatSyncHistoryEntry(entry, Date.now());
      return item;
    })
    : [Object.assign(document.createElement('li'), { textContent: 'No sync attempts recorded yet.' })]));
}
function formatLedger(entries = []) {
  return entries.map((entry, index) =>
    `${index + 1} ${entry.reason} ${entry.method} ${entry.durationMs}ms/${entry.status}` +
    `${entry.attempt > 1 ? ` attempt ${entry.attempt}` : ''}` +
    `${entry.outcome && entry.outcome !== 'ok' ? ` ${entry.outcome}` : ''}`,
  ).join('; ') || 'none';
}
function failureDiagnostics(label, error, started) {
  const detail = error?.syncDiagnostics;
  const duration = detail?.durationMs ?? Math.round(performance.now() - started);
  const ledger = formatLedger(detail?.requests?.ledger ?? []);
  const dirty = detail?.dirty?.length
    ? detail.dirty.map((id) => pageTitle(session.getLocal(id) ?? { id, title: id })).join(', ')
    : 'none';
  return `${label} failed after ${duration} ms` +
    `${detail?.failedPhase ? ` in phase ${detail.failedPhase}` : ''}.\n` +
    `${describe(error)}\nLedger: ${ledger}. ` +
    `Graph requests ${detail?.requests?.graphRequests ?? 'n/a'}. ` +
    `Local edits preserved/pending: ${dirty}. ` +
    `Held: ${detail?.held?.length ?? 0}; conflicts: ${detail?.conflicts?.length ?? 0}; ` +
    `pending delete/restore ops: ${detail?.pendingOps?.length ?? 0}.`;
}
function clearRetryTimers() {
  clearTimeout(S.retryTimer);
  clearInterval(S.retryCountdownTimer);
  S.retryTimer = null;
  S.retryCountdownTimer = null;
}
function scheduleRetry(error, retryAction = null, { allowRetry = true } = {}) {
  clearRetryTimers();
  if (!navigator.onLine) {
    S.syncActivity = { kind: 'offline' };
    return;
  }
  const retryable = error?.retryable === true || error?.status === 0
    || [408, 429, 500, 502, 503, 504].includes(error?.status);
  if (!allowRetry || !S.settings.autoSync || !retryable || S.retryAttempt >= RETRY_DELAYS_SECONDS.length) {
    S.syncActivity = { kind: 'failed' };
    return;
  }
  const delaySeconds = RETRY_DELAYS_SECONDS[S.retryAttempt];
  S.retryAttempt += 1;
  S.retryAt = Date.now() + delaySeconds * 1000;
  S.syncActivity = { kind: 'retrying', retryInSeconds: delaySeconds };
  S.retryCountdownTimer = setInterval(() => { renderSyncState(); }, 1000);
  S.retryTimer = setTimeout(() => {
    clearRetryTimers();
    if (retryAction) void retryAction();
    else void ctx.syncNow({ trigger: 'retry' });
  }, delaySeconds * 1000);
}

// Sync state is not drawn anywhere outside Settings; the root element
// carries it as a data attribute so the app and its tests can read it.
function renderSyncState(status = currentStatus()) {
  document.documentElement.dataset.sync = status.kind ?? 'unknown';
  document.documentElement.dataset.syncText = status.pill ?? '';
}

// Navigation chrome is independent of sync state. Opening the
// user menu or Settings/Diagnostics must never wait for, or be
// rebuilt by, a sync ctx.render; otherwise a stuck/repeated sync can
// swallow the click that would let the user inspect it.
function renderViewChrome(status = session.status()) {
  const settingsView = S.activeView === 'settings';
  document.querySelectorAll('.settings-tab').forEach((tab) => {
    const selected = tab.id === `settings-tab-${S.activeSection}`;
    tab.setAttribute('aria-selected', String(selected));
    tab.tabIndex = selected ? 0 : -1;
    tab.disabled = false;
  });
  document.querySelectorAll('[data-settings-panel]').forEach((panel) => {
    panel.id = `settings-panel-${panel.dataset.settingsPanel}`;
    panel.setAttribute('aria-labelledby', `settings-tab-${panel.dataset.settingsPanel}`);
    panel.hidden = panel.dataset.settingsPanel !== S.activeSection;
  });
  el['home-view'].hidden = settingsView;
  el['settings-view'].hidden = !settingsView;
  // One top bar for both views: the title names the view, the divider
  // under it belongs to Home only, and the way back sits in a small
  // bottom bar that Settings alone shows.
  document.querySelector('main').dataset.view = S.activeView;
  ctx.setText(el['app-title'], settingsView ? 'Settings' : 'PIXIE');
  el['app-bar'].hidden = !settingsView;
  el['open-settings'].disabled = false;
  el['close-settings'].disabled = false;
  S.userDots.microsoft.dataset.on = String(isSignedIn());
  S.userDots.dropbox.dataset.on = String(Boolean(dropboxAuth?.isSignedIn()));
  el['advanced-update'].disabled = false;
  setText(el['settings-app-version'], `Version ${APP_VERSION}.`);
  renderSyncState();
}

  Object.assign(ctx, { beginSyncAttempt, renderSyncState, clearRetryTimers, currentStatus, drainQueuedOperation, failureDiagnostics, finishSyncAttempt, formatLedger, recordSyncHistory, renderSyncHistory, renderViewChrome, scheduleRetry, selectedPage, setDiagnostics, setText, setValue });
}
