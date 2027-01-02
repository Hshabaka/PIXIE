// PIXIE ui/app/persistence: local state on this device: persist, restore,
// and the guarded operation runner. Nothing here draws; the restore and
// account notices are drawn by ui/app/home-render.mjs.
// Installed by ui/app.mjs with the shared ctx (elements, session,
// injected deps) and S (the one mutable UI state object). UI imports
// Features and ui components only.

import { normalizeSyncHistory } from '../../features/pages/sync-history.mjs';
import { normalizeSettings } from '../../features/settings/settings-model.mjs';
import { browserStorage } from '../../features/local-state/local-state.mjs';




// ctx-contract: requires=APP_KEY,accountBinding,el,guardedOperation,localState,normalizeMirrorState,session,state install-requires=APP_KEY,accountBinding,el,guardedOperation,localState,normalizeMirrorState,session,state provides=applyState,flushPersist,guardedOperationRun,persist,persistSoon,restore
export function installPersistence(ctx) {
  const { el, session, accountBinding, guardedOperation, normalizeMirrorState, localState, APP_KEY } = ctx;
  const S = ctx.state;
function persistSoon() {
  // Trailing debounce: typing must not serialize and rewrite
  // the whole local-state blob on every keystroke. Bursts
  // coalesce into one write after a short pause; explicit
  // persist() (sync completion, update, pagehide flush below)
  // stays synchronous and cancels any pending debounce, so
  // durability points are unchanged.
  clearTimeout(S.persistTimer);
  S.persistTimer = setTimeout(() => { S.persistTimer = null; persist(); }, 800);
}
function flushPersist() {
  if (S.persistTimer) persist();
}
function collectState() {
  return {
    settings: S.settings,
    selectedId: S.selectedId,
    activeSection: S.activeSection,
    navPinned: S.nav.pinned === true,
    navCollapsed: Object.keys(S.nav.collapsed ?? {})
      .filter((id) => S.nav.collapsed[id]),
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
    S.nav.pinned = saved.navPinned === true;
    S.nav.collapsed = Object.fromEntries(
      (Array.isArray(saved.navCollapsed) ? saved.navCollapsed : [])
        .filter((id) => typeof id === 'string').map((id) => [id, true]));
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
  clearTimeout(S.persistTimer);
  S.persistTimer = null;
  if (S.persistFrozen) return false;
  if (S.restoreFailed) {
    // A state blob that failed to restore is preserved once
    // under a backup key before any new state overwrites it;
    // local edits/conflicts/session are never silently reset.
    try {
      const store = browserStorage();
      const raw = store.get(APP_KEY);
      if (raw && !store.get(`${APP_KEY}.backup`)) {
        store.set(`${APP_KEY}.backup`, raw);
      }
      S.restoreBackupKept = Boolean(raw && store.get(`${APP_KEY}.backup`));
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
    browserStorage().probe(APP_KEY);
    envelope = localState.load();
  } catch { S.restoreFailed = true; S.restoreNotice = true; S.restoreBackupKept = false; return; }
  if (envelope?.state) applyState(envelope.state);
}
restore();
// A debounced edit must land before the tab can vanish.
globalThis.addEventListener?.('pagehide', flushPersist);
globalThis.document?.addEventListener?.('visibilitychange', () => {
  if (globalThis.document.visibilityState === 'hidden') flushPersist();
});

// Account gate: every cloud operation runs through the guarded
// runner, which rechecks the account INSIDE the cross-tab
// operation lock immediately before the action. A different
// account quarantines that provider's old local state; unknown
// identity and binding-storage failure fail closed. Nothing
// uploads, mirrors, or erases until the explicit choice below.
async function guardedOperationRun(action, options, providers = ['microsoft']) {
  return guardedOperation.run(action, { ...options, providers });
}
  Object.assign(ctx, { applyState, guardedOperationRun, persist, persistSoon, flushPersist, restore });
}
