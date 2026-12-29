// PIXIE ui/app/sync/after-sync: what a finished sync still owes - the device name it learned, the pending tag and acknowledgement follow-ups, and when the next auto sync is due.
// Extracted from run.mjs. ctx, S and the session are passed in.
import { shouldScheduleAutoSync } from '../../../features/pages/sync-status.mjs';
import { normalizeSettings } from '../../../features/settings/settings-model.mjs';

export function afterSuccessfulSync({ ctx, S, session }) {
    if (!S.settings.deviceName && session.status().ownName) {
      S.settings = normalizeSettings({ ...S.settings, deviceName: session.status().ownName });
    }
    S.retryAttempt = 0;
    S.syncActivity = null; // pill re-derives from current state
    ctx.persist();
    if (session.status().tagRefreshPending) {
      void session.whenTagsRefreshed().then((tagResult) => {
        if (tagResult?.warning) {
          ctx.setDiagnostics(`${S.lastMetrics} ${tagResult.warning} It will retry on the next sync.`);
        }
        ctx.persist(); ctx.render();
      });
    }
    if (session.status().ackPending) {
      // Background acknowledgement landed after this sync
      // reported: persist the cleared debt/appliedOp and show
      // it. If the app closes first, the persisted debt is
      // repaid by a later clean sync.
      void session.whenAcknowledged().then(() => { ctx.persist(); ctx.render(); });
    }

  void ctx.mirrorInBackground();
}

export function scheduleNextAutoSync({ ctx, S, session, isSignedIn, settled }) {
    if (settled && !S.queuedResolvePage && !S.queuedSyncTrigger
      && !S.syncActivity && S.settings.autoSync && isSignedIn() && navigator.onLine
      && shouldScheduleAutoSync(session.reviewState())) {
      clearTimeout(S.syncTimer);
      S.syncTimer = setTimeout(
        () => { void ctx.syncNow({ trigger: 'auto' }); },
        S.settings.syncDebounceSeconds * 1000,
      );
    }
}
