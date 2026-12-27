// PIXIE ui/app/sync/scheduling: auto-sync debounce and editor save.
// Installed by sync-operations.mjs on shared ctx/S; conflict/held
// work is never rescheduled into an oscillation.
import { shouldScheduleAutoSync } from '../../../features/pages/sync-status.mjs';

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
function scheduleSave() {
  clearTimeout(S.saveTimer);
  S.saveTimer = setTimeout(() => ctx.saveLocal(), 250);
}

  Object.assign(ctx, { scheduleAutoSync, saveLocal, scheduleSave });
}
