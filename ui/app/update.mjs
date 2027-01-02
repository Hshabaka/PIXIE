// PIXIE ui/app/update: Explicit app update and service-worker registration only.
// Installed by ui/app.mjs with the shared ctx (elements, session,
// injected deps) and S (the one mutable UI state object). UI imports
// Features and ui components only.



import { browserStorage } from '../../features/local-state/local-state.mjs';

// ctx-contract: requires=APP_VERSION,deps,describe,el,persist,session,setDiagnostics,setText,state install-requires=APP_VERSION,deps,describe,el,session,state provides=setUpdateStatus
export function installUpdate(ctx) {
  const { el, session, APP_VERSION, describe, deps } = ctx;
  const S = ctx.state;
// Explicit app update: check the service worker, activate a
// waiting worker, then reload once. Local edits, conflicts,
// and the session live in local storage and are persisted
// before any reload; no user data or cache of it is cleared.
let swRegistration = null;
let updateReloading = false;
let explicitActivation = false;
function setUpdateStatus(text) {
  S.updateStatus = text;
  ctx.setText(el['advanced-update-status'], text);
}
function reloadForUpdate() {
  if (updateReloading) return;
  try {
    const store = browserStorage('session');
    const last = Number(store.get('pixie.update-reload.v1') ?? 0);
    if (Date.now() - last < 10000) return;
    store.set('pixie.update-reload.v1', String(Date.now()));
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
      const activate = () => { explicitActivation = true; worker.postMessage({ type: 'SKIP_WAITING' }); };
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
    const serverVersion = await deps.fetchPublishedVersion();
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
el['advanced-update'].addEventListener('click', () => { void checkForAppUpdate(); });
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    // Activation/reload is explicit-only: a worker that activates
    // for any other reason never reloads the user's open app.
    if (explicitActivation) reloadForUpdate();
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
  Object.assign(ctx, { setUpdateStatus });
}
