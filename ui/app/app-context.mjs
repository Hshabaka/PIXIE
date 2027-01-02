// PIXIE ui/app/app-context: the one ctx object every installed module receives, and the session it carries.
// Extracted from app.mjs. Everything it holds is passed in, so the
// composition root decides what exists and this file decides the shape.
import { ACCOUNT_BINDING_KEY } from '../../features/account/account-binding.mjs';
import { DEVICE_KEY } from './device-id.mjs';

// ctx-contract: requires=persist,render install-requires=- provides=session
export function createAppContext({ el, store, auth, dropboxAuth, dropboxStore, accountBinding,
  guardedOperation, normalizeMirrorState, createMirror, APP_VERSION, deviceId, localState,
  RETRY_DELAYS_SECONDS, isSignedIn, describe, deps, state }) {
  const ctx = {
    el, store, auth, dropboxAuth, dropboxStore, accountBinding,
    guardedOperation, normalizeMirrorState, createMirror, APP_VERSION,
    deviceId, localState, RETRY_DELAYS_SECONDS, isSignedIn, describe,
    deps, APP_KEY: 'pixie.app.v1', DEVICE_KEY, ACCOUNT_BINDING_KEY, state, session: null,
  };
  ctx.session = deps.createSession({
    deviceId,
    deviceName: () => state.settings.deviceName,
    // Background ack/tag completion (including coalesce retries)
    // persists and re-renders exactly like foreground completion.
    onBackgroundSettled: () => { ctx.persist(); ctx.render(); },
  });
  return ctx;
}
