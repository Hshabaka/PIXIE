// PIXIE app/auth-warmup: proactive Microsoft session renewal.
export function createAuthWarmup({ auth, describe, onSessionEnded }) {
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
      if (!auth.isSignedIn()) onSessionEnded(`Microsoft session ended. Sign in again.\n${describe(error)}`);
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

  return { warmAuth, scheduleAuthWarm, stop: () => clearTimeout(authWarmTimer) };
}
