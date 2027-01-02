// PIXIE ui: the composition root of the app shell. It collects the
// elements, builds the one mutable UI state object, the chrome and the
// shared ctx, then installs one module per responsibility from ui/app/.
// Each module registers its functions on ctx, so cross-module calls go
// through ctx and changing one responsibility touches one file.
// UI imports Features and ui components only; the Data/Core ports, the
// account gate, the guarded operation runner and the app version are
// injected by app/registry through deps.
import { createVersionedLocalState } from '../features/local-state/local-state.mjs';
import { createIcon } from './icons.mjs';
import { createAppState } from './app/app-state.mjs';
import { collectElements } from './app/elements.mjs';
import { paintStaticIcons } from './app/static-icons.mjs';
import { createAppContext } from './app/app-context.mjs';
import { installPersistence } from './app/persistence.mjs';
import { installStatus } from './app/status.mjs';
import { installSyncAttempt } from './app/sync/attempt.mjs';
import { installSettingsRender } from './app/settings-render.mjs';
import { installSettingsTagsRender } from './app/settings-tags-render.mjs';
import { installThemeTab } from './app/theme-tab.mjs';
import { installNavRender } from './app/nav-render.mjs';
import { installHomeRender } from './app/home-render.mjs';
import { installHomeActions } from './app/home-actions.mjs';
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
import { stableDeviceId } from './app/device-id.mjs';

const APP_KEY = 'pixie.app.v1';

// ctx-root: initial=ACCOUNT_BINDING_KEY,APP_KEY,APP_VERSION,RETRY_DELAYS_SECONDS,accountBinding,auth,createMirror,deps,describe,deviceId,DEVICE_KEY,dropboxAuth,dropboxStore,el,guardedOperation,isSignedIn,localState,normalizeMirrorState,session,state,store provides=-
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
  const el = collectElements();
  if (!el['home-lines']) return { refresh() {} };
  // The top-right control is the user icon with one dot per provider;
  // both dots and the two icon buttons are built here, once, so no
  // module has to know how they are drawn.
  paintStaticIcons({ el, createIcon });

  const deviceId = stableDeviceId();
  // The one mutable UI state object. Modules read/write S.<field>;
  // no module keeps a private copy of another module's state.
  const S = createAppState();
  const RETRY_DELAYS_SECONDS = [5, 15, 30, 60];
  const localState = createVersionedLocalState({ key: APP_KEY });
  const ctx = createAppContext({
    el, store, auth, dropboxAuth, dropboxStore, accountBinding, guardedOperation,
    normalizeMirrorState, createMirror, APP_VERSION, deviceId, localState,
    RETRY_DELAYS_SECONDS, isSignedIn, describe, deps, state: S,
  });

  installPersistence(ctx);
  installStatus(ctx);
  installSyncAttempt(ctx);
  installThemeTab(ctx);
  installSettingsRender(ctx);
  installSettingsTagsRender(ctx);
  installHomeActions(ctx);
  installNavRender(ctx);
  installHomeRender(ctx);
  installSyncOperations(ctx);
  installSettingsActions(ctx);
  installSettingsDeviceActions(ctx);
  installSettingsDeletedActions(ctx);
  installSettingsAutomationActions(ctx);
  installSettingsAdvancedActions(ctx);
  installTagActions(ctx);
  installSettingsEvents(ctx);
  installQuarantine(ctx);
  installUpdate(ctx);
  installExternalState(ctx);

  ctx.render();
  ctx.scheduleAutomationTimer();
  ctx.startSyncMaxAgeTimer();
  // Startup sync is automatic sync, named as such in history,
  // and Auto sync off suppresses it entirely (manual Sync now
  // remains available).
  if (isSignedIn() && navigator.onLine && S.settings.autoSync) {
    void ctx.syncNow({ trigger: 'startup' });
  }
  else if (isSignedIn() && !navigator.onLine) { S.syncActivity = { kind: 'offline' }; ctx.render(); }
  return { refresh: ctx.render, syncNow: ctx.syncNow };
}
