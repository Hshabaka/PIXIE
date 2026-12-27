// PIXIE ui: clear sync-test Home plus user/settings surface.
// Home is intentionally only test input lines, necessary actions,
// and one notification/status line. The top-right user icon opens
// connection state and Settings; Settings keeps tabs on the left
// and selected content on the right on mobile and laptop alike.
// Settings state comes from one persisted model, not scattered
// command buttons. Shape and full UI come later.
// UI imports Features only. Data/Core ports (Dropbox auth/store,
// mirror, page tree), the tag-session factory inside the session
// factory, the account binding/gate, the guarded operation
// runner, and the app version are injected by the composition
// root (app/registry) through deps.
import { newPageId, pageTitle, partitionVisiblePages } from '../features/pages/page-library.mjs';
import { buildOutlineRows } from '../features/pages/outline-model.mjs';
import {
  buildOutlineActionState, planOutlineAction,
} from '../features/pages/outline-actions.mjs';
import { renderHomeOutline } from './outline/home-outline.mjs';
import {
  deriveSyncStatus, settleSyncActivity, shouldScheduleAutoSync,
} from '../features/pages/sync-status.mjs';
import { summarizePageConflict } from '../features/pages/conflict-summary.mjs';
import {
  appendSyncHistory, failureSummary, formatSyncHistoryEntry,
  normalizeSyncHistory, summarizeLedger,
} from '../features/pages/sync-history.mjs';
import {
  automationDue, normalizeSettings, settingsSections, weeklySnapshotSchedule,
} from '../features/settings/settings-model.mjs';
import { createAutomationController } from '../features/settings/automation-controller.mjs';
import { ACCOUNT_BINDING_KEY } from '../features/account/account-binding.mjs';
import {
  createVersionedLocalState, parseLocalStateEnvelope,
} from '../features/local-state/local-state.mjs';

const APP_KEY = 'pixie.app.v1';
const DEVICE_KEY = 'pixie.device.v1';

function stableDeviceId() {
  try {
    const saved = JSON.parse(localStorage.getItem(DEVICE_KEY) ?? 'null');
    if (/^device-[A-Za-z0-9-]+$/.test(saved?.id ?? '')) return saved.id;
  } catch { /* create below */ }
  const id = `device-${globalThis.crypto.randomUUID()}`;
  localStorage.setItem(DEVICE_KEY, JSON.stringify({ id }));
  return id;
}

