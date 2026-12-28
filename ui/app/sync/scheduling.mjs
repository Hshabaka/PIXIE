// PIXIE ui/app/sync/scheduling: auto-sync debounce and editor save.
// Installed by sync-operations.mjs on shared ctx/S; conflict/held
// work is never rescheduled into an oscillation.
import { shouldScheduleAutoSync, shouldSettleAutoSync } from '../../../features/pages/sync-status.mjs';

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
function scheduleSave() {
  clearTimeout(S.saveTimer);
  S.saveTimer = setTimeout(() => ctx.saveLocal(), 250);
}

  Object.assign(ctx, { scheduleAutoSync, saveLocal, scheduleSave, settleAutoSync });
}
