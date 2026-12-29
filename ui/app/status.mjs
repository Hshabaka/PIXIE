// PIXIE ui/app/status: what the app says about a sync: the derived status,
// the diagnostics line, the recent-sync history and the view chrome that
// carries them. It starts nothing and schedules nothing; the attempt and its
// retry live in ui/app/sync/attempt.mjs.
// Installed by ui/app.mjs with the shared ctx (elements, session,
// injected deps) and S (the one mutable UI state object). UI imports
// Features and ui components only.
import { pageTitle } from '../../features/pages/page-library.mjs';

import { deriveSyncStatus } from '../../features/pages/sync-status.mjs';

import { appendSyncHistory, formatSyncHistoryEntry } from '../../features/pages/sync-history.mjs';
import { formatFailure, formatLedger } from './status/format.mjs';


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
function failureDiagnostics(label, error, started) {
  const detail = error?.syncDiagnostics;
  const dirty = detail?.dirty?.length
    ? detail.dirty.map((id) => pageTitle(session.getLocal(id) ?? { id, title: id })).join(', ')
    : 'none';
  return formatFailure({
    label,
    duration: detail?.durationMs ?? Math.round(performance.now() - started),
    phase: detail?.failedPhase,
    describe: describe(error),
    ledger: formatLedger(detail?.requests?.ledger ?? []),
    graphRequests: detail?.requests?.graphRequests,
    dirty,
    held: detail?.held?.length,
    conflicts: detail?.conflicts?.length,
    pendingOps: detail?.pendingOps?.length,
  });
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
  // The graph controls ship disabled in the markup so nothing can be pressed
  // before the app is ready; the render pass is what makes them live, and a
  // control left disabled here is a dead button (that is how ISOLATE and All
  // were dead on the live site).
  for (const id of ['home-graph', 'graph-parent', 'graph-reference', 'graph-tag',
    'graph-all', 'graph-isolate']) {
    if (el[id]) el[id].disabled = false;
  }
  if (el['graph-parent']) {
    el['graph-parent'].setAttribute('aria-pressed', String((S.graphKinds ?? ['parent', 'tag']).includes('parent')));
    el['graph-tag'].setAttribute('aria-pressed', String((S.graphKinds ?? ['parent', 'tag']).includes('tag')));
    el['graph-reference'].setAttribute('aria-pressed', String((S.graphKinds ?? ['parent', 'tag']).includes('reference')));
  }
  setText(el['settings-app-version'], `Version ${APP_VERSION}.`);
  renderSyncState();
}

  Object.assign(ctx, { currentStatus, failureDiagnostics, formatLedger, recordSyncHistory, renderSyncHistory, renderSyncState, renderViewChrome, selectedPage, setDiagnostics, setText, setValue });
}
