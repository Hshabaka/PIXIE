// PIXIE ui/app/sync/scheduling: auto-sync debounce and editor save.
// Installed by sync-operations.mjs on shared ctx/S; conflict/held
// work is never rescheduled into an oscillation.
import {
  nextAgeCheckDelayMs, shouldScheduleAutoSync, shouldSettleAutoSync, shouldSyncOnAge,
} from '../../../features/pages/sync-status.mjs';

// ctx-contract: requires=clearRetryTimers,currentEditedPage,isSignedIn,persistSoon,render,session,state,syncNow install-requires=isSignedIn,session,state provides=checkSyncMaxAge,saveLocal,scheduleAutoSync,settleAutoSync,startSyncMaxAgeTimer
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
  ctx.persistSoon();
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
  // While the shared retry is pending it owns the connection; the age
  // check waits its turn rather than stacking a second attempt on it.
  if (S.syncActivity?.kind === 'retrying') return;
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
// 30s tick made 1-29 seconds behave as 30. Each fire arms the next one for
// the time actually left until the last sync is old enough, so a 10 second
// setting syncs every 10 seconds rather than every 20. A failed self-sync
// doubles the wait each time (its own backoff, capped at ten minutes); the
// shared retry timer is untouched, and a check never starts on top of a
// sync that is still running.
// Consecutive auto-age failures, counted once per failed attempt. The
// shared retry writes its own 'retry' entries between them; those neither
// reset the count nor stand in for a success, so a dead connection keeps
// backing off instead of restarting at the first step every time a retry
// lands. Only a successful auto-age sync clears it.
function ageFailureCount() {
  // A successful sync of any kind ends the backoff: a manual Sync now that
  // works must put automatic sync back on his interval, not leave it
  // waiting out the doubling.
  const newestOutcome = (S.syncHistory ?? [])[0]?.outcome;
  if (newestOutcome === 'synced' || newestOutcome === 'held') {
    S.syncMaxAgeFailures = 0;
    S.syncMaxAgeFailedAt = null;
    return 0;
  }
  const newest = (S.syncHistory ?? []).find((entry) => entry.trigger === 'auto-age');
  if (!newest) return S.syncMaxAgeFailures ?? 0;
  if (newest.outcome !== 'failed') {
    S.syncMaxAgeFailures = 0;
    S.syncMaxAgeFailedAt = null;
    return 0;
  }
  if (newest.at !== S.syncMaxAgeFailedAt) {
    S.syncMaxAgeFailures = Math.min((S.syncMaxAgeFailures ?? 0) + 1, 6);
    S.syncMaxAgeFailedAt = newest.at;
  }
  return S.syncMaxAgeFailures ?? 1;
}
function armSyncMaxAge() {
  clearTimeout(S.syncMaxAgeTimer);
  S.syncMaxAgeTimer = null;
  const delay = nextAgeCheckDelayMs({
    value: S.settings.syncMaxAgeValue,
    unit: S.settings.syncMaxAgeUnit,
    lastSyncAt: lastSyncedAt(),
    now: Date.now(),
    failures: ageFailureCount(),
  });
  if (!delay) return;
  S.syncMaxAgeTimer = setTimeout(() => {
    checkSyncMaxAge();
    armSyncMaxAge();
  }, delay);
}
function startSyncMaxAgeTimer() {
  armSyncMaxAge();
}
function scheduleSave() {
  clearTimeout(S.saveTimer);
  S.saveTimer = setTimeout(() => ctx.saveLocal(), 250);
}

  Object.assign(ctx, {
    scheduleAutoSync, saveLocal, settleAutoSync,
    checkSyncMaxAge, startSyncMaxAgeTimer,
  });
}
