// PIXIE ui/app/sync/scheduling: auto-sync debounce and editor save.
// Installed by sync-operations.mjs on shared ctx/S; conflict/held
// work is never rescheduled into an oscillation.
import {
  shouldScheduleAutoSync, shouldSettleAutoSync, shouldSyncOnAge,
} from '../../../features/pages/sync-status.mjs';

export function installSyncScheduling(ctx) {
  const { session, isSignedIn } = ctx;
  const S = ctx.state;
function scheduleAutoSync() {
  clearTimeout(S.syncTimer);
  if (S.settings.autoSync && isSignedIn()) {
    if (!navigator.onLine) {
      S.syncActivity = { kind: 'offline' };
    } else if (shouldScheduleAutoSync(session.reviewState())) {
      ctx.clearRetryTimers();
      if (S.syncActivity?.kind === 'retrying' || S.syncActivity?.kind === 'failed') S.syncActivity = null;
      S.syncTimer = setTimeout(
        () => { void ctx.syncNow({ trigger: 'auto' }); },
        S.settings.syncDebounceSeconds * 1000,
      );
    }
    // Conflict/held dirty work is preserved for its explicit
    // on-screen choice. Scheduling it again would oscillate
    // Conflict <-> Syncing and flicker/rebuild on mobile.
  }
}
function saveLocal({ schedule = true } = {}) {
  const page = ctx.currentEditedPage();
  if (page) session.setLocal(page);
  ctx.persist();
  if (schedule) ctx.scheduleAutoSync();
  else clearTimeout(S.syncTimer);
  ctx.render();
}
// An operation clears the debounce when it starts, so an edit made while
// it ran has no timer left. Every settle path calls this once it is no
// longer busy. Only a clean settle reschedules: a failed or retrying
// attempt keeps its own backoff instead of the debounce.
function settleAutoSync() {
  const allowed = shouldSettleAutoSync({
    activity: S.syncActivity,
    syncing: S.syncing,
    quarantineResolving: S.quarantineResolving,
  });
  if (allowed) scheduleAutoSync();
}
// A device syncs on its own when its last sync is older than the interval
// he set in Sync & backup. The last sync is the newest entry in Recent
// syncs, so this needs no extra request; 0 means off.
function lastSyncedAt() {
  const newest = S.syncHistory?.[0];
  return newest ? Date.parse(newest.at) : null;
}
function checkSyncMaxAge() {
  const due = shouldSyncOnAge({
    autoSync: S.settings.autoSync,
    value: S.settings.syncMaxAgeValue,
    unit: S.settings.syncMaxAgeUnit,
    lastSyncAt: lastSyncedAt(),
    now: Date.now(),
    syncing: S.syncing,
    quarantineResolving: S.quarantineResolving,
    signedIn: isSignedIn(),
    online: navigator.onLine,
  });
  if (due) void ctx.syncNow({ trigger: 'auto-age' });
}
// The check runs on the interval he typed, not on a fixed tick: a fixed
// 30s tick made 1-29 seconds behave as 30. Seconds start at 10, the row
// says so, and 0 leaves no timer at all. One timer for the open app; it
// re-arms only after the check returns, so a running sync is never
// stacked on, and a failed attempt doubles the wait instead of retrying
// at the same pace.
function syncMaxAgeDelayMs() {
  const value = Number(S.settings.syncMaxAgeValue) || 0;
  if (value <= 0) return 0;
  if (S.settings.syncMaxAgeUnit === 'seconds') return Math.max(10, value) * 1000;
  return value * 60_000;
}
function startSyncMaxAgeTimer() {
  clearTimeout(S.syncMaxAgeTimer);
  S.syncMaxAgeTimer = null;
  const arm = (delay) => {
    S.syncMaxAgeTimer = setTimeout(() => {
      ctx.checkSyncMaxAge();
      const base = syncMaxAgeDelayMs();
      if (!base) { S.syncMaxAgeTimer = null; return; }
      arm(S.syncActivity?.kind === 'failed' ? Math.min(base * 2, 600_000) : base);
    }, delay);
  };
  const base = syncMaxAgeDelayMs();
  if (base) arm(base);
}
function scheduleSave() {
  clearTimeout(S.saveTimer);
  S.saveTimer = setTimeout(() => ctx.saveLocal(), 250);
}

  Object.assign(ctx, {
    scheduleAutoSync, saveLocal, scheduleSave, settleAutoSync,
    checkSyncMaxAge, startSyncMaxAgeTimer,
  });
}
