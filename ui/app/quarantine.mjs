// PIXIE ui/app/quarantine: Account-quarantine resolution, Dropbox/install/online-offline event wiring.
// Installed by ui/app.mjs with the shared ctx (elements, session,
// injected deps) and S (the one mutable UI state object). UI imports
// Features and ui components only.




import { browserStorage } from '../../features/local-state/local-state.mjs';

// ctx-contract: requires=APP_KEY,DEVICE_KEY,accountBinding,auth,clearRetryTimers,describe,drainQueuedOperation,dropboxAuth,el,guardedOperation,isSignedIn,localState,mirrorInBackground,persist,render,scheduleAutomationTimer,setDiagnostics,settleAutoSync,state,store,syncNow install-requires=APP_KEY,DEVICE_KEY,accountBinding,auth,describe,dropboxAuth,el,guardedOperation,isSignedIn,localState,state,store provides=-
export function installQuarantine(ctx) {
  const { el, store, auth, dropboxAuth, accountBinding, guardedOperation, localState, isSignedIn, describe, APP_KEY, DEVICE_KEY } = ctx;
  const S = ctx.state;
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
        S.persistFrozen = true;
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
        const previousMirrorState = S.mirrorState;
        S.mirrorState = { entries: {} };
        if (!ctx.persist()) {
          S.mirrorState = previousMirrorState;
          throw Object.assign(new Error(
            'Mirror state could not be reset on this device; nothing was changed.',
          ), { code: 'local-state-persist-failed' });
        }
        try {
          accountBinding.continueWithNewAccount(captured.provider, captured.seenId);
        } catch (error) {
          S.mirrorState = previousMirrorState;
          ctx.persist();
          throw error;
        }
        el['dropbox-status'].textContent = 'Dropbox account switched by your choice; mirror state reset.';
        return;
      }
      // New Microsoft account: prove the binding can move,
      // freeze ctx.persist, erase old local state/device identity,
      // then move the binding and disconnect Dropbox so the new
      // account never mirrors into the old account's backup
      // without a fresh explicit connection.
      if (!accountBinding.probeStorage()) {
        throw Object.assign(new Error(
          'Account binding could not be saved on this device; nothing was erased.',
        ), { code: 'account-binding-storage-failed' });
      }
      clearTimeout(S.syncTimer);
      clearTimeout(S.saveTimer);
      ctx.clearRetryTimers();
      S.queuedSyncTrigger = null;
      S.queuedResolvePage = null;
      S.queuedExplicitOperations.length = 0;
      S.persistFrozen = true;
      const store = browserStorage();
      store.remove(APP_KEY);
      store.remove(`${APP_KEY}.backup`);
      store.remove(DEVICE_KEY);
      localState.reset();
      accountBinding.continueWithNewAccount(captured.provider, captured.seenId);
      try { accountBinding.clearProvider('dropbox'); } catch { /* signed out below; a different Dropbox account will quarantine */ }
      store.clearCachedLayout?.();
      dropboxAuth.signOut();
      reloading = true;
      location.reload();
    });
  } catch (error) {
    ctx.setDiagnostics(`Account choice failed; nothing was silently changed.\n${describe(error)}`);
    el['dropbox-status'].textContent = describe(error);
  } finally {
    if (!reloading) {
      S.quarantineResolving = false;
      ctx.render();
      ctx.drainQueuedOperation();
      ctx.settleAutoSync();
      ctx.scheduleAutomationTimer();
    }
  }
}
function requestQuarantineResolution(choice) {
  const quarantine = accountBinding.quarantine();
  if (!quarantine || S.quarantineResolving) return;
  if (choice === 'continue' && !globalThis.confirm(quarantine.provider === 'dropbox'
    ? 'Continue with the new Dropbox account? The old mirror state on this device will be erased. OneDrive pages are untouched.'
    : 'Continue with the new Microsoft account? The old local PIXIE state on this device will be erased and the new account loaded. Cloud files of both accounts are untouched.')) return;
  S.quarantineResolving = true;
  ctx.render();
  const run = () => resolveQuarantine(choice, quarantine);
  if (S.syncing || S.mirrorRunning) {
    S.queuedQuarantineResolution = run;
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
// One Dropbox button for both directions: connect when there is no
// session, disconnect when there is one.
el['dropbox-connect'].addEventListener('click', async () => {
  if (dropboxAuth.isSignedIn()) {
    dropboxAuth.signOut();
    // Mirror revision pairs stay bound to their account: a
    // different account quarantines instead of inheriting them,
    // and reconnecting the same account resumes unchanged.
    ctx.persist();
    el['dropbox-status'].textContent = 'Dropbox disconnected on this device. OneDrive pages are untouched.';
    ctx.render();
    return;
  }
  try { location.assign(await dropboxAuth.beginSignIn()); }
  catch (error) { el['dropbox-status'].textContent = describe(error); }
});
el['dropbox-mirror'].addEventListener('click', () => { void ctx.mirrorInBackground({ explicit: true }); });

globalThis.addEventListener('online', () => {
  ctx.clearRetryTimers();
  S.retryAttempt = 0;
  // Auto sync off means manual only: returning online never
  // uploads pending work by itself.
  ctx.scheduleAutomationTimer();
  if (isSignedIn() && S.settings.autoSync) {
    void ctx.syncNow({ trigger: 'online' });
  } else {
    S.syncActivity = null;
    ctx.render();
  }
});
globalThis.addEventListener('offline', () => {
  clearTimeout(S.syncTimer);
  ctx.clearRetryTimers();
  S.syncActivity = { kind: 'offline' };
  ctx.persist();
  ctx.render();
});
}
