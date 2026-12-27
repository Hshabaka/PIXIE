// PIXIE ui/app/update: Explicit app update, service-worker registration, cross-tab external state.
// Installed by ui/app.mjs with the shared ctx (elements, session,
// injected deps) and S (the one mutable UI state object). UI imports
// Features and ui components only.

import { ACCOUNT_BINDING_KEY } from '../../features/account/account-binding.mjs';
import { parseLocalStateEnvelope } from '../../features/local-state/local-state.mjs';


export function installUpdate(ctx) {
  const { el, session, store, APP_VERSION, localState, isSignedIn, describe, APP_KEY, ACCOUNT_BINDING_KEY } = ctx;
  const S = ctx.state;
// Explicit app update: check the service worker, activate a
// waiting worker, then reload once. Local edits, conflicts,
// and the session live in local storage and are persisted
// before any reload; no user data or cache of it is cleared.
let swRegistration = null;
let updateReloading = false;
function setUpdateStatus(text) {
  S.updateStatus = text;
  ctx.setText(el['update-status'], text);
  ctx.setText(el['advanced-update-status'], text);
}
function reloadForUpdate() {
  if (updateReloading) return;
  try {
    const last = Number(sessionStorage.getItem('pixie.update-reload') ?? 0);
    if (Date.now() - last < 10000) return;
    sessionStorage.setItem('pixie.update-reload', String(Date.now()));
  } catch { /* reload once below regardless */ }
  updateReloading = true;
  ctx.persist();
  location.reload();
}
async function checkForAppUpdate() {
  ctx.persist();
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
el['advanced-update']?.addEventListener('click', () => { void checkForAppUpdate(); });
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
      ctx.setDiagnostics(`Offline app shell could not register.\n${describe(error)}`);
    });
}
// Cross-tab local state: another tab's persist reloads here
// (dirty pages in this tab preserved on top), instead of this
// tab's next persist clobbering it. An externally erased blob
// means an account switch in another tab: freeze ctx.persist and
// reload into the new binding rather than resurrect old state.
let pendingExternalState = null;
let externalStateTimer = null;
function applyExternalState() {
  if (!pendingExternalState) return;
  if (S.syncing || S.mirrorRunning || S.quarantineResolving) {
    clearTimeout(externalStateTimer);
    externalStateTimer = setTimeout(applyExternalState, 500);
    return;
  }
  const envelope = pendingExternalState;
  pendingExternalState = null;
  if (localState.adoptExternal(envelope)) {
    ctx.applyState(envelope.state, { preserveDirtyPages: true });
    ctx.render();
    ctx.scheduleAutomationTimer();
  }
}
globalThis.addEventListener('storage', (event) => {
  if (event.key === ACCOUNT_BINDING_KEY) {
    ctx.render();
    return;
  }
  if (event.key !== APP_KEY) return;
  if (!event.newValue) {
    S.persistFrozen = true;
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
globalThis.addEventListener('focus', ctx.scheduleAutomationTimer);
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) ctx.scheduleAutomationTimer();
});
  Object.assign(ctx, { applyExternalState, checkForAppUpdate, reloadForUpdate, setUpdateStatus });
}
