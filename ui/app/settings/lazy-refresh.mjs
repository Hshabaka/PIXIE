// PIXIE ui/app/settings/lazy-refresh: the once-per-visit refreshes a Settings tab triggers - the tag definitions and the device list.
// Extracted from settings-render.mjs. ctx and the state are passed in, so
// the rules read the live state instead of a captured closure.
export function maybeRefreshTags({ ctx, S, signedIn }) {
  if (S.activeSection !== 'tags') { S.tagRefreshVisit = false; return; }
  if (S.tagRefreshVisit || S.tagRefreshInFlight) return;
  if (!signedIn || S.syncing) return;
  S.tagRefreshVisit = true;
  S.tagRefreshInFlight = true;
  void Promise.resolve(ctx.refreshTags())
    .catch(() => null)
    .finally(() => { S.tagRefreshInFlight = false; });
}

export function maybeRefreshDevices({ ctx, S, signedIn }) {
  if (S.activeSection !== 'advanced' || S.deviceRefreshRequested || S.cards.length) return;
  if (!signedIn || S.syncing) return;
  S.deviceRefreshRequested = true;
  void ctx.settingsAction('Refresh devices', ctx.refreshDevices);
}
