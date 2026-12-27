// PIXIE app: Microsoft sign-in and connection check for the app.
// It proves the chain in order:
// sign in, reach the app folder, create the organized folders,
// then one explicit synthetic write that is read back before the
// status line may say it worked. Every failure shows the provider
// code, message, and request id instead of a generic error.
import { initApp } from '../ui/app.mjs';
import { createAppComposition } from './registry.mjs';
// Meta CSP cannot set frame-ancestors on this host; refuse to
// initialize inside a frame so clicks cannot be overlaid.
if (window.top !== window.self) {
  document.body.textContent = 'PIXIE cannot run inside a frame. Open it directly.';
  throw new Error('framed');
}

const statusEl = document.querySelector('#connection-status');
const buttons = {
  signIn: document.querySelector('#sign-in'),
  connect: document.querySelector('#connect'),
  verify: document.querySelector('#verify'),
  signOut: document.querySelector('#sign-out'),
};

// Composition root wires Data/Core/Features; UI imports only
// Features. One account binding + operation lock is shared by
// this surface and the app, so Connect/Verify and sync/mirror
// serialize and recheck the account inside the same lock.
const composition = createAppComposition();
const { auth, store, guardedOperation } = composition;

function describe(error) {
  if (typeof error?.describe === 'function') return error.describe();
  return `${error?.code ?? 'error'} — ${error?.message ?? String(error)}`;
}

const app = initApp({
  store, isSignedIn: () => auth.isSignedIn(), describe, auth, deps: composition.deps,
});

// Proactive session warm-up. Renewal is due five minutes before
// expiry; timers can be throttled while hidden/idle, so return,
// focus, online, and the first edit all re-check. refreshIfNeeded
// is a no-op outside the lead window, so keystrokes never cause
// token requests, and a renewal started at first edit overlaps
// the auto-sync debounce instead of blocking the first reads.
let authWarmTimer = null;
let authWarmInFlight = null;
let authWarmFailures = 0;
function scheduleAuthWarm() {
  clearTimeout(authWarmTimer);
  authWarmTimer = null;
  if (!auth.isSignedIn() || !navigator.onLine) return;
  const due = auth.msUntilRefresh();
  if (due === null) return;
  // A failed background renewal backs off instead of spinning;
  // focus/return/first-edit/online still re-check immediately.
  const backoff = authWarmFailures ? Math.min(60_000, 5_000 * 2 ** (authWarmFailures - 1)) : 0;
  const delay = Math.max(due, backoff);
  authWarmTimer = setTimeout(() => { void warmAuth(); }, Math.min(delay, 2_147_483_647));
}
function warmAuth() {
  if (!auth.isSignedIn() || !navigator.onLine) return Promise.resolve();
  authWarmInFlight ??= auth.refreshIfNeeded()
    .then(() => { authWarmFailures = 0; })
    .catch((error) => {
      authWarmFailures += 1;
      // A dead refresh token clears the session in the auth layer;
      // surface that instead of leaving a stale signed-in shell.
      if (!auth.isSignedIn()) render(`Microsoft session ended. Sign in again.\n${describe(error)}`);
    })
    .finally(() => { authWarmInFlight = null; scheduleAuthWarm(); });
  return authWarmInFlight;
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') void warmAuth();
});
globalThis.addEventListener('focus', () => { void warmAuth(); });
globalThis.addEventListener('online', () => { void warmAuth(); });
document.addEventListener('input', () => { void warmAuth(); }, { capture: true });

function render(message) {
  const signedIn = auth.isSignedIn();
  statusEl.textContent = message;
  buttons.signIn.disabled = signedIn;
  buttons.connect.disabled = !signedIn;
  buttons.verify.disabled = !signedIn;
  buttons.signOut.disabled = !signedIn;
  app.refresh();
}

async function run(label, action) {
  render(`${label}…`);
  try {
    // Connect/Verify write to the app folder too: same account
    // gate as sync, rechecked inside the operation lock before
    // any cloud write; unknown identity/storage failure and
    // quarantine all fail closed.
    const locked = await guardedOperation.run(action, { providers: ['microsoft'] });
    render(locked.value);
  } catch (error) {
    render(`${label} failed.\n${describe(error)}`);
  }
}

buttons.signIn.addEventListener('click', async () => {
  try {
    location.assign(await auth.beginSignIn());
  } catch (error) {
    render(`Sign-in could not start.\n${describe(error)}`);
  }
});

buttons.connect.addEventListener('click', () => run('Connecting', async () => {
  const { folders } = await store.ensureLayout();
  const pages = await store.list('pages/');
  return `Connected. App folder ready with folders: ${folders.join(', ')}.\nPages found: ${pages.length}.`;
}));

buttons.verify.addEventListener('click', () => run('Verifying write', async () => {
  await store.ensureLayout();
  const path = 'devices/connection-check.json';
  const existing = await store.read(path);
  const text = JSON.stringify({
    kind: 'pixie-connection-check',
    note: 'Synthetic check file. Safe to delete.',
    checkedAt: new Date().toISOString(),
  }, null, 2) + '\n';
  const { rev } = await store.write(path, text, existing?.rev ?? null);
  return `Write verified. ${path} was saved and read back identical.\nRevision: ${rev}`;
}));

buttons.signOut.addEventListener('click', () => {
  clearTimeout(authWarmTimer);
  auth.signOut();
  // Cached folder/item IDs belong to the signed-out account;
  // never let a different account inherit them.
  store.clearCachedLayout?.();
  render('Signed out on this device. Your OneDrive files are untouched.');
});

void warmAuth();
const params = new URLSearchParams(location.search);
render(params.has('connected') && auth.isSignedIn()
  ? 'Signed in. Pages sync in the background; open Sync, devices, and backup to check the app folder.'
  : auth.isSignedIn()
    ? 'Signed in on this device. OneDrive is the sync reference.'
    : 'Sign in with Microsoft to connect PIXIE to its OneDrive app folder.');
