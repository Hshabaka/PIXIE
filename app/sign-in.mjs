// PIXIE app/sign-in: composition only. Frame guard, session
// warm-up, and connection actions each live in their own module.
import { initApp } from '../ui/app.mjs';
import { createAppComposition } from './registry.mjs';
import { assertNotFramed } from './frame-guard.mjs';
import { createAuthWarmup } from './auth-warmup.mjs';
import { installConnectionActions } from './connection-actions.mjs';
import { installResetIfRequested } from './reset-local.mjs';

// A reset visit clears this device's PIXIE data and starts nothing else.
if (!installResetIfRequested()) {
assertNotFramed();
const composition = createAppComposition();
const { auth, store, guardedOperation } = composition;
function describe(error) {
  if (typeof error?.describe === 'function') return error.describe();
  return `${error?.code ?? 'error'} — ${error?.message ?? String(error)}`;
}
const app = initApp({
  store, isSignedIn: () => auth.isSignedIn(), describe, auth, deps: composition.deps,
});
let actions = null;
const warmup = createAuthWarmup({
  auth, describe, onSessionEnded: (message) => actions?.render(message),
});
actions = installConnectionActions({ auth, store, guardedOperation, app, describe, warmup });
void warmup.warmAuth();
}
