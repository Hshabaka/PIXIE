// PIXIE ui/app/persistence: Local-state persistence, restore, guarded operations, account-quarantine banner rendering.
// Installed by ui/app.mjs with the shared ctx (elements, session,
// injected deps) and S (the one mutable UI state object). UI imports
// Features and ui components only.

import { normalizeSyncHistory } from '../../features/pages/sync-history.mjs';
import { normalizeSettings } from '../../features/settings/settings-model.mjs';
import { restoreNoticeText, shouldShowRestoreNotice } from '../../features/local-state/restore-notice.mjs';




export function installPersistence(ctx) {
  const { el, session, accountBinding, guardedOperation, normalizeMirrorState, localState, APP_KEY } = ctx;
  const S = ctx.state;
function persistSoon() {
  // Coalesce bursts (sync completion + history + S.settings) into
  // one serialization/write. Explicit persist() stays synchronous
  // for offline edits and before reload/update.
  if (S.persistQueued) return;
  S.persistQueued = true;
  queueMicrotask(() => { S.persistQueued = false; persist(); });
}
function collectState() {
  return {
    settings: S.settings,
    selectedId: S.selectedId,
    activeSection: S.activeSection,
    session: session.exportState(),
    // Full diagnostics (provider detail, page titles) stay in
    // memory for this session only; the persisted copy is the
    // first summary line, like content-free sync history.
    lastMetrics: String(S.lastMetrics).split('\n')[0].slice(0, 300),
    syncHistory: S.syncHistory,
    mirrorState: S.mirrorState,
    automationState: S.automationState,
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
  // must not reset S.settings, diagnostics, or history, and vice
  // versa. The raw blob is backed up before the next persist.
  try {
    S.settings = normalizeSettings(saved.settings ?? { deviceName: saved.deviceName ?? '' });
    S.selectedId = saved.selectedId ?? S.selectedId;
    S.activeSection = saved.activeSection ?? S.activeSection;
    S.lastMetrics = saved.lastMetrics ?? S.lastMetrics;
    S.syncHistory = normalizeSyncHistory(saved.syncHistory);
    S.mirrorState = normalizeMirrorState(saved.mirrorState);
    S.automationState = {
      handledFor: typeof saved.automationState?.handledFor === 'string'
        ? saved.automationState.handledFor : null,
      handledRecordedAt: typeof saved.automationState?.handledRecordedAt === 'string'
        ? saved.automationState.handledRecordedAt : null,
      lastRunAt: typeof saved.automationState?.lastRunAt === 'string'
        ? saved.automationState.lastRunAt : null,
      lastStatus: typeof saved.automationState?.lastStatus === 'string'
        ? saved.automationState.lastStatus.slice(0, 300) : '',
    };
  } catch { S.restoreFailed = true; S.restoreNotice = true; }
  try {
    session.importState(saved.session);
    for (const page of dirtyPages) session.setLocal(page);
  } catch { S.restoreFailed = true; S.restoreNotice = true; }
}
function persist() {
  if (S.persistFrozen) return false;
  if (S.restoreFailed) {
    // A state blob that failed to restore is preserved once
    // under a backup key before any new state overwrites it;
    // local edits/conflicts/session are never silently reset.
    try {
      const raw = localStorage.getItem(APP_KEY);
      if (raw && !localStorage.getItem(`${APP_KEY}.backup`)) {
        localStorage.setItem(`${APP_KEY}.backup`, raw);
      }
      S.restoreBackupKept = Boolean(raw && localStorage.getItem(`${APP_KEY}.backup`));
    } catch { S.restoreBackupKept = false; }
    S.restoreFailed = false;
    // The notice is on screen while this runs; it must not keep saying
    // there is no backup after one was just written.
    renderRestoreNotice();
  }
  // Versioned persist: if another tab wrote since our base
  // revision, disjoint changes merge instead of this tab's
  // stale whole-state copy clobbering them; an externally
  // erased blob (account switch) is never resurrected.
  const result = localState.persist(collectState());
  if (!result.ok) {
    // Quota/private-mode failure must not throw through save or
    // sync completion; in-memory state stays and status warns.
    S.persistFailed = true;
    if (result.reason === 'erased-externally') S.persistFrozen = true;
    return false;
  }
  S.persistFailed = false;
  if (result.merged) {
    applyState(result.state, { preserveDirtyPages: true });
    S.mergeConflictNote = result.conflicts.length
      ? 'Another tab changed the same local state; both copies were kept and sync will merge or show the conflict. '
      : '';
  }
  return true;
}
function restore() {
  let envelope;
  try {
    // A storage that throws is not the same as "nothing saved yet": say so
    // instead of showing a fresh device with no explanation.
    globalThis.localStorage?.getItem(APP_KEY);
    envelope = localState.load();
  } catch { S.restoreFailed = true; S.restoreNotice = true; S.restoreBackupKept = false; return; }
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
// A state blob that could not be read is replaced by a fresh copy; he is
// told once, on screen, instead of finding empty pages with no explanation.
function renderRestoreNotice() {
  if (!el['restore-notice']) return;
  el['restore-notice'].hidden = !shouldShowRestoreNotice({ restoreNotice: S.restoreNotice });
  el['restore-notice-dismiss'].disabled = !S.restoreNotice;
  if (S.restoreNotice && el['restore-notice-note']) {
    el['restore-notice-note'].textContent = restoreNoticeText(S.restoreBackupKept);
  }
}
el['restore-notice-dismiss']?.addEventListener('click', () => {
  S.restoreNotice = false;
  ctx.render();
});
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
  el['account-continue-new'].disabled = S.quarantineResolving;
  el['account-return-previous'].disabled = S.quarantineResolving;
}

  Object.assign(ctx, { applyState, guardedOperationRun, persist, persistSoon, renderAccountQuarantine, renderRestoreNotice, restore });
}
