// PIXIE tests: the self-sync timer itself, on a virtual clock. The unit
// tests cover the arithmetic; this file runs the real scheduling module
// with the shared retry chain that the app schedules when a sync fails,
// because that is where the last two defects lived.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installSyncScheduling } from '../ui/app/sync/scheduling.mjs';

const RETRY_DELAYS = [5, 15, 30, 60];
const T0 = Date.parse('2026-12-29T00:00:00Z');

// Runs the module for `seconds` of virtual time and returns the log. Every
// sync fails unless `healthy` is set, and a failure starts the same retry
// chain the app uses (5, 15, 30, 60 seconds, then a final failed state).
function run(seconds, { healthy = false, value = 10, manualRecoveryAt = null, heldAt = null } = {}) {
  const clock = { now: T0 };
  const realNow = Date.now;
  const realSet = globalThis.setTimeout;
  const realClear = globalThis.clearTimeout;
  const realSetInterval = globalThis.setInterval;
  const realClearInterval = globalThis.clearInterval;
  const timers = new Map();
  let seq = 0;
  const log = [];
  Date.now = () => clock.now;
  globalThis.setTimeout = (fn, ms) => { seq += 1; timers.set(seq, { fn, due: clock.now + ms }); return seq; };
  globalThis.clearTimeout = (id) => timers.delete(id);
  globalThis.setInterval = () => 0;
  globalThis.clearInterval = () => {};
  const S = {
    settings: { autoSync: true, syncMaxAgeValue: value, syncMaxAgeUnit: 'seconds', syncDebounceSeconds: 2 },
    syncHistory: [{ at: new Date(clock.now).toISOString(), trigger: 'manual', outcome: 'synced' }],
    syncActivity: null, syncMaxAgeTimer: null, syncMaxAgeFailures: 0, syncMaxAgeFailedAt: null,
    retryAttempt: 0, retryTimer: null, retryCountdownTimer: null,
  };
  const at = () => (clock.now - T0) / 1000;
  const record = (trigger, outcome) => {
    S.syncHistory.unshift({ at: new Date(clock.now).toISOString(), trigger, outcome });
    if (S.syncHistory.length > 5) S.syncHistory.pop();
  };
  const retry = () => {
    if (S.retryAttempt >= RETRY_DELAYS.length) { S.syncActivity = { kind: 'failed' }; return; }
    const delay = RETRY_DELAYS[S.retryAttempt];
    S.retryAttempt += 1;
    S.syncActivity = { kind: 'retrying', retryInSeconds: delay };
    S.retryTimer = setTimeout(() => {
      record('retry', healthy ? 'synced' : 'failed');
      if (healthy) { S.syncActivity = { kind: 'failed' }; return; }
      retry();
    }, delay * 1000);
  };
  const ctx = {
    state: S, session: { reviewState: () => ({}) }, isSignedIn: () => true,
    clearRetryTimers() { if (S.retryTimer) timers.delete(S.retryTimer); S.retryTimer = null; },
    persist() {}, render() {}, currentEditedPage: () => null,
    syncNow({ trigger }) {
      log.push({ at: at(), trigger, retrying: S.syncActivity?.kind === 'retrying' });
      record(trigger, healthy ? 'synced' : 'failed');
      if (!healthy) retry();
    },
  };
  try {
    installSyncScheduling(ctx);
    ctx.startSyncMaxAgeTimer();
    const end = T0 + seconds * 1000;
    let recovered = false;
    for (;;) {
      // His manual Sync now lands at the given second, once.
      const recoveryAt = manualRecoveryAt ?? heldAt;
      if (recoveryAt !== null && !recovered && clock.now >= T0 + recoveryAt * 1000) {
        recovered = true;
        record('manual', heldAt !== null ? 'held' : 'synced');
        S.syncActivity = { kind: 'failed' };
      }
      const due = [...timers.entries()].filter(([, t]) => t.due <= end).sort((a, b) => a[1].due - b[1].due)[0];
      if (!due) break;
      timers.delete(due[0]);
      clock.now = Math.max(clock.now, due[1].due);
      due[1].fn();
    }
    return log;
  } finally {
    Date.now = realNow;
    globalThis.setTimeout = realSet;
    globalThis.clearTimeout = realClear;
    globalThis.setInterval = realSetInterval;
    globalThis.clearInterval = realClearInterval;
  }
}

test('a healthy connection syncs once per interval the user typed', () => {
  const log = run(45, { healthy: true });
  assert.deepEqual(log.map((entry) => entry.at), [10, 20, 30, 40],
    'a 10 second setting syncs every 10 seconds, never every 20');
});

test('a dead connection backs off instead of retrying at one pace', () => {
  const log = run(500);
  const age = log.filter((entry) => entry.trigger === 'auto-age');
  assert.deepEqual(age.map((entry) => entry.at), [10, 130, 170, 250, 410],
    'the shared retry owns the connection first, then each failure doubles the wait');
  assert.equal(age.some((entry) => entry.retrying), false,
    'no age attempt lands while the shared retry is pending');
  assert.ok(age.length > 1, 'a failed state never stops the self-sync for good');
});

test('a manual recovery ends the backoff, whether it synced or held', () => {
  // Dead connection for the first minute, then he taps Sync now and it gets
  // through: automatic sync must resume his interval, not wait out the
  // doubling. Same when the attempt ends held rather than clean.
  const synced = run(120, { manualRecoveryAt: 60 });
  const afterRecovery = synced.filter((entry) => entry.at > 60 && entry.trigger === 'auto-age');
  assert.ok(afterRecovery.length > 0, 'self-sync keeps running after the recovery');
  const gap = afterRecovery[0].at - 60;
  assert.ok(gap <= 20, `resumes at about the typed interval, got ${gap}s`);

  const held = run(120, { heldAt: 60 });
  const afterHeld = held.filter((entry) => entry.at > 60 && entry.trigger === 'auto-age');
  assert.ok(afterHeld.length > 0, 'a held recovery does not stop the self-sync');
  assert.ok(afterHeld[0].at - 60 <= 20, 'and it is not left backed off');
});
