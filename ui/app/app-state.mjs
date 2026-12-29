// PIXIE ui/app/app-state: the one mutable UI state object every module reads and writes through ctx.state.
// Extracted from app.mjs so the shape of the state is declared in one
// place. Fields whose starting value comes from elsewhere (the settings,
// the provider dots) are passed in.
import { normalizeSettings } from '../../features/settings/settings-model.mjs';

export function createAppState({ userDots }) {
  return {
    settings: normalizeSettings(),
    selectedId: null,
    editingLineId: null,
    activeSection: 'account',
    activeView: 'home',
    // Graph view state: which node is selected, which edge kinds are drawn,
    // and the node an isolate is rooted at (null means the whole picture).
    focusedPageId: null,
    graphSelectedId: null,
    graphKinds: ['parent', 'tag'],
    graphIsolated: null,
    outlineSelectedId: null,
    userMenuOpen: false,
    cards: [],
    userDots,
    deviceNameEditing: false,
    deviceRefreshRequested: false,
    tagRefreshVisit: false,
    tagRefreshInFlight: false,
    tagPickerLineId: null,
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
    restoreNotice: false,
    restoreBackupKept: false,
    lastMetrics: 'No sync measured yet on this device.',
    // Last five sync attempts (content-free) so an auto-sync push
    // is not erased by a later manual no-change Sync now.
    syncHistory: [],
    syncMaxAgeTimer: null,
    // Consecutive self-sync failures, so a dead connection backs off
    // instead of retrying at the first step forever.
    syncMaxAgeFailures: 0,
    syncMaxAgeFailedAt: null,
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
}
