// PIXIE features: composition root / feature registry.
//
// This is the one module allowed to wire layers together: it
// imports Data (Microsoft/Dropbox auth and stores) and Core
// (mirror, page tree) and injects them into Features and UI as
// ports. UI imports only Features; Pages never imports Tags --
// the tag session factory is injected here; the account binding,
// account gate, operation lock, guarded runner, Dropbox mirror
// port, and app version all reach the UI through the dependency
// object built here, so no UI module reaches into Data/Core and
// no feature reaches sideways into another feature.
import { createMicrosoftAuth } from '../data/microsoft-auth.mjs';
import { createGraphClient } from '../data/graph-client.mjs';
import { createOneDriveStore } from '../data/onedrive-store.mjs';
import { createDropboxAuth } from '../data/dropbox-auth.mjs';
import { createDropboxStore } from '../data/dropbox-store.mjs';
import { createMirror, normalizeMirrorState } from '../core/mirror.mjs';
import { descendantIds } from '../core/page-tree.mjs';
import { createSyncSession as createPagesSyncSession } from '../features/pages/sync-session.mjs';
import { createOperationLock, createGuardedOperationRunner } from '../features/pages/operation-lock.mjs';
import { createTagSession } from '../features/tags/tag-session.mjs';
import { createAccountBinding, createAccountGate } from '../features/account/account-binding.mjs';
import { APP_VERSION } from './app-version.mjs';
import { assertProviderContract } from '../data/provider-contract.mjs';
import { fetchPublishedVersion } from '../data/update-client.mjs';

export { APP_VERSION, createTagSession };

// Pages session with the Tags factory injected. Tests and the
// UI use this composed factory; the raw Pages factory requires
// the injection explicitly.
export function createSyncSession(options = {}) {
  // Every real session carries the build version so the write fence
  // can compare it with the floor recorded in the cloud.
  return createPagesSyncSession({
    appVersion: options.appVersion ?? APP_VERSION, createTagSession, ...options,
  });
}

// Account gate + operation lock + guarded runner, sharing one
// lock instance so local-active tracking (background coalescing)
// and the cross-tab slot agree. The gate is rechecked inside
// the lock by the runner for every operation, background work
// included.
export function createAccountGuard({
  auth = null,
  dropboxAuth = null,
  accountBinding = createAccountBinding(),
  operationLock = createOperationLock(),
} = {}) {
  const gate = createAccountGate({
    binding: accountBinding,
    authForProvider: (provider) => (provider === 'dropbox' ? dropboxAuth : auth),
  });
  const guardedOperation = createGuardedOperationRunner({
    operationLock,
    ensureAccounts: gate.ensureAccounts,
  });
  return { accountBinding, operationLock, gate, guardedOperation };
}

// Dependency object for ui/app initApp. Everything the UI needs
// from Data/Core/other features arrives here as a port.
export function createUiDependencies({
  store,
  auth = null,
  dropboxAuth = createDropboxAuth(),
  dropboxStore = null,
  accountBinding = null,
  operationLock = null,
  guardedOperation = null,
} = {}) {
  const binding = accountBinding ?? createAccountBinding();
  const lock = operationLock ?? createOperationLock();
  const guard = guardedOperation
    ? { accountBinding: binding, operationLock: lock, guardedOperation }
    : createAccountGuard({
      auth, dropboxAuth, accountBinding: binding, operationLock: lock,
    });
  return {
    store,
    auth,
    dropboxAuth,
    dropboxStore: assertProviderContract(dropboxStore ?? createDropboxStore({ auth: dropboxAuth }), 'dropbox'),
    accountBinding: guard.accountBinding,
    operationLock: guard.operationLock,
    guardedOperation: guard.guardedOperation,
    appVersion: APP_VERSION,
    fetchPublishedVersion,
    descendantIds,
    normalizeMirrorState,
    createMirror: ({ source, target, state }) =>
      createMirror({ source, target, state }),
    // Session factory with tag port + background guard injected:
    // background ack/tag work rechecks the Microsoft account
    // inside the operation lock, exactly like foreground sync.
    createSession: ({ deviceId, deviceName, onBackgroundSettled }) =>
      createSyncSession({
        store,
        deviceId,
        deviceName,
        onBackgroundSettled,
        backgroundGuard: (action) => guard.guardedOperation.runBackground(
          action, { providers: ['microsoft'] },
        ),
      }),
  };
}

// Full app composition for the sign-in surface: Microsoft auth,
// Graph, OneDrive store, Dropbox mirror auth, account guard,
// and the UI dependency object, all sharing one binding/lock.
export function createAppComposition() {
  const auth = createMicrosoftAuth();
  const graph = createGraphClient({ auth });
  const store = assertProviderContract(createOneDriveStore({ graph }), 'onedrive');
  const dropboxAuth = createDropboxAuth();
  const guard = createAccountGuard({ auth, dropboxAuth });
  const deps = createUiDependencies({
    store,
    auth,
    dropboxAuth,
    accountBinding: guard.accountBinding,
    operationLock: guard.operationLock,
    guardedOperation: guard.guardedOperation,
  });
  return {
    auth,
    graph,
    store,
    dropboxAuth,
    accountBinding: guard.accountBinding,
    operationLock: guard.operationLock,
    guardedOperation: guard.guardedOperation,
    deps,
  };
}

// Redirect landings: UI scrubbed the URL and renders the result;
// the provider exchange itself is wired here.
export function handleMicrosoftRedirect(landingUrl) {
  return createMicrosoftAuth().handleRedirect(landingUrl);
}

export function handleDropboxRedirect(landingUrl) {
  return createDropboxAuth().handleRedirect(landingUrl);
}
