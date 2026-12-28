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
function pageState(page, localPages = session.listLocal(), status = currentStatus()) {
  if (!page && !S.syncActivity) return 'Create a test page or Sync now to pull existing pages.';
  const issue = page && session.relationIssues().find((item) =>
    item.pageId === page.id || item.pageIds?.includes(page.id));
  if (issue?.type === 'parent-cycle') {
    return 'Parent cycle detected. Stored links are preserved; move one page to Root or another parent.';
  }
  if (issue?.type === 'missing-parent' || issue?.type === 'deleted-parent') {
    return 'Parent is missing or deleted. This page is preserved at effective Root; choose Root, another parent, or restore the parent.';
  }
  const children = page && localPages
    .filter((candidate) => !candidate.deleted && candidate.parentId === page.id);
  if (page?.deleted && children?.length) {
    return `Deleted parent: ${children.length} child page(s) will move to the nearest live ancestor or Root when the delete syncs; not cascade-deleted.`;
  }
  const tagHeld = page && session.tagHeldIssues()
    .filter((issue) => issue.pageIds.includes(page.id));
  if (tagHeld?.length) {
    return 'A tag assigned to this page was deleted on another device. The assignment is preserved and held: restore the tag or unassign it in Settings > Tags.';
  }
  const unknownTags = page?.tags.filter((id) => !session.tags.get(id));
  if (unknownTags?.length) {
    return 'This page references a tag definition not loaded yet. Sync now refreshes tags once for the unknown id, or refresh in Settings > Tags.';
  }
  return S.mergeConflictNote + status.notice;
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
  S.retryCountdownTimer = setInterval(() => { setText(el['sync-pill'], currentStatus().pill); }, 1000);
  S.retryTimer = setTimeout(() => {
    clearRetryTimers();
    if (retryAction) void retryAction();
    else void ctx.syncNow({ trigger: 'retry' });
  }, delaySeconds * 1000);
}

// Navigation chrome is independent of sync state. Opening the
// user menu or Settings/Diagnostics must never wait for, or be
// rebuilt by, a sync ctx.render; otherwise a stuck/repeated sync can
// swallow the click that would let the user inspect it.
function renderViewChrome(status = session.status()) {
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
  el['home-view'].hidden = S.activeView !== 'home';
  el['settings-view'].hidden = S.activeView !== 'settings';
  el['tags-view'].hidden = S.activeView !== 'tags';
  el['outliner-view'].hidden = S.activeView !== 'outliner';
  el['user-menu'].hidden = !S.userMenuOpen;
  el['user-menu-button'].disabled = false;
  el['open-settings'].disabled = false;
  el['update-app'].disabled = false;
  el['close-settings'].disabled = false;
  el['open-tags'].disabled = false;
  el['close-tags'].disabled = false;
  el['close-outliner'].disabled = false;
  el['home-pages'].disabled = false;
  el['home-tags'].disabled = false;
  el['home-add'].disabled = false;
  el['outliner-add'].disabled = false;
  el['outliner-panel-add'].disabled = false;
  for (const id of ['graph-parent', 'graph-tag', 'graph-reference']) {
    el[id].disabled = false;
    el[id].setAttribute('aria-pressed',
      String((S.graphKinds ?? ['parent', 'tag']).includes(id.replace('graph-', ''))));
  }
  // "All" and ISOLATE are graph controls too, and neither was ever enabled:
  // a disabled button takes no press, so both were dead on the live site.
  el['graph-all'].disabled = false;
  el['graph-isolate'].disabled = false;
  el['tags-new'].disabled = false;
  el['page-fields'].disabled = false;
  el['close-fields'].disabled = false;
  el['advanced-update'].disabled = false;
  el['focused-back'].disabled = false;
  el['page-edit'].disabled = false;
  el['user-menu-button'].setAttribute('aria-expanded', String(S.userMenuOpen));
  const oneDriveConnected = isSignedIn();
  const dropboxConnected = dropboxAuth.isSignedIn();
  el['user-connection-dot'].dataset.connected = String(oneDriveConnected);
  el['user-menu-button'].setAttribute('aria-label',
    `User and connections, OneDrive ${oneDriveConnected ? 'connected' : 'not connected'}, Dropbox ${!dropboxAuth.configured ? 'setup required' : dropboxConnected ? 'connected' : 'not connected'}`);
  setText(el['menu-onedrive-status'], oneDriveConnected
    ? 'OneDrive: connected'
    : 'OneDrive: not connected');
  setText(el['menu-dropbox-status'], !dropboxAuth.configured
    ? 'Dropbox: setup required'
    : dropboxConnected ? 'Dropbox: connected' : 'Dropbox: not connected');
  setText(el['menu-app-version'], `Version ${APP_VERSION}`);
  setText(el['settings-app-version'], `Version ${APP_VERSION}.`);
  setText(el['update-status'], S.updateStatus);
  setText(el['menu-device-status'],
    `Device: ${S.settings.deviceName || status.ownName || 'Unnamed device'} · ${!status.presenceKnown ? 'checking' : status.ownActive ? 'active' : 'deactivated'} · applied op ${status.appliedOp}`);
}

  Object.assign(ctx, { beginSyncAttempt, clearRetryTimers, currentStatus, drainQueuedOperation, failureDiagnostics, finishSyncAttempt, formatLedger, pageState, recordSyncHistory, renderSyncHistory, renderViewChrome, scheduleRetry, selectedPage, setDiagnostics, setText, setValue });
}