export function initApp({ store: storeArg, isSignedIn, describe, auth: authArg = null, deps } = {}) {
  if (!deps?.createSession || !deps?.guardedOperation || !deps?.accountBinding) {
    throw new Error('initApp requires composition-root deps (app/registry)');
  }
  const store = storeArg ?? deps.store;
  const auth = authArg ?? deps.auth ?? null;
  const {
    dropboxAuth, dropboxStore, accountBinding, guardedOperation,
    descendantIds, normalizeMirrorState, createMirror,
  } = deps;
  const APP_VERSION = deps.appVersion;
  const ids = [
    'sync-pill', 'install', 'sync-now', 'user-menu-button', 'user-menu',
    'user-connection-dot', 'menu-onedrive-status', 'menu-dropbox-status',
    'menu-device-status', 'menu-app-version', 'update-app', 'update-status',
    'settings-app-version', 'open-settings', 'home-view', 'settings-view',
    'close-settings', 'home-outline', 'focused-page-bar', 'focused-back',
    'focused-page-title', 'page-select', 'page-title', 'page-text', 'page-icon', 'page-parent', 'page-order',
    'page-date', 'page-reminder', 'page-tags', 'page-tags-note',
    'tag-select', 'tag-name', 'tag-icon', 'tag-color', 'tag-refresh',
    'tag-create', 'tag-save', 'tag-delete', 'tag-unassign-delete',
    'tags-status', 'tag-held', 'tag-conflict', 'tag-conflict-note',
    'tag-conflict-mine', 'tag-conflict-cloud',
    'new-page', 'save-local', 'push-page', 'delete-page', 'page-state',
    'conflict-panel', 'conflict-h', 'conflict-note', 'conflict-local', 'conflict-cloud',
    'conflict-mine', 'conflict-cloud-use', 'conflict-accept-delete',
    'settings-list', 'account-status', 'device-name', 'device-list',
    'refresh-devices', 'deactivate', 'reactivate', 'devices-status',
    'snapshot', 'cleanup', 'snapshot-status', 'mirror-after-sync', 'dropbox-connect',
    'dropbox-mirror', 'dropbox-sign-out', 'dropbox-status',
    'auto-sync', 'sync-debounce', 'weekly-snapshot', 'cleanup-after-snapshot',
    'snapshot-retention', 'automation-run', 'automation-status',
    'diagnostics', 'sync-history', 'account-quarantine', 'account-quarantine-note',
    'account-continue-new', 'account-return-previous',
  ];
  const el = Object.fromEntries(ids.map((id) => [id, document.querySelector(`#${id}`)]));
  if (!el['page-select']) return { refresh() {} };

  const deviceId = stableDeviceId();
  let settings = normalizeSettings();
  const session = deps.createSession({
    deviceId,
    deviceName: () => settings.deviceName,
    // Background ack/tag completion (including coalesce retries)
    // persists and re-renders exactly like foreground completion.
    onBackgroundSettled: () => { persist(); render(); },
  });
  let selectedId = null;
  let outlineSelectedId = null;
  let outlinePanel = null;
  let focusedPageId = null;
  let activeSection = 'account';
  let activeView = 'home';
  let userMenuOpen = false;
  let cards = [];
  let selectedTagId = null;
  let filledTagId = undefined;
  let blockedTagId = null;
  let tagAssignSignature = '';
  let tagHeldSignature = '';
  let tagSelectSignature = '';
  let pageSelectSignature = '';
  let parentSelectSignature = '';
  let settingsTabsSignature = '';
  let syncHistorySignature = '';
  let lastDevices = null;
  let saveTimer = null;
  let syncTimer = null;
  let syncing = false;
  let operationGeneration = 0;
  let activeOperationGeneration = 0;
  let queuedResolvePage = null;
  let pendingFocusId = null;
  let conflictWasVisible = false;
  let queuedSyncTrigger = null;
  const queuedExplicitOperations = [];
  let installPrompt = null;
  let updateStatus = '';
  let restoreFailed = false;
  let lastMetrics = 'No sync measured yet on this device.';
  // Last five sync attempts (content-free) so an auto-sync push
  // is not erased by a later manual no-change Sync now.
  let syncHistory = [];
  let mirrorState = { entries: {} };
  let automationState = {
    handledFor: null, handledRecordedAt: null, lastRunAt: null, lastStatus: '',
  };
  let automationLiveStatus = '';
  let quarantineResolving = false;
  let queuedQuarantineResolution = null;
  let persistFrozen = false; // account switch: never rewrite erased state
  let mergeConflictNote = '';
  let mirrorRunning = false;
  // One activity state feeds header pill, Home notice, and the
  // Diagnostics summary through deriveSyncStatus: syncing,
  // retrying (with next attempt), offline, or failed. No separate
  // transient pill can contradict Diagnostics again.
  let syncActivity = null;
  let retryTimer = null;
  let retryCountdownTimer = null;
  let retryAttempt = 0;
  let retryAt = 0;
  const RETRY_DELAYS_SECONDS = [5, 15, 30, 60];

  const localState = createVersionedLocalState({ key: APP_KEY });
  let persistQueued = false;
  let persistFailed = false;
  function persistSoon() {
    // Coalesce bursts (sync completion + history + settings) into
    // one serialization/write. Explicit persist() stays synchronous
    // for offline edits and before reload/update.
    if (persistQueued) return;
    persistQueued = true;
    queueMicrotask(() => { persistQueued = false; persist(); });
  }
  function collectState() {
    return {
      settings,
      selectedId,
      activeSection,
      session: session.exportState(),
      // Full diagnostics (provider detail, page titles) stay in
      // memory for this session only; the persisted copy is the
      // first summary line, like content-free sync history.
      lastMetrics: String(lastMetrics).split('\n')[0].slice(0, 300),
      syncHistory,
      mirrorState,
      automationState,
    };
  }
  function applyState(saved, { preserveDirtyPages = false } = {}) {
    if (!saved) return;
    // Dirty local pages in this tab survive adopting a merged /
    // other-tab state: they re-apply on top of the adopted base
    // and sync's conditional merge/conflict decides their fate,
    // instead of the adoption silently dropping the edit.
    const dirtyPages = preserveDirtyPages
      ? session.listLocal().filter((page) => session.isDirty(page))
      : [];
    // Each part restores independently: a session import failure
    // must not reset settings, diagnostics, or history, and vice
    // versa. The raw blob is backed up before the next persist.
    try {
      settings = normalizeSettings(saved.settings ?? { deviceName: saved.deviceName ?? '' });
      selectedId = saved.selectedId ?? selectedId;
      activeSection = saved.activeSection ?? activeSection;
      lastMetrics = saved.lastMetrics ?? lastMetrics;
      syncHistory = normalizeSyncHistory(saved.syncHistory);
      mirrorState = normalizeMirrorState(saved.mirrorState);
      automationState = {
        handledFor: typeof saved.automationState?.handledFor === 'string'
          ? saved.automationState.handledFor : null,
        handledRecordedAt: typeof saved.automationState?.handledRecordedAt === 'string'
          ? saved.automationState.handledRecordedAt : null,
        lastRunAt: typeof saved.automationState?.lastRunAt === 'string'
          ? saved.automationState.lastRunAt : null,
        lastStatus: typeof saved.automationState?.lastStatus === 'string'
          ? saved.automationState.lastStatus.slice(0, 300) : '',
      };
    } catch { restoreFailed = true; }
    try {
      session.importState(saved.session);
      for (const page of dirtyPages) session.setLocal(page);
    } catch { restoreFailed = true; }
  }
  function persist() {
    if (persistFrozen) return false;
    if (restoreFailed) {
      // A state blob that failed to restore is preserved once
      // under a backup key before any new state overwrites it;
      // local edits/conflicts/session are never silently reset.
      try {
        const raw = localStorage.getItem(APP_KEY);
        if (raw && !localStorage.getItem(`${APP_KEY}.backup`)) {
          localStorage.setItem(`${APP_KEY}.backup`, raw);
        }
      } catch { /* storage unavailable; cloud is reviewed on Pull */ }
      restoreFailed = false;
    }
    // Versioned persist: if another tab wrote since our base
    // revision, disjoint changes merge instead of this tab's
    // stale whole-state copy clobbering them; an externally
    // erased blob (account switch) is never resurrected.
    const result = localState.persist(collectState());
    if (!result.ok) {
      // Quota/private-mode failure must not throw through save or
      // sync completion; in-memory state stays and status warns.
      persistFailed = true;
      if (result.reason === 'erased-externally') persistFrozen = true;
      return false;
    }
    persistFailed = false;
    if (result.merged) {
      applyState(result.state, { preserveDirtyPages: true });
      mergeConflictNote = result.conflicts.length
        ? 'Another tab changed the same local state; both copies were kept and sync will merge or show the conflict. '
        : '';
    }
    return true;
  }
  function restore() {
    let envelope;
    try {
      envelope = localState.load();
    } catch { restoreFailed = true; return; }
    if (envelope?.state) applyState(envelope.state);
  }
  restore();

  // Account gate: every cloud operation runs through the guarded
  // runner, which rechecks the account INSIDE the cross-tab
  // operation lock immediately before the action. A different
  // account quarantines that provider's old local state; unknown
  // identity and binding-storage failure fail closed. Nothing
  // uploads, mirrors, or erases until the explicit choice below.
  async function guardedOperationRun(action, options, providers = ['microsoft']) {
    return guardedOperation.run(action, { ...options, providers });
  }
  function renderAccountQuarantine() {
    const quarantines = accountBinding.quarantines();
    if (!el['account-quarantine']) return;
    el['account-quarantine'].hidden = !quarantines.length;
    if (!quarantines.length) return;
    const notes = quarantines.map((quarantine) => quarantine.provider === 'dropbox'
      ? 'A different Dropbox account is connected. The backup mirror is paused. Continuing erases only the old mirror state on this device; returning disconnects this Dropbox account and keeps everything as it was.'
      : 'A different Microsoft account is signed in. Sync, automation, and the Dropbox mirror are paused, and nothing has been uploaded or erased. Continuing erases the old local PIXIE state on this device and loads the new account; returning signs this account out and keeps the old local state.');
    if (quarantines.length > 1) {
      notes.push('Resolve the Microsoft choice first; the Dropbox choice remains after it.');
    }
    el['account-quarantine-note'].textContent = notes.join(' ');
    el['account-continue-new'].disabled = quarantineResolving;
    el['account-return-previous'].disabled = quarantineResolving;
  }

  function selectedPage() { return selectedId ? session.getLocal(selectedId) : null; }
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
      selectedId,
      selectedDeleted: Boolean(page?.deleted),
      persistFailed,
      activity: syncActivity?.kind === 'retrying'
        ? { ...syncActivity, retryInSeconds: Math.max(1, (retryAt - Date.now()) / 1000) }
        : syncActivity,
    });
  }
  function setText(element, text) {
    // Reassigning identical live-region text can restart mobile
    // layout/announcement work; render is called after edits and
    // sync transitions, so unchanged text must stay untouched.
    if (element && element.textContent !== text) element.textContent = text;
  }
  function setValue(element, value) {
    if (element && element.value !== value) element.value = value;
  }
  function setDiagnostics(text) { lastMetrics = text; setText(el.diagnostics, text); }
  function beginSyncAttempt({ background = false } = {}) {
    if (syncing) return null;
    syncing = true;
    operationGeneration += 1;
    activeOperationGeneration = operationGeneration;
    syncActivity = { kind: 'syncing', background };
    render();
    return activeOperationGeneration;
  }
  function finishSyncAttempt(generation) {
    // A stale completion must never clear a newer operation.
    // Single-flight queueing below should prevent overlap, and
    // this generation guard makes the terminal state race-proof
    // even if a future caller starts work from a timer/event.
    if (generation && generation !== activeOperationGeneration) return false;
    syncing = false;
    activeOperationGeneration = 0;
    // Every completed attempt settles. In particular conflict
    // resolution used to leave activity='syncing' after its
    // finally re-enabled Sync now, so the pill said Syncing
    // forever even though no await was still running.
    syncActivity = settleSyncActivity(syncActivity);
    return true;
  }
  function drainQueuedOperation() {
    if (syncing) return;
    // Quarantine resolution is serialized against sync AND
    // mirror: it runs only when neither is in flight in this
    // tab (the operation lock serializes it against other tabs),
    // so it can never rewrite state an in-flight operation is
    // still about to persist.
    if (queuedQuarantineResolution) {
      if (mirrorRunning) return;
      const resolution = queuedQuarantineResolution;
      queuedQuarantineResolution = null;
      void resolution();
      return;
    }
    if (quarantineResolving) return;
    if (queuedExplicitOperations.length) {
      void queuedExplicitOperations.shift()();
      return;
    }
    if (queuedResolvePage) {
      const page = queuedResolvePage;
      queuedResolvePage = null;
      void resolve(page);
      return;
    }
    if (queuedSyncTrigger) {
      // A scheduled resolution retry owns the next slot; a queued
      // auto/online sync must not cancel it and rediscover the
      // conflict. Manual Sync now may supersede explicitly.
      if (syncActivity?.kind === 'retrying' && queuedSyncTrigger !== 'manual') return;
      const trigger = queuedSyncTrigger;
      queuedSyncTrigger = null;
      if (trigger === 'auto' && !shouldScheduleAutoSync(session.reviewState())) {
        render();
        return;
      }
      void syncNow({ trigger });
    }
  }
  function recordSyncHistory(entry) {
    syncHistory = appendSyncHistory(syncHistory, {
      at: new Date().toISOString(), appVersion: APP_VERSION, ...entry,
    });
  }
  function renderSyncHistory() {
    const signature = JSON.stringify(syncHistory);
    if (signature === syncHistorySignature) return;
    syncHistorySignature = signature;
    el['sync-history'].replaceChildren(...(syncHistory.length
      ? syncHistory.map((entry) => {
        const item = document.createElement('li');
        item.textContent = formatSyncHistoryEntry(entry, Date.now());
        return item;
      })
      : [Object.assign(document.createElement('li'), { textContent: 'No sync attempts recorded yet.' })]));
  }
  function pageState(page, localPages = session.listLocal(), status = currentStatus()) {
    if (!page && !syncActivity) return 'Create a test page or Sync now to pull existing pages.';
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
    return mergeConflictNote + status.notice;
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
    clearTimeout(retryTimer);
    clearInterval(retryCountdownTimer);
    retryTimer = null;
    retryCountdownTimer = null;
  }
  function scheduleRetry(error, retryAction = null, { allowRetry = true } = {}) {
    clearRetryTimers();
    if (!navigator.onLine) {
      syncActivity = { kind: 'offline' };
      return;
    }
    const retryable = error?.retryable === true || error?.status === 0
      || [408, 429, 500, 502, 503, 504].includes(error?.status);
    if (!allowRetry || !settings.autoSync || !retryable || retryAttempt >= RETRY_DELAYS_SECONDS.length) {
      syncActivity = { kind: 'failed' };
      return;
    }
    const delaySeconds = RETRY_DELAYS_SECONDS[retryAttempt];
    retryAttempt += 1;
    retryAt = Date.now() + delaySeconds * 1000;
    syncActivity = { kind: 'retrying', retryInSeconds: delaySeconds };
    retryCountdownTimer = setInterval(() => { setText(el['sync-pill'], currentStatus().pill); }, 1000);
    retryTimer = setTimeout(() => {
      clearRetryTimers();
      if (retryAction) void retryAction();
      else void syncNow({ trigger: 'retry' });
    }, delaySeconds * 1000);
  }

  // Navigation chrome is independent of sync state. Opening the
  // user menu or Settings/Diagnostics must never wait for, or be
  // rebuilt by, a sync render; otherwise a stuck/repeated sync can
  // swallow the click that would let the user inspect it.
  function renderViewChrome(status = session.status()) {
    document.querySelectorAll('.settings-tab').forEach((tab) => {
      const selected = tab.id === `settings-tab-${activeSection}`;
      tab.setAttribute('aria-selected', String(selected));
      tab.tabIndex = selected ? 0 : -1;
      tab.disabled = false;
    });
    document.querySelectorAll('[data-settings-panel]').forEach((panel) => {
      panel.id = `settings-panel-${panel.dataset.settingsPanel}`;
      panel.setAttribute('aria-labelledby', `settings-tab-${panel.dataset.settingsPanel}`);
      panel.hidden = panel.dataset.settingsPanel !== activeSection;
    });
    el['home-view'].hidden = activeView !== 'home';
    el['settings-view'].hidden = activeView !== 'settings';
    el['user-menu'].hidden = !userMenuOpen;
    el['user-menu-button'].disabled = false;
    el['open-settings'].disabled = false;
    el['update-app'].disabled = false;
    el['close-settings'].disabled = false;
    el['user-menu-button'].setAttribute('aria-expanded', String(userMenuOpen));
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
    setText(el['update-status'], updateStatus);
    setText(el['menu-device-status'],
      `Device: ${settings.deviceName || status.ownName || 'Unnamed device'} · ${status.ownActive ? 'active' : 'deactivated'} · applied op ${status.appliedOp}`);
  }

  function automationSummary() {
    if (!settings.weeklySnapshot) return 'Weekly snapshot off';
    const { nextAt } = weeklySnapshotSchedule();
    return `Friday 09:00 snapshot · next ${nextAt.toLocaleString()}`;
  }
  function automationStatusText() {
    if (automationLiveStatus) return automationLiveStatus;
    const { due, dueAt, nextAt } = automationDue({
      handledFor: automationState.handledFor,
      handledRecordedAt: automationState.handledRecordedAt,
    });
    const schedule = settings.weeklySnapshot
      ? due
        ? `Weekly snapshot due since ${new Date(dueAt).toLocaleString()}; it runs on open/online and after sync.`
        : `Next weekly snapshot: ${new Date(nextAt).toLocaleString()}.`
      : 'Weekly snapshot is off.';
    const last = automationState.lastStatus
      ? ` Last run${automationState.lastRunAt ? ` ${new Date(automationState.lastRunAt).toLocaleString()}` : ''}: ${automationState.lastStatus}`
      : '';
    return `${schedule}${last} Cleanup stays guarded by every active device plus snapshot coverage; retention keeps latest 4 weekly, then monthly for 6 months, never the snapshot covering an incomplete deletion.`;
  }

  function renderSettings() {
    const status = session.status();
    const sections = settingsSections({
      microsoftSignedIn: isSignedIn(),
      deviceName: settings.deviceName || status.ownName,
      deviceActive: status.ownActive,
      appliedOp: status.appliedOp,
      dropboxConfigured: dropboxAuth.configured,
      dropboxSignedIn: dropboxAuth.isSignedIn(),
      autoSync: settings.autoSync,
      syncDebounceSeconds: settings.syncDebounceSeconds,
      weeklySnapshot: settings.weeklySnapshot,
      automationSummary: automationSummary(),
      lastSyncSummary: lastMetrics.split('\n')[0],
      tagSummary: (() => {
        const list = session.listTags();
        const held = session.tagHeldIssues().length;
        return list.length
          ? `${list.filter((tag) => !tag.deleted).length} active tag(s)${held ? ` · ${held} held assignment(s)` : ''} · refresh on demand`
          : 'No definitions loaded · refresh on demand only';
      })(),
    });
    if (!sections.some((section) => section.id === activeSection)) activeSection = 'account';
    const tabsSignature = JSON.stringify([activeSection, sections]);
    if (tabsSignature !== settingsTabsSignature
      || el['settings-list'].childElementCount !== sections.length) {
      settingsTabsSignature = tabsSignature;
      el['settings-list'].replaceChildren(...sections.map((section) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'settings-tab';
      button.id = `settings-tab-${section.id}`;
      button.setAttribute('role', 'tab');
      button.setAttribute('aria-selected', String(section.id === activeSection));
      button.setAttribute('aria-controls', `settings-panel-${section.id}`);
      button.tabIndex = section.id === activeSection ? 0 : -1;
      const title = document.createElement('strong');
      title.textContent = section.title;
      const summary = document.createElement('span');
      summary.textContent = section.summary;
      button.append(title, summary);
      button.addEventListener('click', () => {
        activeSection = section.id;
        persistSoon();
        renderViewChrome();
      });
      button.addEventListener('keydown', (event) => {
        if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
        event.preventDefault();
        const index = sections.findIndex((item) => item.id === section.id);
        const next = event.key === 'Home' ? 0
          : event.key === 'End' ? sections.length - 1
            : (index + (event.key === 'ArrowDown' ? 1 : -1) + sections.length) % sections.length;
        activeSection = sections[next].id;
        persistSoon();
        renderViewChrome();
        document.querySelector(`#settings-tab-${activeSection}`)?.focus();
      });
        return button;
      }));
    }
    renderViewChrome(status);
    setText(el['account-status'], isSignedIn()
      ? 'Microsoft signed in on this device. OneDrive app folder is the sync reference.'
      : 'Microsoft not signed in. Local test edits still save on this device.');
    if (document.activeElement !== el['device-name']) setValue(el['device-name'], settings.deviceName);
    el['auto-sync'].checked = settings.autoSync;
    setValue(el['sync-debounce'], String(settings.syncDebounceSeconds));
    el['mirror-after-sync'].checked = settings.mirrorAfterSync;
    el['weekly-snapshot'].checked = settings.weeklySnapshot;
    el['cleanup-after-snapshot'].checked = settings.cleanupAfterSnapshot;
    el['snapshot-retention'].checked = settings.snapshotRetention;
    setText(el['automation-status'], automationStatusText());
  }

  function dateInputValue(value) {
    return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(value)
      ? value.slice(0, 10) : '';
  }
  function reminderInputValue(value) {
    if (!value) return '';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '';
    const pad = (part) => String(part).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` +
      `T${pad(date.getHours())}:${pad(date.getMinutes())}`;
  }
  // Compact assign checkboxes for the selected page. Only active
  // definitions are assignable; an assignment to a deleted or
  // not-yet-loaded definition is preserved exactly as stored and
  // named in the note, never silently dropped by an edit.
  function renderTagAssign(page) {
    const active = session.listTags().filter((tag) => !tag.deleted);
    const signature = JSON.stringify([
      page?.id ?? null,
      active.map((tag) => [tag.id, tag.name, tag.icon]),
    ]);
    if (signature === tagAssignSignature) {
      for (const box of el['page-tags'].querySelectorAll('input[data-tag-id]')) {
        box.checked = Boolean(page?.tags.includes(box.dataset.tagId));
        box.disabled = !page || page.deleted;
      }
    } else {
      tagAssignSignature = signature;
      el['page-tags'].replaceChildren(...(active.length
        ? active.map((tag) => {
          const label = document.createElement('label');
          const box = document.createElement('input');
          box.type = 'checkbox';
          box.id = `page-tag-${tag.id}`;
          box.dataset.tagId = tag.id;
          box.checked = Boolean(page?.tags.includes(tag.id));
          box.disabled = !page || page.deleted;
          label.append(box, document.createTextNode(
            `${tag.icon ? `${tag.icon} ` : ''}${tag.name}`,
          ));
          return label;
        })
        : [Object.assign(document.createElement('span'), {
          textContent: 'No tag definitions loaded.',
        })]));
    }
    const preserved = (page?.tags ?? [])
      .filter((id) => !active.some((tag) => tag.id === id));
    setText(el['page-tags-note'], preserved.length
      ? `Preserved assignment(s) to deleted/unknown tag(s): ${preserved.join(', ')}. Resolve in Settings > Tags; editing this page will not drop them.`
      : active.length ? '' : 'Create or refresh tags in Settings > Tags.');
  }
  function renderTagsPanel() {
    const list = session.listTags();
    if (selectedTagId && !list.some((tag) => tag.id === selectedTagId)) {
      selectedTagId = list[0]?.id ?? null;
    }
    if (!selectedTagId && list.length) selectedTagId = list[0].id;
    const selectSignature = JSON.stringify(list.map((tag) =>
      [tag.id, tag.name, tag.icon, tag.deleted, tag.assignedCount]));
    if (selectSignature !== tagSelectSignature) {
      tagSelectSignature = selectSignature;
      el['tag-select'].replaceChildren(...list.map((tag) => {
        const option = document.createElement('option');
        option.value = tag.id;
        option.textContent = `${tag.deleted ? '[deleted] ' : ''}${tag.icon ? `${tag.icon} ` : ''}${tag.name} · assigned ${tag.assignedCount}`;
        return option;
      }));
    }
    setValue(el['tag-select'], selectedTagId ?? '');
    el['tag-select'].disabled = !list.length;
    const selected = list.find((tag) => tag.id === selectedTagId) ?? null;
    if (filledTagId !== selectedTagId) {
      filledTagId = selectedTagId;
      setValue(el['tag-name'], selected?.name ?? '');
      setValue(el['tag-icon'], selected?.icon ?? '');
      setValue(el['tag-color'], selected?.color ?? '');
    }
    const signedIn = isSignedIn() && !accountBinding.quarantineFor('microsoft');
    el['tag-refresh'].disabled = !signedIn || syncing;
    el['tag-create'].disabled = !signedIn || syncing;
    el['tag-save'].disabled = !signedIn || syncing || !selected;
    el['tag-delete'].disabled = !signedIn || syncing || !selected || selected.deleted;
    el['tag-unassign-delete'].hidden = blockedTagId !== selectedTagId;
    el['tag-unassign-delete'].disabled = !signedIn || syncing;
    const held = session.tagHeldIssues();
    const heldSignature = JSON.stringify(held);
    if (heldSignature !== tagHeldSignature) {
      tagHeldSignature = heldSignature;
      el['tag-held'].replaceChildren(...held.map((issue) => {
        const tag = session.tags.get(issue.tagId);
        const item = document.createElement('div');
        item.className = 'tag-held-item';
        const text = document.createElement('p');
        text.textContent = `Held: tag "${tag?.name ?? issue.tagId}" was deleted but is still assigned to ${issue.pageIds.length} page(s). The assignment is preserved. Choose one:`;
        const actions = document.createElement('div');
        actions.className = 'actions';
        for (const [action, label] of [
          ['restore', 'Restore tag'], ['unassign', 'Unassign from pages'],
        ]) {
          const button = document.createElement('button');
          button.type = 'button';
          button.dataset.tagHeldAction = action;
          button.dataset.tagId = issue.tagId;
          button.textContent = label;
          actions.append(button);
        }
        item.append(text, actions);
        return item;
      }));
    }
    const conflict = session.tags.conflicts()[0] ?? null;
    el['tag-conflict'].hidden = !conflict;
    if (conflict) {
      el['tag-conflict-note'].textContent =
        `Tag conflict (${conflict.conflicts.map((item) => item.reason).join(', ')}): ` +
        `your edit "${conflict.local.name}" versus cloud "${conflict.remote.name}". ` +
        'Nothing was overwritten; choose the final definition.';
    }
    el['tag-conflict-mine'].disabled = !signedIn || syncing || !conflict;
    el['tag-conflict-cloud'].disabled = !signedIn || syncing || !conflict;
  }

  function render() {
    // Focus preservation: disabling or rebuilding the focused
    // control drops keyboard focus to <body>. Remember it, and
    // restore once it is enabled/visible again in a later render.
    const focusedId = document.activeElement?.id || null;
    const signedIn = isSignedIn();
    const localPages = session.listLocal();
    const pages = partitionVisiblePages(localPages).all;
    if (selectedId && !pages.some((page) => page.id === selectedId)) selectedId = pages[0]?.id ?? null;
    if (!selectedId && pages.length) selectedId = pages[0].id;
    const pageOptions = pages.map((page) => [
      page.id,
      `${page.deleted ? '[deleted] ' : ''}${pageTitle(page)}${session.isDirty(page) ? ' · local' : ''}`,
    ]);
    const nextPageSelectSignature = JSON.stringify(pageOptions);
    if (nextPageSelectSignature !== pageSelectSignature) {
      pageSelectSignature = nextPageSelectSignature;
      el['page-select'].replaceChildren(...pageOptions.map(([id, label]) => {
        const option = document.createElement('option');
        option.value = id;
        option.textContent = label;
        return option;
      }));
    }
    setValue(el['page-select'], selectedId ?? '');
    el['page-select'].disabled = !pages.length;
    const page = selectedPage();
    if (focusedPageId && !localPages.some(
      (candidate) => candidate.id === focusedPageId && !candidate.deleted)) {
      focusedPageId = null;
    }
    el['focused-page-bar'].hidden = !focusedPageId;
    if (focusedPageId) {
      const focused = localPages.find((candidate) => candidate.id === focusedPageId);
      setText(el['focused-page-title'], focused ? pageTitle(focused) : '');
    }
    if (outlineSelectedId && !localPages.some(
      (candidate) => candidate.id === outlineSelectedId && !candidate.deleted)) {
      outlineSelectedId = null;
      outlinePanel = null;
    }
    renderHomeOutline(el['home-outline'],
      buildOutlineRows(localPages, session.listTags(), { focusId: focusedPageId }), {
        selectedId: outlineSelectedId,
        focusedId: focusedPageId,
        actionState: outlineSelectedId
          ? buildOutlineActionState(localPages, outlineSelectedId, session.listTags())
          : null,
        panel: outlinePanel,
        onSelect: (id) => {
          outlineSelectedId = outlineSelectedId === id ? null : id;
          outlinePanel = null;
          render();
        },
        onOpen: (id) => {
          selectedId = id;
          focusedPageId = id;
          outlinePanel = null;
          render();
          el['page-title'].focus();
        },
        onAction: (action, argument) => {
          if (outlineSelectedId) {
            applyOutlineAction(outlineSelectedId, action, argument);
          }
        },
      });
    const descendants = page ? descendantIds(localPages, page.id) : new Set();
    const parentOptions = [
      { id: '', title: 'Root (no parent)' },
      ...pages.filter((candidate) => !candidate.deleted && candidate.id !== page?.id
        && !descendants.has(candidate.id)),
    ];
    const parentLabels = parentOptions.map((candidate) => [
      candidate.id, candidate.id ? pageTitle(candidate) : candidate.title,
    ]);
    const nextParentSelectSignature = JSON.stringify(parentLabels);
    if (nextParentSelectSignature !== parentSelectSignature) {
      parentSelectSignature = nextParentSelectSignature;
      el['page-parent'].replaceChildren(...parentLabels.map(([id, label]) => {
        const option = document.createElement('option');
        option.value = id;
        option.textContent = label;
        return option;
      }));
    }
    if (page) {
      if (document.activeElement !== el['page-title']) setValue(el['page-title'], page.title ?? '');
      if (document.activeElement !== el['page-text']) setValue(el['page-text'], page.lines.join(' '));
      if (document.activeElement !== el['page-icon']) setValue(el['page-icon'], page.icon ?? '');
      if (document.activeElement !== el['page-parent']) {
        setValue(el['page-parent'], parentOptions.some((candidate) => candidate.id === (page.parentId ?? ''))
          ? (page.parentId ?? '') : '');
      }
      if (document.activeElement !== el['page-order']) setValue(el['page-order'], String(page.order ?? 0));
      if (document.activeElement !== el['page-date']) setValue(el['page-date'], dateInputValue(page.date));
      if (document.activeElement !== el['page-reminder']) setValue(el['page-reminder'], reminderInputValue(page.reminderAt));
      el['delete-page'].textContent = page.deleted ? 'Restore page' : 'Delete page';
    } else {
      if (document.activeElement !== el['page-title']) setValue(el['page-title'], '');
      if (document.activeElement !== el['page-text']) setValue(el['page-text'], '');
      if (document.activeElement !== el['page-icon']) setValue(el['page-icon'], '');
      setValue(el['page-parent'], '');
      if (document.activeElement !== el['page-order']) setValue(el['page-order'], '0');
      if (document.activeElement !== el['page-date']) setValue(el['page-date'], '');
      if (document.activeElement !== el['page-reminder']) setValue(el['page-reminder'], '');
    }
    renderTagAssign(page);
    el['page-date'].disabled = !page;
    el['page-reminder'].disabled = !page;
    el['page-icon'].disabled = !page;
    el['page-parent'].disabled = !page || page.deleted;
    el['page-order'].disabled = !page;
    const status = currentStatus();
    setText(el['page-state'], pageState(page, localPages, status));
    // The pill is the one status live region; the per-second
    // retry countdown must not chatter through it.
    el['sync-pill'].setAttribute('aria-live',
      syncActivity?.kind === 'retrying' ? 'off' : 'polite');
    setText(el['sync-pill'], status.pill);
    const conflict = page && session.conflictFor(page.id);
    el['conflict-panel'].hidden = !conflict;
    if (conflict && !conflictWasVisible) {
      // The choice is the most important decision on the page:
      // announce via the alert note and land focus on its heading.
      queueMicrotask(() => el['conflict-h']?.focus());
    }
    if (!conflict && conflictWasVisible
      && (document.activeElement === document.body
        || el['conflict-panel'].contains(document.activeElement))) {
      queueMicrotask(() => el['page-state']?.focus());
    }
    conflictWasVisible = Boolean(conflict);
    if (conflict) {
      const relationConflict = ['parent-cycle', 'missing-parent', 'deleted-parent']
        .includes(conflict.reason);
      const tagConflict = conflict.reason === 'tag-deleted';
      el['conflict-note'].textContent = tagConflict
        ? 'This edit newly assigns a tag that was deleted. Nothing was uploaded and the assignment is preserved locally; restore the tag in Settings > Tags, or unassign it here and sync.'
        : relationConflict
        ? 'This move would create a parent cycle or point to a missing/deleted parent. Nothing was uploaded; choose Root or another parent, then Sync now.'
        : conflict.remote
          ? 'The cloud changed while you edited. Both versions are preserved.'
          : 'This page was permanently removed from OneDrive. Nothing was uploaded or resurrected.';
      let summary;
      try {
        summary = summarizePageConflict(page, conflict.remote ?? null, {
          pages: localPages,
          tags: session.listTags(),
        });
      } catch {
        // A summary failure must never abort render before
        // Settings tabs/Diagnostics are built, or strand the
        // explicit choice behind a stuck Syncing header.
        const fallback = (version) => version
          ? `Title: ${version.title || '(empty)'}; Text: ${version.lines?.join(' / ').trim() || '(empty)'}; Deleted: ${version.deleted ? 'Yes' : 'No'}`
          : 'Permanently removed from OneDrive.';
        summary = { local: fallback(page), cloud: fallback(conflict.remote) };
      }
      el['conflict-local'].textContent = summary.local;
      el['conflict-cloud'].textContent = summary.cloud;
      el['conflict-cloud-use'].hidden = relationConflict || tagConflict || !conflict.remote;
      el['conflict-accept-delete'].hidden = relationConflict || tagConflict || Boolean(conflict.remote);
      el['conflict-mine'].textContent = tagConflict
        ? 'Unassign deleted tag and sync'
        : relationConflict
        ? 'Move to Root and sync'
        : conflict.remote ? 'Use edited page as final' : 'Restore my version';
      const resolutionQueued = Boolean(queuedResolvePage);
      el['conflict-mine'].disabled = resolutionQueued;
      el['conflict-cloud-use'].disabled = resolutionQueued;
      el['conflict-accept-delete'].disabled = resolutionQueued;
    }
    renderAccountQuarantine();
    // Per-provider quarantine: a Dropbox quarantine pauses only
    // the mirror; a Microsoft quarantine pauses sync/automation
    // and the mirror. The gate inside the lock is the authority;
    // these disabled states only mirror it.
    const microsoftQuarantined = Boolean(accountBinding.quarantineFor('microsoft'));
    const anyQuarantined = accountBinding.quarantines().length > 0;
    el['sync-now'].disabled = !signedIn || syncing || microsoftQuarantined || quarantineResolving;
    el['push-page'].disabled = !signedIn || !page || syncing || microsoftQuarantined;
    el['delete-page'].disabled = !page || syncing;
    el['refresh-devices'].disabled = !signedIn || syncing || microsoftQuarantined;
    el.snapshot.disabled = !signedIn || syncing || microsoftQuarantined;
    el.cleanup.disabled = !signedIn || syncing || microsoftQuarantined;
    el['automation-run'].disabled = !signedIn || syncing || microsoftQuarantined || quarantineResolving;
    const selectedCard = cards.find((card) => card.deviceId === el['device-list'].value);
    el['device-list'].disabled = !signedIn || !cards.length;
    el.deactivate.disabled = !signedIn || !selectedCard?.active;
    el.reactivate.disabled = !signedIn || !selectedCard || selectedCard.active;
    el['dropbox-connect'].disabled = !dropboxAuth.configured || dropboxAuth.isSignedIn();
    el['dropbox-mirror'].disabled = !dropboxAuth.isSignedIn() || !signedIn || mirrorRunning || anyQuarantined || quarantineResolving;
    el['dropbox-sign-out'].disabled = !dropboxAuth.isSignedIn();
    setText(el.diagnostics, lastMetrics);
    renderSyncHistory();
    renderSettings();
    renderTagsPanel();
    const focusTargetId = document.activeElement === document.body
      ? (focusedId || pendingFocusId) : null;
    if (focusTargetId) {
      const target = document.getElementById(focusTargetId);
      if (target && !target.disabled && !target.closest('[hidden]')) {
        target.focus();
        pendingFocusId = null;
      } else if (target && target.closest('[hidden]')) {
        pendingFocusId = null;
      } else {
        pendingFocusId = focusTargetId;
      }
    }
  }

  function currentEditedPage() {
    const page = selectedPage();
    if (!page) return null;
    const activeIds = new Set(session.listTags()
      .filter((tag) => !tag.deleted).map((tag) => tag.id));
    const checked = [...el['page-tags'].querySelectorAll('input[data-tag-id]')]
      .filter((box) => box.checked).map((box) => box.dataset.tagId);
    // Assignments to deleted/unknown definitions are preserved
    // until an explicit restore/unassign choice; an ordinary
    // edit never drops them silently.
    const preserved = page.tags.filter((id) => !activeIds.has(id));
    return {
      ...page,
      title: el['page-title'].value,
      lines: el['page-text'].value ? [el['page-text'].value] : [''],
      icon: el['page-icon'].value.trim() || null,
      parentId: el['page-parent'].value || null,
      order: Number(el['page-order'].value || 0),
      // Untouched date/reminder inputs keep the stored value
      // exactly; only an actual input change rewrites them.
      date: el['page-date'].value === dateInputValue(page.date)
        ? page.date : (el['page-date'].value || null),
      reminderAt: el['page-reminder'].value === reminderInputValue(page.reminderAt)
        ? page.reminderAt
        : (el['page-reminder'].value
          ? new Date(el['page-reminder'].value).toISOString() : null),
      tags: [...new Set([...preserved, ...checked])],
    };
  }
  function scheduleAutoSync() {
    clearTimeout(syncTimer);
    if (settings.autoSync && isSignedIn()) {
      if (!navigator.onLine) {
        syncActivity = { kind: 'offline' };
      } else if (shouldScheduleAutoSync(session.reviewState())) {
        clearRetryTimers();
        if (syncActivity?.kind === 'retrying' || syncActivity?.kind === 'failed') syncActivity = null;
        syncTimer = setTimeout(
          () => { void syncNow({ trigger: 'auto' }); },
          settings.syncDebounceSeconds * 1000,
        );
      }
      // Conflict/held dirty work is preserved for its explicit
      // on-screen choice. Scheduling it again would oscillate
      // Conflict <-> Syncing and flicker/rebuild on mobile.
    }
  }
  function saveLocal({ schedule = true } = {}) {
    const page = currentEditedPage();
    if (page) session.setLocal(page);
    persist();
    if (schedule) scheduleAutoSync();
    else clearTimeout(syncTimer);
    render();
  }
  function applyOutlineAction(pageId, action, argument) {
    if (action === 'move' && argument === undefined) {
      outlinePanel = outlinePanel === 'move' ? null : 'move';
      render();
      return;
    }
    if (action === 'tag' && argument === undefined) {
      outlinePanel = outlinePanel === 'tag' ? null : 'tag';
      render();
      return;
    }
    // Flush a pending editor save first so structural planning
    // and tag toggles never overwrite typed-but-unsaved fields.
    clearTimeout(saveTimer);
    const edited = currentEditedPage();
    if (edited) session.setLocal(edited);
    const plan = planOutlineAction(
      session.listLocal(), pageId, action, argument, session.listTags());
    if (!plan) { render(); return; }
    selectedId = pageId;
    if (plan.delete) {
      const page = session.getLocal(pageId);
      outlineSelectedId = null;
      outlinePanel = null;
      if (focusedPageId === pageId) focusedPageId = null;
      if (page) session.deletePage(page);
      persist();
      render();
      if (isSignedIn()) void pushSelected(session.getLocal(pageId));
      return;
    }
    for (const update of plan.updates) session.setLocal(update);
    if (action === 'move') outlinePanel = null;
    persist();
    scheduleAutoSync();
    render();
  }
  function scheduleSave() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => saveLocal(), 250);
  }

  async function mirrorInBackground({ explicit = false } = {}) {
    // Mirror now is independent of the mirror-after-sync setting.
    // Automatic mirrors coalesce behind other work; an explicit
    // press queues visibly and always runs once signed in.
    if ((!explicit && !settings.mirrorAfterSync) || !dropboxAuth.isSignedIn()) return;
    if (quarantineResolving) {
      if (explicit) el['dropbox-status'].textContent = 'Dropbox mirror is paused while the account choice is applied.';
      return;
    }
    if (mirrorRunning) {
      if (explicit) el['dropbox-status'].textContent = 'Dropbox mirror is already running.';
      return;
    }
    mirrorRunning = true;
    if (explicit) el['dropbox-status'].textContent = 'Dropbox mirror running...';
    render();
    try {
      const locked = await guardedOperationRun(async () => {
        await dropboxStore.ensureLayout();
        return createMirror({ source: store, target: dropboxStore, state: mirrorState }).run();
      }, { coalesce: !explicit }, ['microsoft', 'dropbox']);
      if (locked.status === 'coalesced') return;
      const result = locked.value;
      mirrorState = normalizeMirrorState(result.state);
      persist();
      el['dropbox-status'].textContent =
        `Dropbox mirror updated: ${result.metrics.copied} copied, ${result.metrics.removed} removed, ${result.metrics.unchanged} unchanged. OneDrive remains the reference.`;
    } catch (error) {
      // Partial progress is real progress: persist the recorded
      // revision pairs so the next Mirror now resumes instead of
      // recopying what already landed in Dropbox.
      if (error?.state) {
        mirrorState = normalizeMirrorState(error.state);
        persist();
      }
      const progress = error?.metrics
        ? ` Progress kept: ${error.metrics.copied} copied, ${error.metrics.removed} removed, ${error.metrics.unchanged} unchanged; Mirror now resumes.`
        : '';
      el['dropbox-status'].textContent = `Dropbox mirror failed; OneDrive sync is unaffected.${progress}\n${describe(error)}`;
    } finally {
      mirrorRunning = false;
      render();
      drainQueuedOperation();
    }
  }

  async function syncNow({ trigger = 'manual' } = {}) {
    if (!isSignedIn()) return;
    if (quarantineResolving) {
      queuedSyncTrigger = trigger;
      return;
    }
    if (syncing) {
      // Coalesce to one follow-up instead of overlapping the
      // active attempt and letting completions race on status,
      // diagnostics, and the shared session.
      queuedSyncTrigger = trigger;
      return;
    }
    if (!navigator.onLine) {
      syncActivity = { kind: 'offline' };
      persist();
      render();
      return;
    }
    clearRetryTimers();
    clearTimeout(syncTimer);
    const generation = beginSyncAttempt({ background: trigger !== 'manual' });
    const started = performance.now();
    try {
      const locked = await guardedOperationRun(
        () => session.syncAll(), { coalesce: trigger === 'auto' },
      );
      if (locked.status === 'coalesced') {
        // Another tab owns the sync slot; its result is the
        // coalesced auto sync. Do not overwrite diagnostics or
        // history with a duplicate no-change attempt.
        syncActivity = null;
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
      const ledger = formatLedger(result.requests.ledger ?? []);
      setDiagnostics(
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
        (result.tagRefreshWarning ? `${result.tagRefreshWarning} ` : '') +
        (pull.watermarkCheck?.checked
          ? `Delete/restore operation check: watermark ${pull.watermarkCheck.watermark}. `
          : result.postPushWatermark?.scheduled
            ? 'Delete/restore acknowledgement continuing in background. '
            : pull.deferredWatermarkCheck
              ? 'Delete/restore operation check deferred to a later clean sync. ' : '') +
        (pull.warning ? `${pull.warning} ` : '') +
        `Applied delete/restore operation ${session.status().appliedOp}.`,
      );
      recordSyncHistory({
        trigger, outcome: result.pendingOperations?.length || result.tagRefreshWarning ? 'held' : 'synced', totalMs: result.durationMs,
        pushed: result.pushed, fetched: pull.metrics.fetched,
        held: result.held.length, conflicts: result.conflicts.length,
        ledger: summarizeLedger(result.requests.ledger ?? []),
      });
      if (!settings.deviceName && session.status().ownName) {
        settings = normalizeSettings({ ...settings, deviceName: session.status().ownName });
      }
      retryAttempt = 0;
      syncActivity = null; // pill re-derives from current state
      persist();
      if (session.status().tagRefreshPending) {
        void session.whenTagsRefreshed().then((tagResult) => {
          if (tagResult?.warning) {
            setDiagnostics(`${lastMetrics} ${tagResult.warning} It will retry on the next sync.`);
          }
          persist(); render();
        });
      }
      if (session.status().ackPending) {
        // Background acknowledgement landed after this sync
        // reported: persist the cleared debt/appliedOp and show
        // it. If the app closes first, the persisted debt is
        // repaid by a later clean sync.
        void session.whenAcknowledged().then(() => { persist(); render(); });
      }
      void mirrorInBackground();
    } catch (error) {
      setDiagnostics(failureDiagnostics('Last sync', error, started));
      recordSyncHistory({
        trigger, outcome: 'failed',
        totalMs: error?.syncDiagnostics?.durationMs ?? Math.round(performance.now() - started),
        pushed: 0, fetched: 0,
        held: error?.syncDiagnostics?.held?.length ?? 0,
        conflicts: error?.syncDiagnostics?.conflicts?.length ?? 0,
        ledger: summarizeLedger(error?.syncDiagnostics?.requests?.ledger ?? []),
        failure: failureSummary(error),
      });
      scheduleRetry(error);
      persist();
    } finally {
      const settled = finishSyncAttempt(generation);
      if (settled && !queuedResolvePage && !queuedSyncTrigger
        && !syncActivity && settings.autoSync && isSignedIn() && navigator.onLine
        && shouldScheduleAutoSync(session.reviewState())) {
        clearTimeout(syncTimer);
        syncTimer = setTimeout(
          () => { void syncNow({ trigger: 'auto' }); },
          settings.syncDebounceSeconds * 1000,
        );
      }
      render();
      if (settled) drainQueuedOperation();
    }
  }

  async function pushSelected(pageOverride = null) {
    const page = pageOverride ?? currentEditedPage();
    if (!page) return;
    session.setLocal(page);
    persist();
    if (syncing || quarantineResolving) {
      queuedSyncTrigger = 'manual';
      render();
      return;
    }
    clearRetryTimers();
    clearTimeout(syncTimer);
    const generation = beginSyncAttempt();
    const started = performance.now();
    try {
      const result = (await guardedOperationRun(() => session.pushPage(page))).value;
      const pt = result.timings ?? {};
      setDiagnostics(
        `Last page Push: ${result.durationMs} ms (layout ${pt.layoutMs ?? 0}, active ${pt.activeMs ?? 0} ∥ review ${pt.reviewMs ?? 0} (${result.reviewReason ?? 'fresh-review-read'}), write ${pt.writeMs ?? 0}, finish ${pt.finishMs ?? 0}); status ${result.status}; ` +
        `Graph requests ${result.requests?.graphRequests ?? 'n/a'}; ` +
        `Ledger: ${formatLedger(result.requests?.ledger ?? [])}. ` +
        `applied operation ${result.appliedOp}.${result.warning ? `\n${result.warning}` : ''}`,
      );
      // Explicit Push/Delete/Restore is a sync attempt too: it
      // belongs in Recent syncs with its ledger, not only in the
      // latest Diagnostics text the next sync overwrites.
      recordSyncHistory({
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
      if (!settings.deviceName && result.ownName) {
        settings = normalizeSettings({ ...settings, deviceName: result.ownName });
      }
      retryAttempt = 0;
      syncActivity = null;
      void mirrorInBackground();
    } catch (error) {
      setDiagnostics(failureDiagnostics('Last page Push', error, started));
      recordSyncHistory({
        trigger: 'manual', outcome: 'failed',
        totalMs: error?.syncDiagnostics?.durationMs ?? Math.round(performance.now() - started),
        pushed: 0, fetched: 0,
        held: error?.syncDiagnostics?.held?.length ?? 0,
        conflicts: error?.syncDiagnostics?.conflicts?.length ?? 0,
        ledger: summarizeLedger(error?.syncDiagnostics?.requests?.ledger ?? []),
        failure: failureSummary(error),
      });
      scheduleRetry(error);
    } finally {
      const settled = finishSyncAttempt(generation);
      persist();
      render();
      if (settled) drainQueuedOperation();
    }
  }

  el['focused-back'].addEventListener('click', () => {
    focusedPageId = null;
    render();
  });
  el['user-menu-button'].addEventListener('click', (event) => {
    event.stopPropagation();
    userMenuOpen = !userMenuOpen;
    renderViewChrome();
  });
  el['user-menu'].addEventListener('click', (event) => event.stopPropagation());
  document.querySelector('.user-menu-wrap').addEventListener('focusout', (event) => {
    if (!userMenuOpen || event.currentTarget.contains(event.relatedTarget)) return;
    userMenuOpen = false;
    renderViewChrome();
  });
  document.addEventListener('click', (event) => {
    if (!userMenuOpen || event.target.closest?.('.user-menu-wrap')) return;
    userMenuOpen = false;
    renderViewChrome();
  });
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || !userMenuOpen) return;
    userMenuOpen = false;
    renderViewChrome();
    el['user-menu-button'].focus();
  });
  el['open-settings'].addEventListener('click', () => {
    activeView = 'settings';
    userMenuOpen = false;
    // Signature-stable, so this is cheap; it guarantees the
    // left tabs exist even if an earlier full render stopped
    // before Settings, instead of showing offset content with
    // an empty rail. Still independent of sync state.
    renderSettings();
    document.querySelector(`#settings-tab-${activeSection}`)?.focus();
  });
  el['close-settings'].addEventListener('click', () => {
    activeView = 'home';
    renderViewChrome();
    el['user-menu-button'].focus();
  });

  el['page-select'].addEventListener('change', () => {
    selectedId = el['page-select'].value || null;
    persist();
    render();
  });
  el['new-page'].addEventListener('click', () => {
    const page = session.createLocalPage({ id: newPageId(), title: '', lines: [''] });
    selectedId = page.id;
    persist();
    render();
    el['page-title'].focus();
  });
  el['page-title'].addEventListener('input', scheduleSave);
  el['page-text'].addEventListener('input', scheduleSave);
  el['page-icon'].addEventListener('input', scheduleSave);
  el['page-parent'].addEventListener('change', scheduleSave);
  el['page-order'].addEventListener('input', scheduleSave);
  el['page-date'].addEventListener('change', scheduleSave);
  el['page-reminder'].addEventListener('change', scheduleSave);
  el['page-tags'].addEventListener('change', scheduleSave);
  el['save-local'].addEventListener('click', () => saveLocal({ schedule: false }));
  el['push-page'].addEventListener('click', () => { void pushSelected(); });
  el['sync-now'].addEventListener('click', () => { void syncNow(); });
  el['delete-page'].addEventListener('click', () => {
    const page = currentEditedPage();
    if (!page) return;
    if (page.deleted) session.setLocal({ ...page, deleted: false });
    else session.deletePage(page); // default: children to grandparent/root, never cascade
    persist();
    render();
    if (isSignedIn()) void pushSelected();
  });

  async function resolve(page) {
    if (!page) return;
    if (syncing || quarantineResolving) {
      // Preserve the explicit final choice and run it as the
      // next single-flight operation. Live overlap let an auto
      // sync fail after resolution succeeded and overwrite the
      // terminal status with Syncing/retrying.
      queuedResolvePage = page;
      render();
      return;
    }
    clearRetryTimers();
    clearTimeout(syncTimer);
    const generation = beginSyncAttempt();
    const started = performance.now();
    try {
      const result = (await guardedOperationRun(() => session.resolvePage(page))).value;
      setDiagnostics(
        `Conflict resolution: ${result.durationMs} ms; status ${result.status}; ` +
        `Graph requests ${result.requests?.graphRequests ?? 'n/a'}; ` +
        `Ledger: ${formatLedger(result.requests?.ledger ?? [])}.`,
      );
      recordSyncHistory({
        trigger: 'manual',
        outcome: ['pending-operation', 'held', 'conflict'].includes(result.status) ? 'held' : 'synced',
        totalMs: result.durationMs,
        pushed: (['conflict', 'pending-operation', 'held'].includes(result.status) ? 0 : 1)
          + (result.reparented ?? 0), fetched: 0,
        held: session.reviewState().held.length,
        conflicts: result.status === 'conflict' ? 1 : 0,
        ledger: summarizeLedger(result.requests?.ledger ?? []),
      });
      retryAttempt = 0;
      syncActivity = null;
      void mirrorInBackground();
    } catch (error) {
      setDiagnostics(failureDiagnostics('Conflict resolution', error, started));
      recordSyncHistory({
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
      scheduleRetry(error, () => resolve(page));
    } finally {
      const settled = finishSyncAttempt(generation);
      persist();
      render();
      if (settled) drainQueuedOperation();
    }
  }
  el['conflict-mine'].addEventListener('click', () => {
    const page = currentEditedPage();
    const conflict = page && session.conflictFor(page.id);
    if (conflict?.reason === 'tag-deleted') {
      const deletedIds = new Set(conflict.conflicts.map((item) => item.tagId));
      session.setLocal({
        ...page, tags: page.tags.filter((id) => !deletedIds.has(id)),
      });
      persist();
      void syncNow();
      return;
    }
    if (conflict && ['parent-cycle', 'missing-parent', 'deleted-parent'].includes(conflict.reason)) {
      el['page-parent'].value = '';
      session.setLocal({ ...page, parentId: null });
      persist();
      void syncNow();
      return;
    }
    void resolve(page);
  });
  el['conflict-cloud-use'].addEventListener('click', () => {
    const page = selectedPage();
    const conflict = page && session.conflictFor(page.id);
    if (conflict?.remote) void resolve(conflict.remote);
  });
  el['conflict-accept-delete'].addEventListener('click', () => {
    const page = currentEditedPage();
    if (page) void resolve({ ...page, deleted: true });
  });

  function renderDevices(result) {
    lastDevices = result;
    cards = result.cards;
    const previous = el['device-list'].value;
    el['device-list'].replaceChildren(...cards.map((card) => {
      const option = document.createElement('option');
      option.value = card.deviceId;
      option.textContent = `${card.name}${card.deviceId === deviceId ? ' (this device)' : ''} — ${card.active ? 'active' : 'deactivated'} — applied op ${card.appliedOp}`;
      return option;
    }));
    el['device-list'].value = cards.some((card) => card.deviceId === previous) ? previous : deviceId;
    el['devices-status'].textContent = [
      ...cards.map((card) => `${card.name}${card.deviceId === deviceId ? ' (this device)' : ''}: ${card.active ? 'active' : 'deactivated'}, applied op ${card.appliedOp}, last sync ${card.lastSyncAt ?? 'not recorded'}`),
      `Delete/restore log: ${result.operations.length ? result.operations.map((op) => `#${op.seq}${op.type ? ` ${op.type}` : ''}`).join(', ') : 'empty'}`,
      `Latest snapshot: ${result.snapshots.length ? `through operation ${result.snapshots.at(-1).snapshot.throughSeq}` : 'none'}`,
    ].join('\n');
    if (!settings.deviceName && result.ownName) {
      settings = normalizeSettings({ ...settings, deviceName: result.ownName });
      persist();
    }
    render();
    return result;
  }
  async function refreshDevices() {
    return renderDevices(await session.refreshDevices());
  }
  async function settingsAction(label, action) {
    if (syncing || quarantineResolving) {
      el['devices-status'].textContent = `${label} queued: it will run when the current sync finishes.`;
      queuedExplicitOperations.push(() => settingsAction(label, action));
      return null;
    }
    clearTimeout(syncTimer);
    const generation = beginSyncAttempt({ background: true });
    const started = performance.now();
    try { return (await guardedOperationRun(action)).value; } catch (error) {
      el['devices-status'].textContent = failureDiagnostics(label, error, started);
      setDiagnostics(failureDiagnostics(label, error, started));
      scheduleRetry(error, null, { allowRetry: false });
      return null;
    } finally {
      const settled = finishSyncAttempt(generation);
      persist();
      render();
      if (settled) drainQueuedOperation();
    }
  }
  el['refresh-devices'].addEventListener('click', () => {
    void settingsAction('Refresh devices', refreshDevices);
  });
  // Snapshot/cleanup buttons live in the OneDrive panel, so
  // their running/success/failure status is written to that
  // panel's own status line (never only to the hidden Device
  // panel), with the actual ledger in Diagnostics and an entry
  // in Recent syncs. A press while syncing or signed out says
  // so visibly instead of silently doing nothing.
  async function lifecycleAction(label, operation, action, describeResult, counts, options = {}) {
    const { statusId = 'snapshot-status', trigger = 'manual', onSettled = null } = options;
    const setStatus = (text) => {
      if (statusId === 'automation-status') automationLiveStatus = text;
      el[statusId].textContent = text;
    };
    if (syncing || quarantineResolving) {
      setStatus( `${label} queued: it will run when the current sync finishes.`);
      queuedExplicitOperations.push(() => lifecycleAction(label, operation, action, describeResult, counts, options));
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
    clearTimeout(syncTimer);
    const generation = beginSyncAttempt({ background: true });
    const started = performance.now();
    setStatus(`${label} running…`);
    render();
    try {
      const result = (await guardedOperationRun(action)).value;
      const held = ['blocked', 'partial'].includes(result.status);
      const outcomeText = describeResult(result);
      setStatus(outcomeText);
      setDiagnostics(
        `${label}: ${outcomeText.split('\n')[0]} ${result.durationMs} ms; ` +
        `Graph requests ${result.requests?.graphRequests ?? 'n/a'}; ` +
        `Ledger: ${formatLedger(result.requests?.ledger ?? [])}.`,
      );
      const { writes, reads } = counts(result);
      recordSyncHistory({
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
      setDiagnostics(failureDiagnostics(label, error, started));
      recordSyncHistory({
        operation, writes: 0, reads: 0,
        trigger, outcome: 'failed',
        totalMs: error?.syncDiagnostics?.durationMs ?? Math.round(performance.now() - started),
        pushed: 0, fetched: 0,
        held: session.heldCount?.() ?? 0,
        conflicts: session.reviewState().conflicts.length,
        ledger: summarizeLedger(error?.syncDiagnostics?.requests?.ledger ?? []),
        failure: failureSummary(error),
      });
      scheduleRetry(error, null, { allowRetry: false });
      onSettled?.(null, error);
      return null;
    } finally {
      const settled = finishSyncAttempt(generation);
      persist();
      render();
      if (settled) drainQueuedOperation();
    }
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
        if (lastDevices) {
          renderDevices({
            ...lastDevices,
            operations: lastDevices.operations.filter((op) => result.remainingSeqs.includes(op.seq)),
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
    isEnabled: () => settings.weeklySnapshot,
    isSignedIn,
    isOnline: () => navigator.onLine,
    getState: () => automationState,
    setState: (state) => { automationState = state; },
    describeResult: describeAutomation,
    execute: async ({ dueAt, force }) => {
      const outcome = await session.runAutomation({
        dueAt,
        forceSnapshot: force,
        weeklySnapshot: settings.weeklySnapshot,
        cleanupAfterSnapshot: settings.cleanupAfterSnapshot,
        snapshotRetention: settings.snapshotRetention,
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
      automationLiveStatus = '';
      persist();
      render();
    },
  });
  const runAutomation = (options) => automation.run(options);
  const scheduleAutomationTimer = () => automation.schedule();

  async function setSelectedActive(active) {
    const card = cards.find((item) => item.deviceId === el['device-list'].value);
    if (!card) throw new Error('Refresh devices and select one first.');
    const verb = active ? 'Reactivate' : 'Deactivate';
    if (!globalThis.confirm(`${verb} ${card.name}?`)) return;
    const updated = await session.setDeviceActive(card.deviceId, active);
    await refreshDevices();
    el['devices-status'].textContent = `${updated.name} is now ${updated.active ? 'active' : 'deactivated'}.`;
  }
  el.deactivate.addEventListener('click', () => { void settingsAction('Deactivate', () => setSelectedActive(false)); });
  el.reactivate.addEventListener('click', () => { void settingsAction('Reactivate', () => setSelectedActive(true)); });
  el['device-list'].addEventListener('change', render);

  // Every tag definition operation reports its actual ledger in
  // Diagnostics and Recent syncs (trigger 'tag'), with the budget
  // it was held to. Blocked/conflict/partial outcomes record as
  // 'held', never as a silent success.
  async function tagAction(label, budget, action, describeResult, counts = () => ({ writes: 1, reads: 0 })) {
    if (syncing || quarantineResolving) {
      el['tags-status'].textContent = `Tag ${label} queued: it will run when the current sync finishes.`;
      queuedExplicitOperations.push(() => tagAction(label, budget, action, describeResult, counts));
      return null;
    }
    if (!isSignedIn()) {
      el['tags-status'].textContent = `Tag ${label} not started: sign in with Microsoft first.`;
      return null;
    }
    clearTimeout(syncTimer);
    const generation = beginSyncAttempt({ background: true });
    const started = performance.now();
    try {
      const result = (await guardedOperationRun(action)).value;
      const held = ['blocked', 'conflict', 'partial'].includes(result.status);
      setDiagnostics(
        `Tag ${label}: status ${result.status}; ${result.durationMs} ms; ` +
        `Graph requests ${result.requests?.graphRequests ?? 'n/a'}; ` +
        `Ledger: ${formatLedger(result.requests?.ledger ?? [])}. Budget: ${budget}.`,
      );
      const tagCounts = label === 'refresh'
        ? { writes: 0, reads: result.fetched ?? 0 }
        : held ? { writes: 0, reads: result.fetched ?? 0 } : counts(result);
      recordSyncHistory({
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
      setDiagnostics(failureDiagnostics(`Tag ${label}`, error, started));
      recordSyncHistory({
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
      scheduleRetry(error, null, { allowRetry: false });
      return null;
    } finally {
      const settled = finishSyncAttempt(generation);
      persist();
      render();
      if (settled) drainQueuedOperation();
    }
  }
  el['tag-select'].addEventListener('change', () => {
    selectedTagId = el['tag-select'].value || null;
    blockedTagId = null;
    render();
  });
  el['tag-refresh'].addEventListener('click', () => {
    void tagAction(
      'refresh',
      '1 tags-index + 1 content read per changed/new definition; warm no-change refresh is 1',
      () => session.tags.refresh(),
      (result) => `Tags refreshed: fetched ${result.fetched}, unchanged ${result.unchanged}, removed ${result.removed}. ` +
        (result.held.length ? `${result.held.length} held assignment(s) below. ` : '') +
        (result.unknownIds.length
          ? `Unknown tag id(s) preserved on pages: ${result.unknownIds.join(', ')}.`
          : 'No unknown tag ids.'),
    );
  });
  function duplicateTagName(name, exceptId = null) {
    return session.listTags().some((tag) => !tag.deleted && tag.id !== exceptId
      && tag.name.toLocaleLowerCase() === name.toLocaleLowerCase());
  }
  el['tag-name'].addEventListener('input', () => el['tag-name'].removeAttribute('aria-invalid'));
  el['tag-create'].addEventListener('click', () => {
    const name = el['tag-name'].value.trim();
    if (!name || duplicateTagName(name)) {
      el['tag-name'].setAttribute('aria-invalid', 'true');
      el['tags-status'].textContent = !name
        ? 'Type a tag name first. Nothing was created.'
        : `A tag named "${name}" already exists in the loaded list. Select it instead of creating a duplicate.`;
      el['tag-name'].focus();
      return;
    }
    el['tag-name'].removeAttribute('aria-invalid');
    void tagAction(
      'create',
      'device-active-stat + tag-write-put (small create-only PUT)',
      () => session.tags.createTag({
        id: `tag-${globalThis.crypto.randomUUID()}`,
        name,
        icon: el['tag-icon'].value.trim() || null,
        color: el['tag-color'].value.trim() || null,
      }),
      (result) => {
        if (result.status === 'created') {
          selectedTagId = result.tag.id;
          filledTagId = undefined;
          return `Tag "${result.tag.name}" created with stable id ${result.tag.id}. Assign it from Home checkboxes.`;
        }
        return 'That tag id already exists in the cloud; the cloud definition was loaded and nothing was overwritten.';
      },
    );
  });
  el['tag-save'].addEventListener('click', () => {
    if (!selectedTagId) return;
    const name = el['tag-name'].value.trim();
    if (!name || duplicateTagName(name, selectedTagId)) {
      el['tag-name'].setAttribute('aria-invalid', 'true');
      el['tags-status'].textContent = !name
        ? 'Tag name cannot be empty. Nothing was written.'
        : `Another loaded tag is already named "${name}". Nothing was written.`;
      el['tag-name'].focus();
      return;
    }
    el['tag-name'].removeAttribute('aria-invalid');
    void tagAction(
      'edit',
      'warm device-active-stat + tag-write-put (2); rename writes no page files',
      () => session.tags.updateTag(selectedTagId, {
        name,
        icon: el['tag-icon'].value.trim() || null,
        color: el['tag-color'].value.trim() || null,
        deleted: false,
      }),
      (result) => result.status === 'conflict'
        ? 'Tag edit conflict: the cloud definition changed too. Nothing was overwritten; choose below.'
        : `Tag "${result.tag.name}" saved (${result.status}). Pages keep the same tag id; no page was rewritten.`,
    );
  });
  el['tag-delete'].addEventListener('click', () => {
    if (!selectedTagId) return;
    void tagAction(
      'delete',
      'blocked while assigned: 0 requests; unassigned: device-active-stat + tag-write-put tombstone (2)',
      () => session.tags.deleteTag(selectedTagId),
      (result) => {
        if (result.status === 'blocked') {
          blockedTagId = selectedTagId;
          return `Delete blocked: this tag is still assigned to ${result.count} page(s). ` +
            'Assignments are preserved exactly as stored. Unassign it on Home, or use the explicit "Unassign all, then delete" choice.';
        }
        blockedTagId = null;
        return result.status === 'conflict'
          ? 'Delete held: the cloud definition was edited concurrently. Nothing was deleted; choose below.'
          : `Tag "${result.tag.name}" deleted (tombstone kept for concurrent assignments).`;
      },
    );
  });
  el['tag-unassign-delete'].addEventListener('click', () => {
    if (!selectedTagId) return;
    if (!globalThis.confirm('Unassign this tag from every page, then delete the definition? Each page is an ordinary conditional page write.')) return;
    void tagAction(
      'unassign-all delete',
      'Pull with active guard overlapped + bounded-parallel page PUTs + tombstone PUT (no resolve after reload)',
      () => session.tags.deleteTag(selectedTagId, { unassignAll: true }),
      (result) => {
        if (result.status === 'partial') {
          return `Unassign hit a page conflict; ${result.unassigned.length} page(s) unassigned. The tag definition was not deleted.`;
        }
        blockedTagId = null;
        return `Tag unassigned from ${result.unassigned?.length ?? 0} page(s), then deleted.`;
      },
      (result) => ({ writes: (result.unassigned?.length ?? 0) + 1, reads: 0 }),
    );
  });
  el['tag-held'].addEventListener('click', (event) => {
    const button = event.target.closest('[data-tag-held-action]');
    if (!button) return;
    const { tagHeldAction, tagId } = button.dataset;
    if (tagHeldAction === 'restore') {
      void tagAction(
        'restore',
        'device-active-stat + tag-write-put (2)',
        () => session.tags.restoreTag(tagId),
        (result) => `Tag "${result.tag.name}" restored; assignments are live again.`,
      );
    } else {
      void tagAction(
        'unassign held',
        'Pull + 1 conditional page PUT per assigned page; definition stays deleted',
        () => session.tags.unassignHeld(tagId),
        (result) => result.status === 'partial'
          ? `Unassign stopped at a page conflict after ${result.unassigned.length} page(s); the rest stay held and preserved.`
          : `Tag unassigned from ${result.unassigned.length} page(s); definition stays deleted.`,
        (result) => ({ writes: result.unassigned.length, reads: 0 }),
      );
    }
  });
  el['tag-conflict-mine'].addEventListener('click', () => {
    const conflict = session.tags.conflicts()[0];
    if (!conflict) return;
    void tagAction(
      'conflict resolution',
      'device-active-stat + conditional tag-write-put (2)',
      () => session.tags.resolveConflict(conflict.id, 'mine'),
      (result) => `Your tag definition "${result.tag.name}" is now final.`,
    );
  });
  el['tag-conflict-cloud'].addEventListener('click', () => {
    const conflict = session.tags.conflicts()[0];
    if (!conflict) return;
    void tagAction(
      'conflict resolution',
      'adopt reviewed cloud definition: 0 requests',
      () => session.tags.resolveConflict(conflict.id, 'cloud'),
      (result) => `Cloud tag definition "${result.tag.name}" adopted; your conflicting edit was discarded by your choice.`,
      () => ({ writes: 0, reads: 0 }),
    );
  });

  el['device-name'].addEventListener('input', () => {
    settings = normalizeSettings({ ...settings, deviceName: el['device-name'].value });
    persist();
    renderSettings();
  });
  el['auto-sync'].addEventListener('change', () => {
    settings = normalizeSettings({ ...settings, autoSync: el['auto-sync'].checked });
    if (!settings.autoSync) {
      clearTimeout(syncTimer);
      clearRetryTimers();
      if (syncActivity?.kind === 'retrying') syncActivity = { kind: 'failed' };
    }
    persist();
    render();
  });
  el['sync-debounce'].addEventListener('change', () => {
    settings = normalizeSettings({
      ...settings,
      syncDebounceSeconds: Number(el['sync-debounce'].value),
      syncDebounceExplicit: true,
    });
    persist();
    render();
  });
  el['mirror-after-sync'].addEventListener('change', () => {
    settings = normalizeSettings({ ...settings, mirrorAfterSync: el['mirror-after-sync'].checked });
    persist();
    render();
  });
  el['weekly-snapshot'].addEventListener('change', () => {
    settings = normalizeSettings({ ...settings, weeklySnapshot: el['weekly-snapshot'].checked });
    persist();
    render();
    scheduleAutomationTimer();
  });
  el['cleanup-after-snapshot'].addEventListener('change', () => {
    settings = normalizeSettings({
      ...settings, cleanupAfterSnapshot: el['cleanup-after-snapshot'].checked,
    });
    persist();
    render();
  });
  el['snapshot-retention'].addEventListener('change', () => {
    settings = normalizeSettings({
      ...settings, snapshotRetention: el['snapshot-retention'].checked,
    });
    persist();
    render();
  });
  el['automation-run'].addEventListener('click', () => {
    void runAutomation({ force: true, trigger: 'manual' });
  });

  el['dropbox-status'].textContent = dropboxAuth.configured
    ? dropboxAuth.isSignedIn()
      ? 'Dropbox mirror connected. It runs in the background after OneDrive sync.'
      : 'Dropbox mirror is ready to connect.'
    : 'Dropbox mirror code is prepared, but setup is not finished: register a scoped App-folder Dropbox app, add redirect https://hshabaka.github.io/PIXIE/dropbox-redirect.html, enable files.metadata.read, files.metadata.write, files.content.read, and files.content.write, then provide the public app key. No app secret is needed.';
  // Quarantine resolution is serialized against sync and mirror
  // in this tab (queued until both settle) and against every
  // operation in other tabs (operation lock, gate-free because
  // this explicit choice is what the gate waits for). The
  // quarantine is re-read inside the lock: a stale banner click
  // after another tab resolved or the account changed again
  // aborts instead of rewriting old state. Persist is frozen
  // before any erase so a late completion cannot resurrect it.
  async function resolveQuarantine(choice, captured) {
    let reloading = false;
    try {
      await guardedOperation.runLocked(async () => {
        const current = accountBinding.quarantineFor(captured.provider);
        if (!current || current.seenId !== captured.seenId) {
          throw Object.assign(new Error(
            'The account choice changed in another tab. Review the current banner and choose again; nothing was changed.',
          ), { code: 'account-choice-stale' });
        }
        if (choice === 'return') {
          accountBinding.returnToPreviousAccount(captured.provider);
          if (captured.provider === 'dropbox') {
            dropboxAuth.signOut();
            el['dropbox-status'].textContent = 'Disconnected the different Dropbox account. Reconnect the previous account to resume the mirror.';
            return;
          }
          persistFrozen = true;
          auth?.signOut();
          store.clearCachedLayout?.();
          reloading = true;
          location.reload();
          return;
        }
        if (captured.provider === 'dropbox') {
          if (!accountBinding.probeStorage()) {
            throw Object.assign(new Error(
              'Account binding could not be saved on this device; nothing was changed.',
            ), { code: 'account-binding-storage-failed' });
          }
          const previousMirrorState = mirrorState;
          mirrorState = { entries: {} };
          if (!persist()) {
            mirrorState = previousMirrorState;
            throw Object.assign(new Error(
              'Mirror state could not be reset on this device; nothing was changed.',
            ), { code: 'local-state-persist-failed' });
          }
          try {
            accountBinding.continueWithNewAccount(captured.provider, captured.seenId);
          } catch (error) {
            mirrorState = previousMirrorState;
            persist();
            throw error;
          }
          el['dropbox-status'].textContent = 'Dropbox account switched by your choice; mirror state reset.';
          return;
        }
        // New Microsoft account: prove the binding can move,
        // freeze persist, erase old local state/device identity,
        // then move the binding and disconnect Dropbox so the new
        // account never mirrors into the old account's backup
        // without a fresh explicit connection.
        if (!accountBinding.probeStorage()) {
          throw Object.assign(new Error(
            'Account binding could not be saved on this device; nothing was erased.',
          ), { code: 'account-binding-storage-failed' });
        }
        clearTimeout(syncTimer);
        clearTimeout(saveTimer);
        clearRetryTimers();
        queuedSyncTrigger = null;
        queuedResolvePage = null;
        queuedExplicitOperations.length = 0;
        persistFrozen = true;
        localStorage.removeItem(APP_KEY);
        localStorage.removeItem(`${APP_KEY}.backup`);
        localStorage.removeItem(DEVICE_KEY);
        localState.reset();
        accountBinding.continueWithNewAccount(captured.provider, captured.seenId);
        try { accountBinding.clearProvider('dropbox'); } catch { /* signed out below; a different Dropbox account will quarantine */ }
        store.clearCachedLayout?.();
        dropboxAuth.signOut();
        reloading = true;
        location.reload();
      });
    } catch (error) {
      setDiagnostics(`Account choice failed; nothing was silently changed.\n${describe(error)}`);
      el['dropbox-status'].textContent = describe(error);
    } finally {
      if (!reloading) {
        quarantineResolving = false;
        render();
        drainQueuedOperation();
        scheduleAutomationTimer();
      }
    }
  }
  function requestQuarantineResolution(choice) {
    const quarantine = accountBinding.quarantine();
    if (!quarantine || quarantineResolving) return;
    if (choice === 'continue' && !globalThis.confirm(quarantine.provider === 'dropbox'
      ? 'Continue with the new Dropbox account? The old mirror state on this device will be erased. OneDrive pages are untouched.'
      : 'Continue with the new Microsoft account? The old local PIXIE state on this device will be erased and the new account loaded. Cloud files of both accounts are untouched.')) return;
    quarantineResolving = true;
    render();
    const run = () => resolveQuarantine(choice, quarantine);
    if (syncing || mirrorRunning) {
      queuedQuarantineResolution = run;
      el['dropbox-status'].textContent = 'Account choice queued: it will apply when the current sync/mirror finishes.';
    } else {
      void run();
    }
  }
  el['account-continue-new']?.addEventListener('click', () => {
    requestQuarantineResolution('continue');
  });
  el['account-return-previous']?.addEventListener('click', () => {
    requestQuarantineResolution('return');
  });
  el['dropbox-connect'].addEventListener('click', async () => {
    try { location.assign(await dropboxAuth.beginSignIn()); }
    catch (error) { el['dropbox-status'].textContent = describe(error); }
  });
  el['dropbox-mirror'].addEventListener('click', () => { void mirrorInBackground({ explicit: true }); });
  el['dropbox-sign-out'].addEventListener('click', () => {
    dropboxAuth.signOut();
    // Mirror revision pairs stay bound to their account: a
    // different account quarantines instead of inheriting them,
    // and reconnecting the same account resumes unchanged.
    persist();
    el['dropbox-status'].textContent = 'Dropbox disconnected on this device. OneDrive pages are untouched.';
    render();
  });

  globalThis.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    installPrompt = event;
    el.install.hidden = false;
  });
  el.install.addEventListener('click', async () => {
    if (!installPrompt) return;
    await installPrompt.prompt();
    installPrompt = null;
    el.install.hidden = true;
  });
  globalThis.addEventListener('online', () => {
    clearRetryTimers();
    retryAttempt = 0;
    // Auto sync off means manual only: returning online never
    // uploads pending work by itself.
    scheduleAutomationTimer();
    if (isSignedIn() && settings.autoSync) {
      void syncNow({ trigger: 'online' });
    } else {
      syncActivity = null;
      render();
    }
  });
  globalThis.addEventListener('offline', () => {
    clearTimeout(syncTimer);
    clearRetryTimers();
    syncActivity = { kind: 'offline' };
    persist();
    render();
  });
  // Explicit app update: check the service worker, activate a
  // waiting worker, then reload once. Local edits, conflicts,
  // and the session live in local storage and are persisted
  // before any reload; no user data or cache of it is cleared.
  let swRegistration = null;
  let updateReloading = false;
  function setUpdateStatus(text) {
    updateStatus = text;
    setText(el['update-status'], text);
  }
  function reloadForUpdate() {
    if (updateReloading) return;
    try {
      const last = Number(sessionStorage.getItem('pixie.update-reload') ?? 0);
      if (Date.now() - last < 10000) return;
      sessionStorage.setItem('pixie.update-reload', String(Date.now()));
    } catch { /* reload once below regardless */ }
    updateReloading = true;
    persist();
    location.reload();
  }
  async function checkForAppUpdate() {
    persist();
    if (!('serviceWorker' in navigator)) {
      setUpdateStatus(`Version ${APP_VERSION}. Reloading…`);
      reloadForUpdate();
      return;
    }
    setUpdateStatus('Checking for updates…');
    try {
      swRegistration ??= await navigator.serviceWorker.register('./service-worker.js', { updateViaCache: 'none' });
      await swRegistration.update();
      const worker = swRegistration.waiting ?? swRegistration.installing;
      if (worker) {
        setUpdateStatus('Update found. Activating…');
        const activate = () => worker.postMessage({ type: 'SKIP_WAITING' });
        if (worker.state === 'installed') activate();
        else worker.addEventListener('statechange', () => {
          if (worker.state === 'installed') activate();
        });
        return;
      }
      // No waiting worker only proves this browser found no newer
      // shell; it does not prove the deployment itself is current.
      // Ask the server for its version, bypassing this shell cache,
      // and report exactly what it serves instead of claiming
      // "current" during a deployment lag.
      let serverVersion = null;
      try {
        const response = await fetch(
          `./app/app-version.mjs?pixie-update-check=${Date.now()}`,
          { cache: 'no-store' },
        );
        if (response.ok) {
          serverVersion = /APP_VERSION = '([^']+)'/.exec(await response.text())?.[1] ?? null;
        }
      } catch { /* reported below as unverified */ }
      if (serverVersion && serverVersion !== APP_VERSION) {
        setUpdateStatus(`Server has Version ${serverVersion}. Reloading to activate it…`);
      } else if (serverVersion) {
        setUpdateStatus(`Server still serves Version ${serverVersion}; no newer shell found yet. Reloading…`);
      } else {
        setUpdateStatus(`Could not verify the server version; this device has Version ${APP_VERSION}. Reloading…`);
      }
      reloadForUpdate();
    } catch (error) {
      setUpdateStatus(`Update check failed. ${describe(error)}`);
    }
  }
  el['update-app'].addEventListener('click', () => { void checkForAppUpdate(); });
  if ('serviceWorker' in navigator) {
    let hadController = Boolean(navigator.serviceWorker.controller);
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (hadController) reloadForUpdate();
      hadController = true;
    });
    navigator.serviceWorker.register('./service-worker.js', { updateViaCache: 'none' })
      .then((registration) => {
        swRegistration = registration;
        registration.addEventListener('updatefound', () => {
          const worker = registration.installing;
          worker?.addEventListener('statechange', () => {
            if (worker.state === 'installed' && navigator.serviceWorker.controller) {
              setUpdateStatus('Update available. Use Check for updates.');
            }
          });
        });
        return registration.update();
      })
      .catch((error) => {
        setDiagnostics(`Offline app shell could not register.\n${describe(error)}`);
      });
  }
  // Cross-tab local state: another tab's persist reloads here
  // (dirty pages in this tab preserved on top), instead of this
  // tab's next persist clobbering it. An externally erased blob
  // means an account switch in another tab: freeze persist and
  // reload into the new binding rather than resurrect old state.
  let pendingExternalState = null;
  let externalStateTimer = null;
  function applyExternalState() {
    if (!pendingExternalState) return;
    if (syncing || mirrorRunning || quarantineResolving) {
      clearTimeout(externalStateTimer);
      externalStateTimer = setTimeout(applyExternalState, 500);
      return;
    }
    const envelope = pendingExternalState;
    pendingExternalState = null;
    if (localState.adoptExternal(envelope)) {
      applyState(envelope.state, { preserveDirtyPages: true });
      render();
      scheduleAutomationTimer();
    }
  }
  globalThis.addEventListener('storage', (event) => {
    if (event.key === ACCOUNT_BINDING_KEY) {
      render();
      return;
    }
    if (event.key !== APP_KEY) return;
    if (!event.newValue) {
      persistFrozen = true;
      location.reload();
      return;
    }
    try {
      const envelope = parseLocalStateEnvelope(event.newValue);
      if (!envelope || envelope.tabId === localState.tabId) return;
      pendingExternalState = envelope;
      applyExternalState();
    } catch { /* corrupt external blob: persist merge/backup path handles it */ }
  });
  globalThis.addEventListener('focus', scheduleAutomationTimer);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) scheduleAutomationTimer();
  });
  render();
  scheduleAutomationTimer();
  // Startup sync is automatic sync, named as such in history,
  // and Auto sync off suppresses it entirely (manual Sync now
  // remains available).
  if (isSignedIn() && navigator.onLine && settings.autoSync) {
    void syncNow({ trigger: 'startup' });
  }
  else if (isSignedIn() && !navigator.onLine) { syncActivity = { kind: 'offline' }; render(); }
  return { refresh: render, syncNow };
}
