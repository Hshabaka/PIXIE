// PIXIE features/pages/sync/operations: Measured sync-all, conflict resolution, and devices refresh operations.
// Installed by sync-session.mjs on the shared ctx and S (the one
// mutable session state object). Cross-module calls go through
// ctx; no module keeps a private copy of another module's state.
import { PROOF_PAGE_ID } from '../page-library.mjs';

export function installOperations(ctx) {
  const S = ctx.state;
// One measured sync: Pull then Push of dirty pages. Diagnostics
// account for the whole total (pull + push + other), with request
// counts per phase, so no seconds are unexplained.
async function syncAllInner() {
  const started = performance.now();
  const requestsBefore = ctx.requestSnapshot();
  // Overlap the fresh active check with the Pull index request
  // when an upload is already pending: one round trip, not two
  // serial phases. No dirty page = no active check at all, so
  // warm no-change sync stays exactly one scoped index request.
  ctx.rememberLocallyAuthoredUnknownTags();
  const deferredBeforeSync = ctx.acknowledgementDebt();
  S.ownAppendAckDebt = false;
  const dirtyBefore = ctx.engine.dirtyIds(PROOF_PAGE_ID).length > 0;
  const activeStarted = performance.now();
  let activeMs = 0;
  const activePromise = dirtyBefore
    ? ctx.requireActive('Push', { force: true })
      .then(() => null, (error) => error)
      .finally(() => { activeMs = Math.round(performance.now() - activeStarted); })
    : null;
  const pullResult = await ctx.pull();
  if (activePromise) {
    const activeError = await activePromise;
    if (activeError instanceof Error) throw activeError;
  }
  // Tag definitions are display data, not part of the page
  // Pull critical path. Ids referenced by synced base pages
  // (including unchanged pages and held remote revisions) earn
  // one background scoped refresh after this sync returns;
  // this also repairs a definition missed/failed on first
  // sight. Locally authored unknown ids are excluded, known
  // and proved-absent ids cost zero, and the assignment stays
  // preserved/visible on the page while the label refreshes.
  ctx.rememberLocallyAuthoredUnknownTags();
  const syncedReferencedTagIds = [
    ...ctx.engine.listBase(),
    ...Object.values(pullResult.heldEntries ?? {}).map((entry) => entry.page),
  ].filter((page) => page && !page.deleted)
    .flatMap((page) => page.tags)
    .filter((id) => !S.locallyAuthoredUnknownTagIds.has(id));
  // Phase 1 ends when both the Pull index and the overlapped
  // fresh active guard finish. The guard wait beyond Pull is
  // named activeWaitMs, never unexplained other time.
  const tagRefreshMs = 0;
  const phase1Ms = Math.round(performance.now() - started);
  const activeWaitMs = Math.max(0, phase1Ms - pullResult.durationMs - tagRefreshMs);
  const pushStarted = performance.now();
  const pushes = await ctx.pushDirty();
  // A deferred watermark debt must not starve behind a stream of
  // fetched/dirty syncs, but it also must not tax the ordinary
  // edit sync: once this sync's pushes leave the device clean,
  // the acknowledgement finishes in the background (one
  // trash-index, sequence content only if its revision moved,
  // presence write only if appliedOp advances). The edit sync
  // returns at its ordinary budget; cleanup remains guarded
  // until the ack actually lands.
  let postPushWatermark = null;
  if ((deferredBeforeSync || S.ownAppendAckDebt) && ctx.acknowledgementDebt() && ctx.cleanForAcknowledgement()
      && !pushes.some((result) => ['conflict', 'held', 'pending-operation'].includes(result.status))) {
    ctx.scheduleBackgroundAck();
    postPushWatermark = { checked: false, scheduled: true };
  }
  const tagRefreshScheduled =
    ctx.scheduleBackgroundTagRefresh(syncedReferencedTagIds) !== null;
  const pushMs = Math.round(performance.now() - pushStarted);
  const otherMs = Math.max(0, Math.round(performance.now() - started) - phase1Ms - pushMs);
  const totalMs = phase1Ms + pushMs + otherMs;
  const relatedResults = pushes.flatMap((result) => result.relatedResults ?? [])
    .filter((related) => !pushes.some((result) => result.page?.id === related.page.id));
  const conflictResults = [
    ...pushes.filter((result) => result.status === 'conflict'),
    ...relatedResults.filter((result) => result.status === 'conflict'),
  ];
  const pendingResults = pushes.filter((result) => result.status === 'pending-operation');
  return {
    pull: pullResult,
    pushes,
    pushed: [...pushes, ...relatedResults]
      .filter((result) => ['synced', 'merged'].includes(result.status)).length,
    pendingOperations: S.pendingOps.map((op) => ({ ...op })),
    pendingResults,
    conflicts: conflictResults,
    held: [...S.heldIds],
    durationMs: totalMs,
    timings: {
      pullMs: pullResult.durationMs,
      activeMs,
      activeWaitMs,
      tagRefreshMs,
      phase1Ms,
      pushMs,
      otherMs,
      totalMs,
    },
    requests: ctx.requestDelta(requestsBefore),
    appliedOp: S.appliedOp,
    ownName: S.ownName,
    tagRefresh: null,
    tagRefreshScheduled,
    tagRefreshWarning: '',
    tagHeld: ctx.tagSession.heldIssues(),
    tagUnknownIds: ctx.tagSession.unknownIds(),
    postPushWatermark,
    deferredWatermarkCheck: ctx.acknowledgementDebt(),
  };
}

async function resolvePageInner(page) {
  const conflict = S.conflicts.get(page.id);
  if (!conflict) throw new Error('No conflict is waiting for this page.');
  const started = performance.now();
  const requestsBefore = ctx.requestSnapshot();
  ctx.engine.setLocal(page);
  const relationBlock = ctx.blockingRelationIssues(page);
  if (relationBlock.length) {
    const result = ctx.relationConflict(page, relationBlock);
    S.conflicts.set(page.id, result);
    S.heldIds.add(page.id);
    return {
      ...result, durationMs: Math.round(performance.now() - started),
      requests: ctx.requestDelta(requestsBefore), appliedOp: S.appliedOp,
    };
  }
  await ctx.store.ensureLayout();
  const [, remoteBefore] = await Promise.all([
    ctx.requireActive('final-version upload'),
    // Conflict detection already reviewed the exact remote
    // revision (or reviewed absence). The conditional resolve
    // PUT guards any later writer, so re-reading is redundant.
    conflict.remote ? { page: conflict.remote, rev: conflict.remoteRev, id: conflict.remoteId ?? S.pullItemIds.get(page.id) ?? null } : null,
  ]);
  const hadBaseBefore = Boolean(ctx.engine.basePage(page.id));
  const predicted = conflict.remoteRev === null && page.deleted
    ? null : ctx.predictedTransition(page, remoteBefore, hadBaseBefore);
  const { result, allocationOutcome } = await ctx.writeWithAllocation(
    predicted,
    () => ctx.engine.resolveWith(page, conflict.remoteRev, {
      knownItemId: conflict.remoteId ?? S.pullItemIds.get(page.id) ?? null,
    }),
  );
  if (result.status === 'conflict') {
    S.conflicts.set(page.id, result);
    return {
      ...result, durationMs: Math.round(performance.now() - started),
      requests: ctx.requestDelta(requestsBefore), appliedOp: S.appliedOp,
    };
  }
  S.conflicts.delete(page.id);
  S.heldIds.delete(page.id);
  S.pullHeldEntries.delete(page.id); // explicit final supersedes held remote copy
  const { appended, warning, pendingOperation } = await ctx.queueFinish(() => ctx.finish(remoteBefore, page, hadBaseBefore, {
    allocationOutcome,
    acknowledgeWatermark: conflict.conflicts?.some(
      (item) => item.reason === 'delete-vs-edit',
    ) || conflict.reason === 'remote-deleted',
  }));
  if (result.rev) {
    if (!S.pullIndex) S.pullIndex = new Map();
    S.pullIndex.set(page.id, result.rev);
    if (result.id) S.pullItemIds.set(page.id, result.id);
  }
  const relatedResults = page.deleted
    ? await ctx.reparentChildrenAfterDelete(page) : [];
  return ctx.withRelatedResults({
    ...result,
    status: pendingOperation ? 'pending-operation' : result.status,
    page, appended, warning, pendingOperation,
    durationMs: Math.round(performance.now() - started),
    requests: ctx.requestDelta(requestsBefore), appliedOp: S.appliedOp,
  }, relatedResults, started, requestsBefore);
}

async function refreshDevicesInner() {
  await ctx.store.ensureLayout();
  const [cards, operations, snapshots] = await Promise.all([
    ctx.lifecycle.readPresenceCards(),
    ctx.lifecycle.readOperations(),
    ctx.lifecycle.readSnapshots(),
  ]);
  let own = cards.find((card) => card.deviceId === ctx.deviceId) ?? null;
  if (own) ctx.rememberCard(own);
  // readSnapshots content-verifies its highest entry, so this
  // coverage can be reused by a following cleanup.
  if (snapshots.length) {
    S.verifiedSnapshotSeq = Math.max(
      S.verifiedSnapshotSeq ?? 0, snapshots.at(-1).snapshot.throughSeq ?? 0,
    );
  }
  const requestedName = ctx.deviceName();
  const nameMismatch = own && requestedName && requestedName !== 'Unnamed device'
    && own.name !== requestedName;
  // Devices refresh already read operations, sequence, and
  // snapshots. A clean current device acknowledges that exact
  // watermark with no extra reads and a presence write only if
  // appliedOp advances. Dirty/held/conflict/pending work keeps
  // the old card, so cleanup stays guarded.
  const watermark = ctx.lifecycle.knownOperationWatermark({ operations, snapshots });
  const clean = ctx.cleanForAcknowledgement();
  const beforeAppliedOp = S.appliedOp;
  if (!own || nameMismatch || S.appliedOp > (own?.appliedOp ?? 0)
      || (clean && watermark > (own?.appliedOp ?? 0))) {
    own = clean
      ? await ctx.syncPresence({ knownWatermark: watermark, knownExisting: own })
      : await ctx.syncPresence({
        lastSyncAt: own ? null : new Date().toISOString(), knownExisting: own,
      });
    const index = cards.findIndex((card) => card.deviceId === ctx.deviceId);
    if (index >= 0) cards[index] = own; else cards.push(own);
    if (clean) S.deferredWatermarkCheck = false;
  } else if (clean) {
    S.deferredWatermarkCheck = false;
  }
  return {
    cards, operations, snapshots, appliedOp: S.appliedOp, ownActive: S.ownActive, ownName: S.ownName,
    watermarkCheck: {
      checked: true, watermark, advanced: S.appliedOp > beforeAppliedOp,
      deferred: S.deferredWatermarkCheck,
    },
    deferredWatermarkCheck: S.deferredWatermarkCheck,
  };
}

  Object.assign(ctx, { syncAllInner, resolvePageInner, refreshDevicesInner });
}
