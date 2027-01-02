// PIXIE features/pages/sync/presence-guard: Fresh own-presence reads, first registration, and the deactivation guard before upload.
// Installed by sync-session.mjs on the shared ctx and S (the one
// mutable session state object). Cross-module calls go through
// ctx; no module keeps a private copy of another module's state.

// ctx-contract: requires=ACTIVE_WINDOW_MS,deviceId,deviceName,lifecycle,rememberCard,state,syncPresence install-requires=state provides=ensureOwnPresence,readOwnPresence,requireActive
export function installPresenceGuard(ctx) {
  const S = ctx.state;
async function readOwnPresence() {
  const card = ctx.rememberCard(await ctx.lifecycle.readPresence(ctx.deviceId, { fresh: true }), true);
  if (card?.active) S.activeCheckedAt = Date.now(); // fresh stat also covers next upload window
  return card;
}
async function ensureOwnPresence() {
  if (S.presenceKnown) return S.ownCard;
  if (!S.presenceEnsurePromise) {
    S.presenceEnsurePromise = (async () => {
      const card = await ctx.readOwnPresence();
      if (!card) {
        return ctx.syncPresence({
          lastSyncAt: new Date().toISOString(), knownExisting: null,
        });
      }
      const requestedName = ctx.deviceName();
      if (requestedName && requestedName !== 'Unnamed device' && card.name !== requestedName) {
        return ctx.syncPresence({ knownExisting: card });
      }
      return card;
    })().finally(() => { S.presenceEnsurePromise = null; });
  }
  return S.presenceEnsurePromise;
}
// Fresh deactivation check before upload: read-only (one scoped
// revision stat when the card is unchanged), never a heartbeat
// write on the upload critical path. A missing card is created
// once. The result covers one sync window (see ACTIVE_WINDOW_MS).
async function requireActive(action, { force = false } = {}) {
  if (!force && Date.now() - S.activeCheckedAt < ctx.ACTIVE_WINDOW_MS && S.presenceKnown && S.ownActive) return;
  if (!S.activeCheckPromise) {
    S.activeCheckPromise = (async () => {
      let card = S.presenceKnown ? await ctx.readOwnPresence() : await ctx.ensureOwnPresence();
      if (!card) card = await ctx.syncPresence({ lastSyncAt: new Date().toISOString(), knownExisting: null });
      if (!card.active) {
        S.activeCheckedAt = 0;
        throw new Error(`This device is deactivated, so ${action} is blocked. Review with Pull, then explicitly reactivate this device before uploading. Your local edits are preserved.`);
      }
      S.activeCheckedAt = Date.now();
    })().finally(() => { S.activeCheckPromise = null; });
  }
  return S.activeCheckPromise;
}

  Object.assign(ctx, { readOwnPresence, ensureOwnPresence, requireActive });
}
