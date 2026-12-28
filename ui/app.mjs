// PIXIE ui: composition of the Home outline, focused-page
// editor, user menu, and Settings surface. Home stays clean:
// outline rows only, editing inside the focused page or the
// selected-row edit bar. The top-right user icon opens
// connection state and Settings; Settings keeps tabs on the
// left and selected content on the right on mobile and laptop
// alike. Settings state comes from one persisted model.
// UI imports Features and ui components only. Data/Core ports,
// the account binding/gate, the guarded operation runner, and
// the app version are injected by the composition root
// (app/registry) through deps.
//
// Division: this file only builds the element map, the one
// mutable UI state object (S), the session, and the shared ctx,
// then installs one module per responsibility from ui/app/:
// persistence, status, settings-render, settings-tags-render,
// home-render, sync-operations, settings-actions,
// settings-device/deleted/automation/advanced-actions,
// tag-actions, tags-screen-actions, fields-drawer-actions,
// settings-events, quarantine, update. Each
// module registers
// its functions on ctx; cross-module calls go through ctx, so
// changing one responsibility touches one file.
import { normalizeSettings } from '../features/settings/settings-model.mjs';
import { ACCOUNT_BINDING_KEY } from '../features/account/account-binding.mjs';
import { createVersionedLocalState } from '../features/local-state/local-state.mjs';
import { createIcon } from './icons.mjs';
import { installPersistence } from './app/persistence.mjs';
import { installStatus } from './app/status.mjs';
import { installSettingsRender } from './app/settings-render.mjs';
import { installSettingsTagsRender } from './app/settings-tags-render.mjs';
import { installHomeRender } from './app/home-render.mjs';
import { installSyncOperations } from './app/sync-operations.mjs';
import { installSettingsActions } from './app/settings-actions.mjs';
import { installSettingsDeviceActions } from './app/settings-device-actions.mjs';
import { installSettingsDeletedActions } from './app/settings-deleted-actions.mjs';
import { installSettingsAutomationActions } from './app/settings-automation-actions.mjs';
import { installSettingsAdvancedActions } from './app/settings-advanced-actions.mjs';
import { installTagActions } from './app/tag-actions.mjs';
import { installSettingsEvents } from './app/settings-events.mjs';
import { installQuarantine } from './app/quarantine.mjs';
import { installUpdate } from './app/update.mjs';
import { installExternalState } from './app/external-state.mjs';
import { installTagsScreen } from './app/tags-screen-actions.mjs';
import { installFieldsDrawer } from './app/fields-drawer-actions.mjs';
import { installPageViewActions } from './app/page-view-actions.mjs';
import { installGraphActions } from './app/graph-actions.mjs';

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
    normalizeMirrorState, createMirror,
  } = deps;
  const APP_VERSION = deps.appVersion;
  const ids = [
    'sync-pill', 'install', 'sync-now', 'user-menu-button', 'user-menu',
    'user-icon-slot', 'user-connection-dot', 'menu-onedrive-status', 'menu-dropbox-status',
    'menu-device-status', 'menu-app-version', 'update-app', 'update-status',
    'settings-app-version', 'open-settings', 'home-view', 'settings-view',
    'close-settings', 'home-outline', 'focused-page-bar', 'focused-back', 'page-edit',
    'home-pages', 'home-tags', 'home-add', 'home-graph', 'graph-canvas',
    'graph-parent', 'graph-tag', 'graph-reference',
    'outliner-panel', 'outliner-panel-add', 'outliner-view', 'close-outliner',
    'outliner-add', 'outliner-tree', 'outliner-slot',
    'page-meta', 'page-body', 'page-children', 'page-date-group', 'page-fields', 'home-h',
    'focused-page-title', 'focused-editor', 'page-title', 'page-text',
    'page-date', 'page-reminder',
    'tag-select', 'tag-name', 'tag-icon', 'tag-color', 'tag-refresh',
    'tag-create', 'tag-save', 'tag-delete', 'tag-unassign-delete',
    'tags-status', 'tag-held', 'tag-conflict', 'tag-conflict-note',
    'tag-conflict-mine', 'tag-conflict-cloud',
    'open-tags', 'open-tags-icon', 'tags-view', 'close-tags', 'tags-new',
    'tags-list', 'tag-detail', 'tags-screen-status',
    'page-fields', 'close-fields', 'fields-drawer', 'fields-drawer-body',
    'fields-status',
    'page-state',
    'conflict-panel', 'conflict-h', 'conflict-note', 'conflict-local', 'conflict-cloud',
    'conflict-mine', 'conflict-cloud-use', 'conflict-accept-delete',
    'settings-list', 'account-status', 'account-pill', 'onedrive-pill',
    'device-pill', 'dropbox-pill', 'device-name', 'device-list',
    'refresh-devices', 'deactivate', 'reactivate', 'devices-status',
    'snapshot', 'cleanup', 'snapshot-status', 'mirror-after-sync', 'dropbox-connect',
    'dropbox-mirror', 'dropbox-sign-out', 'dropbox-status', 'dropbox-account-status',
    'auto-sync', 'sync-debounce', 'weekly-snapshot', 'cleanup-after-snapshot',
    'snapshot-retention', 'automation-run', 'automation-status',
    'deleted-list', 'deleted-status', 'sync-protection-status',
    'advanced-update', 'advanced-update-status',
    'diagnostics', 'sync-history', 'account-quarantine', 'account-quarantine-note',
    'account-continue-new', 'account-return-previous',
    'bottom-bar', 'home-glyph',
  ];
  const el = Object.fromEntries(ids.map((id) => [id, document.querySelector(`#${id}`)]));
  if (!el['home-outline']) return { refresh() {} };
  el['user-icon-slot']?.replaceChildren(createIcon('user', { className: 'user-icon' }));
  el['open-tags-icon']?.replaceChildren(createIcon('tag', { className: 'header-icon' }));
  el['home-pages']?.replaceChildren(createIcon('menu', { className: 'header-icon' }));
  el['home-tags']?.replaceChildren(createIcon('tag', { className: 'header-icon' }));
  el['home-add']?.replaceChildren(createIcon('plus', { className: 'header-icon' }));
  el['outliner-add']?.replaceChildren(createIcon('plus', { className: 'header-icon' }));
  el['close-outliner']?.replaceChildren(createIcon('back', { className: 'header-icon' }));
  el['outliner-panel-add']?.replaceChildren(createIcon('plus', { className: 'header-icon' }));

  const deviceId = stableDeviceId();
  // The one mutable UI state object. Modules read/write S.<field>;
  // no module keeps a private copy of another module's state.
  const S = {
    settings: normalizeSettings(),
    selectedId: null,
    outlineSelectedId: null,
    graphKinds: ['parent', 'tag'],
    graphSelectedId: null,
    outlinePanel: null,
    focusedPageId: null,
    activeSection: 'account',
    activeView: 'home',
    tagsSelectedId: null,
    fieldsOpen: false,
    pageEditing: false,

    userMenuOpen: false,
    cards: [],
    selectedTagId: null,
    filledTagId: undefined,
    blockedTagId: null,
    tagHeldSignature: '',
    tagSelectSignature: '',
    settingsTabsSignature: '',
    syncHistorySignature: '',
    lastDevices: null,
    saveTimer: null,
    syncTimer: null,
    syncing: false,
    operationGeneration: 0,
    activeOperationGeneration: 0,
    queuedResolvePage: null,
    pendingFocusId: null,
    conflictWasVisible: false,
    queuedSyncTrigger: null,
    queuedExplicitOperations: [],
    installPrompt: null,
    updateStatus: '',
    restoreFailed: false,
    lastMetrics: 'No sync measured yet on this device.',
    // Last five sync attempts (content-free) so an auto-sync push
    // is not erased by a later manual no-change Sync now.
    syncHistory: [],
    mirrorState: { entries: {} },
    automationState: {
      handledFor: null, handledRecordedAt: null, lastRunAt: null, lastStatus: '',
    },
    automationLiveStatus: '',
    quarantineResolving: false,
    queuedQuarantineResolution: null,
    persistFrozen: false, // account switch: never rewrite erased state
    mergeConflictNote: '',
    mirrorRunning: false,
    // One activity state feeds header pill, Home notice, and the
    // Diagnostics summary through deriveSyncStatus: syncing,
    // retrying (with next attempt), offline, or failed. No separate
    // transient pill can contradict Diagnostics again.
    syncActivity: null,
    retryTimer: null,
    retryCountdownTimer: null,
    retryAttempt: 0,
    retryAt: 0,
    persistQueued: false,
    persistFailed: false,
  };
  const RETRY_DELAYS_SECONDS = [5, 15, 30, 60];
  const localState = createVersionedLocalState({ key: APP_KEY });
  const ctx = {
    el, store, auth, dropboxAuth, dropboxStore, accountBinding,
    guardedOperation, normalizeMirrorState, createMirror, APP_VERSION,
    deviceId, localState, RETRY_DELAYS_SECONDS, isSignedIn, describe,
    deps, APP_KEY, DEVICE_KEY, ACCOUNT_BINDING_KEY, state: S, session: null,
  };
  ctx.session = deps.createSession({
    deviceId,
    deviceName: () => S.settings.deviceName,
    // Background ack/tag completion (including coalesce retries)
    // persists and re-renders exactly like foreground completion.
    onBackgroundSettled: () => { ctx.persist(); ctx.render(); },
  });

  installPersistence(ctx);
  installStatus(ctx);
  installSettingsRender(ctx);
  installSettingsTagsRender(ctx);
  installHomeRender(ctx);
  installSyncOperations(ctx);
  installSettingsActions(ctx);
  installSettingsDeviceActions(ctx);
  installSettingsDeletedActions(ctx);
  installSettingsAutomationActions(ctx);
  installSettingsAdvancedActions(ctx);
  installTagActions(ctx);
  installTagsScreen(ctx);
  installFieldsDrawer(ctx);
  installPageViewActions(ctx);
  installGraphActions(ctx);
  installSettingsEvents(ctx);
  installQuarantine(ctx);
  installUpdate(ctx);
  installExternalState(ctx);

  ctx.render();
  ctx.scheduleAutomationTimer();
  // Startup sync is automatic sync, named as such in history,
  // and Auto sync off suppresses it entirely (manual Sync now
  // remains available).
  if (isSignedIn() && navigator.onLine && S.settings.autoSync) {
    void ctx.syncNow({ trigger: 'startup' });
  }
  else if (isSignedIn() && !navigator.onLine) { S.syncActivity = { kind: 'offline' }; ctx.render(); }
  return { refresh: ctx.render, syncNow: ctx.syncNow };
}
