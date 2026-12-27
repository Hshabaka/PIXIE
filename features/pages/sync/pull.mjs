// PIXIE features/pages/sync/pull: Scoped delta Pull: index, changed pages, watermark acknowledgement, held/conflict state.
// Installed by sync-session.mjs on the shared ctx and S (the one
// mutable session state object). Cross-module calls go through
// ctx; no module keeps a private copy of another module's state.


export function installPull(ctx) {
  const S = ctx.state;
async function pullInner() {
  const started = performance.now();
  const requestsBefore = ctx.requestSnapshot();
  const timings = { layoutMs: 0, pendingMs: 0, presenceMs: 0, indexMs: 0, fetchMs: 0, watermarkMs: 0 };
  let phase = performance.now();
  await ctx.store.ensureLayout();
  timings.layoutMs = Math.round(performance.now() - phase);

  let appended = [];
  let pendingWarning = '';
  if (S.pendingOps.length) {
    phase = performance.now();
    try {
      // Pending-record retry is a write: fresh active guard
      // first, so a deactivated device writes nothing on Pull.
      await ctx.requireActive('delete/restore log append', { force: true });
      appended = await ctx.appendPending();
    } catch (error) {
      pendingWarning = `Delete/restore operation record is still pending and will retry: ${error.message}`;
    }
    timings.pendingMs = Math.round(performance.now() - phase);
  }

  // Start the sequence-cache refresh as soon as Pull proves a
  // delete/restore/absent signal, overlapping trash/sequence
  // reads with the remaining page fetches instead of paying
  // them serially after Pull (live detection was 3590ms/5).
  // This is read-only accounting; acknowledgement still waits
  // for the clean/held decision below.
  let watermarkPromise = null;
  const startWatermark = () => {
    ctx.startPresenceIdentity();
    if (ctx.cleanForAcknowledgement()) ctx.startPresenceRefresh();
    watermarkPromise ??= ctx.lifecycle.readOperationWatermark().then(
      (watermark) => ({ watermark }),
      (error) => ({ error }),
    );
  };
  // A pre-existing deferred debt must not tax an ordinary
  // fetched Pull: live mobile tag/date Pull paid 2233ms/4
  // Graph (device stat + trash-index overlapped with the two
  // page requests) even though appliedOp already equalled the
  // watermark. Only a no-fetch Pull starts the debt check
  // inline; a fetched ordinary page leaves the debt for the
  // background ack after sync returns. Lifecycle signals still
  // start immediately and overlap page fetches. Cleanup stays
  // guarded by the presence card until that ack lands.
  let result;
  try {
    result = await ctx.engine.pull({
      onOperationSignal: startWatermark,
      onNoFetch: () => {
        if (ctx.acknowledgementDebt() && !ctx.dirtyPageIds().length && !S.ackPromise) {
          startWatermark();
        }
      },
    });
  } catch (error) {
    // Sibling pages may already have applied a lifecycle
    // transition before the failure; owe a watermark check so
    // acknowledgement cannot strand at the old appliedOp.
    S.deferredWatermarkCheck = true;
    S.sequenceRefreshNeeded = true;
    S.pullIndexComplete = false;
    throw error;
  }
  timings.indexMs = result.timings?.indexMs ?? 0;
  timings.fetchMs = result.timings?.fetchMs ?? 0;

  // Request budget: warm no-change Pull is one scoped
  // pages-index request; an ordinary remote edit is index +
  // changed page content only. A delete/restore/newly-absent
  // signal acknowledges immediately when clean; a held or
  // conflicting lifecycle signal still refreshes the sequence
  // cache (trash index + sequence content, no presence
  // acknowledgement), so a later delete/restore resolution
  // allocates warm instead of paying a stale-sequence 412,
  // resolve listing, and re-warm. A clean fetched
  // Pull with no signal may still hide a net-zero delete+restore
  // pair, so it owes exactly one deferred watermark check merged
  // into a later sync; ordinary no-change syncs without that
  // debt never read trash/. Local pending/held/conflict work
  // never acknowledges and keeps the debt for a clean later sync.
  const lifecycleNeeded = result.operationReview?.needed === true;
  const requestedName = ctx.deviceName();
  const nameChanged = S.presenceKnown && requestedName
    && requestedName !== 'Unnamed device' && S.ownName && requestedName !== S.ownName;
  const clean = ctx.cleanForAcknowledgement(result.held);
  const deferredBefore = ctx.acknowledgementDebt();
  let watermarkCheck = {
    deferred: deferredBefore, checked: false, watermark: null, advanced: false,
  };
  if (clean && S.ackPromise && !lifecycleNeeded) {
    // A background ack from the previous edit sync is already
    // paying this debt; await it rather than reading trash/
    // again. If it skipped or failed, the debt remains and the
    // inline path below retries it in this clean Pull.
    const ack = await S.ackPromise;
    if (!ctx.acknowledgementDebt()) {
      watermarkCheck = {
        deferred: true, checked: true, background: true,
        watermark: ack?.watermark ?? S.appliedOp,
        advanced: ack?.advanced ?? false,
      };
    }
  }
  if (clean && (lifecycleNeeded || (deferredBefore && !result.pulled?.length)) && !watermarkCheck.checked) {
    phase = performance.now();
    try {
      const beforeAppliedOp = S.appliedOp;
      const settled = watermarkPromise ? await watermarkPromise : null;
      if (settled?.error) throw settled.error;
      const watermark = settled?.watermark ?? await ctx.lifecycle.readOperationWatermark();
      S.sequenceRefreshNeeded = false;
      if (S.presenceIdentityPromise) await S.presenceIdentityPromise;
      if (S.presenceRefreshPromise) {
        const refreshed = await S.presenceRefreshPromise;
        if (refreshed?.error) throw refreshed.error;
      }
      if (!S.ownActive) throw new Error('this device is deactivated; acknowledgement deferred');
      await ctx.syncPresence({
        knownWatermark: watermark,
        knownExisting: S.ownCard ?? undefined,
      });
      S.deferredWatermarkCheck = false;
      watermarkCheck = {
        deferred: deferredBefore, checked: true, watermark,
        advanced: S.appliedOp > beforeAppliedOp,
      };
    } catch (error) {
      // Page content already landed; keep the debt and name the
      // failure instead of failing the whole Pull or acking.
      S.deferredWatermarkCheck = true;
      pendingWarning = [pendingWarning,
        `Delete/restore operation check is still pending and will retry: ${error.message}`]
        .filter(Boolean).join(' ');
      watermarkCheck = { ...watermarkCheck, failed: true };
    }
    timings.watermarkMs = Math.round(performance.now() - phase);
  } else if (lifecycleNeeded) {
    phase = performance.now();
    try {
      const settled = watermarkPromise ? await watermarkPromise : null;
      if (settled?.error) throw settled.error;
      const watermark = settled?.watermark ?? await ctx.lifecycle.readOperationWatermark();
      S.sequenceRefreshNeeded = false;
      S.deferredWatermarkCheck = true;
      watermarkCheck = {
        deferred: true, checked: true, watermark,
        advanced: false, sequenceRefreshed: true,
      };
    } catch (error) {
      S.deferredWatermarkCheck = true;
      pendingWarning = [pendingWarning,
        `Delete/restore operation check is still pending and will retry: ${error.message}`]
        .filter(Boolean).join(' ');
      watermarkCheck = { ...watermarkCheck, deferred: true, failed: true };
    }
    timings.watermarkMs = Math.round(performance.now() - phase);
  } else if (!S.presenceKnown) {
    phase = performance.now();
    await ctx.ensureOwnPresence();
    timings.presenceMs = Math.round(performance.now() - phase);
  } else if (nameChanged && clean) {
    phase = performance.now();
    await ctx.syncPresence();
    timings.presenceMs = Math.round(performance.now() - phase);
  }
  // A background ack proved a watermark read before this Pull,
  // so a page fetched here can still hide a newer net-zero pair
  // and owes a fresh deferred check.
  if ((!watermarkCheck.checked || watermarkCheck.background)
      && clean && result.pulled?.length && S.appliedOp > 0) {
    S.deferredWatermarkCheck = true;
    S.sequenceRefreshNeeded = true;
    watermarkCheck = { ...watermarkCheck, deferred: true };
  }

  S.heldIds = new Set(result.held);
  S.pullIndexComplete = true;
  S.pullIndex = new Map((result.index ?? []).map((entry) => [entry.id, entry.rev]));
  S.pullItemIds = new Map((result.index ?? []).map((entry) => [entry.id, entry.itemId ?? null]));
  S.pullHeldEntries = new Map(Object.entries(result.heldEntries ?? {}));
  return {
    ...result,
    appended,
    pendingOps: S.pendingOps.map((op) => ({ ...op })),
    warning: pendingWarning,
    durationMs: Math.round(performance.now() - started),
    timings,
    requests: ctx.requestDelta(requestsBefore),
    appliedOp: S.appliedOp,
    ownActive: S.ownActive,
    ownName: S.ownName,
    tagHeld: ctx.tagSession.heldIssues(),
    tagUnknownIds: ctx.tagSession.unknownIds(),
    watermarkCheck,
    deferredWatermarkCheck: ctx.acknowledgementDebt(),
  };
}

  Object.assign(ctx, { pullInner });
}
