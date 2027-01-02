// PIXIE features/pages/sync/background: Presence acknowledgement plus guarded background ack/tag-refresh work off the ordinary sync path.
// Installed by sync-session.mjs on the shared ctx and S (the one
// mutable session state object). Cross-module calls go through
// ctx; no module keeps a private copy of another module's state.

// ctx-contract: requires=acknowledgementDebt,backgroundGuard,backgroundMaxRetries,backgroundRetryMs,cleanForAcknowledgement,deviceId,deviceName,lifecycle,onBackgroundSettled,rememberCard,startPresenceIdentity,startPresenceRefresh,state,tagSession install-requires=state provides=runBackgroundGuarded,scheduleBackgroundAck,scheduleBackgroundTagRefresh,syncPresence
export function installBackground(ctx) {
  const S = ctx.state;
async function syncPresence({ lastSyncAt = null, acknowledgeWatermark = false, knownWatermark = null, fresh = false, knownExisting = undefined } = {}) {
  const card = knownWatermark !== null
    ? await ctx.lifecycle.acknowledgeKnownWatermark({
      deviceId: ctx.deviceId, name: ctx.deviceName(), appliedOp: S.appliedOp,
      watermark: knownWatermark, knownExisting,
    })
    : acknowledgeWatermark
    ? await ctx.lifecycle.acknowledgeOperationWatermark({
      deviceId: ctx.deviceId, name: ctx.deviceName(), appliedOp: S.appliedOp, lastSyncAt,
    })
    : await ctx.lifecycle.upsertPresence({
      deviceId: ctx.deviceId, name: ctx.deviceName(), appliedOp: S.appliedOp, lastSyncAt, fresh, knownExisting,
    });
  return ctx.rememberCard(card, !knownExisting || card.rev !== knownExisting.rev);
}
// Deferred-watermark acknowledgement off the ordinary-edit
// critical path. Live ordinary edit with ack debt paid
// 2576ms/6 Graph: trash-index read in Pull, the same trash-index
// again post-push, then a serial presence write. The debt is
// accounting only and cleanup stays guarded until the ack
// lands, so it can finish in the background: the edit sync
// itself returns at the ordinary 3-request budget (active stat,
// pages index, page PUT). Safety is unchanged: cleanliness is
// re-checked immediately before the presence write, a new edit
// or held/conflict/pending work skips the ack and keeps the
// debt, failure keeps the debt for the next clean sync, and an
// app close before it lands simply repays the persisted debt
// later. One ack at a time; a later clean Pull awaits the
// in-flight ack instead of reading trash/ a second time.
// Background work runs through the injected guard: the account
// gate is rechecked inside the cross-tab operation lock, so a
// background ack/tag refresh can never escape quarantine or
// overlap another tab's sync/mirror/resolution. Coalesced
// (foreground work in this tab, or the slot busy) retries
// after a short delay with the debt/pending marker intact;
// a gate refusal (quarantine, unknown identity, storage
// failure) stops retrying until the next foreground sync,
// which re-proves the account before scheduling again.
function runBackgroundGuarded(action) {
  return ctx.backgroundGuard(action);
}
let ackRetries = 0;
function scheduleBackgroundAck() {
  if (S.ackPromise || !ctx.acknowledgementDebt()) return S.ackPromise;
  S.ackPromise = (async () => {
    // Start after the scheduling sync has returned and taken
    // its ledger snapshot, so background requests are never
    // attributed to the ordinary edit sync they follow.
    await new Promise((resolve) => { setTimeout(resolve, 0); });
    let guarded;
    try {
      guarded = await ctx.runBackgroundGuarded(async () => {
        if (!ctx.cleanForAcknowledgement()) return { checked: false, skipped: true };
        ctx.startPresenceIdentity();
        const refreshPromise = ctx.startPresenceRefresh();
        const watermark = await ctx.lifecycle.readOperationWatermark();
        const refreshed = refreshPromise ? await refreshPromise : null;
        if (refreshed?.error) throw refreshed.error;
        if (!S.ownActive) return { checked: false, skipped: true, watermark, deactivated: true };
        if (!ctx.acknowledgementDebt()) {
          return { checked: true, watermark, advanced: false };
        }
        if (!ctx.cleanForAcknowledgement()) {
          return { checked: false, skipped: true, watermark };
        }
        const beforeAppliedOp = S.appliedOp;
        if (S.presenceIdentityPromise) await S.presenceIdentityPromise;
        if (!ctx.cleanForAcknowledgement()) {
          return { checked: false, skipped: true, watermark };
        }
        await ctx.syncPresence({
          knownWatermark: watermark,
          knownExisting: S.ownCard ?? undefined,
        });
        S.deferredWatermarkCheck = false;
        S.sequenceRefreshNeeded = false;
        return { checked: true, watermark, advanced: S.appliedOp > beforeAppliedOp };
      });
    } catch (error) {
      // Gate refusal or ack failure: debt stays for a later
      // clean foreground sync; no background retry loop.
      ackRetries = 0;
      return { checked: false, failed: true, blocked: true, warning: error.message };
    }
    if (guarded.status === 'coalesced') {
      if (ackRetries < ctx.backgroundMaxRetries && ctx.acknowledgementDebt()) {
        ackRetries += 1;
        setTimeout(() => { ctx.scheduleBackgroundAck(); }, ctx.backgroundRetryMs);
      } else {
        ackRetries = 0;
      }
      return { checked: false, skipped: true, coalesced: true };
    }
    ackRetries = 0;
    return guarded.value;
  })().finally(() => {
    S.ackPromise = null;
    ctx.onBackgroundSettled('ack');
  });
  return S.ackPromise;
}
// Live mobile remote tag/date Pull paid 3358ms/4 Graph because
// tags-index + tag content ran serially after the page fetch.
// The assignment itself is already in the fetched page file, so
// only the definition label is missing. Refresh it in the
// background: page sync returns at the ordinary remote-edit
// budget (pages-index + page content), the unknown id stays
// visible/preserved meanwhile, failure keeps pendingUnknown for
// the next sync, and the UI persists/re-renders on settle.
let tagRetries = 0;
function scheduleBackgroundTagRefresh(referencedIds) {
  const pending = ctx.tagSession.noteUnknown(referencedIds);
  if (!pending.length) return null;
  for (const id of pending) S.queuedTagRefreshIds.add(id);
  if (S.tagRefreshPromise) return S.tagRefreshPromise;
  S.tagRefreshPromise = (async () => {
    // Start after the scheduling sync returns/takes its ledger
    // snapshot, so background requests are never attributed to
    // the page Pull they follow.
    await new Promise((resolve) => { setTimeout(resolve, 0); });
    let guarded;
    try {
      guarded = await ctx.runBackgroundGuarded(async () => {
        let result = null;
        while (S.queuedTagRefreshIds.size) {
          const batch = [...S.queuedTagRefreshIds];
          S.queuedTagRefreshIds.clear();
          try {
            result = await ctx.tagSession.refreshForUnknown(batch);
            S.lastTagRefresh = result;
            S.tagRefreshWarningState = '';
          } catch (error) {
            S.tagRefreshWarningState =
              `Tag definitions could not refresh: ${error.message}`;
            result = { failed: true, warning: S.tagRefreshWarningState };
            break; // pendingUnknown stays for the next sync; no retry loop
          }
        }
        return result;
      });
    } catch (error) {
      // Gate refusal: definitions stay pending/preserved and
      // the warning names the pause; no retry until a
      // foreground sync re-proves the account.
      tagRetries = 0;
      S.tagRefreshWarningState =
        `Tag definitions could not refresh: ${error.message}`;
      return { failed: true, blocked: true, warning: S.tagRefreshWarningState };
    }
    if (guarded.status === 'coalesced') {
      // Queued ids stay queued for the retry; pendingUnknown
      // was never cleared, so nothing is lost if retries end.
      if (tagRetries < ctx.backgroundMaxRetries && S.queuedTagRefreshIds.size) {
        tagRetries += 1;
        const retryIds = [...S.queuedTagRefreshIds];
        setTimeout(() => { ctx.scheduleBackgroundTagRefresh(retryIds); }, ctx.backgroundRetryMs);
      } else {
        tagRetries = 0;
      }
      return { failed: false, coalesced: true };
    }
    tagRetries = 0;
    return guarded.value;
  })().finally(() => {
    S.tagRefreshPromise = null;
    ctx.onBackgroundSettled('tags');
  });
  return S.tagRefreshPromise;
}

  Object.assign(ctx, { syncPresence, runBackgroundGuarded, scheduleBackgroundAck, scheduleBackgroundTagRefresh });
}
