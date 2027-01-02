// PIXIE features/pages/sync/maintenance: Snapshot, guarded cleanup, retention, and weekly automation operations.
// Installed by sync-session.mjs on the shared ctx and S (the one
// mutable session state object). Cross-module calls go through
// ctx; no module keeps a private copy of another module's state.

// ctx-contract: requires=attachFailure,cleanForAcknowledgement,deviceId,engine,lifecycle,rememberCard,requestDelta,requestSnapshot,requireActive,state,store,syncPresence install-requires=state provides=cleanup,cleanupInner,createSnapshot,createSnapshotInner,previewSnapshotRetention,pruneSnapshotRetention,runAutomation
export function installMaintenance(ctx) {
  const S = ctx.state;
// Snapshot and cleanup are explicit user operations with the
// same measured ledger/history evidence as a sync: snapshot
// includes its devices review, upload, and cloud readback;
// cleanup includes its guarded reads and conditional deletes.
async function createSnapshotInner({ activeAlreadyChecked = false } = {}) {
  const started = performance.now();
  const requestsBefore = ctx.requestSnapshot();
  try {
    // Fast path: no full devices refresh. Lifecycle reads the
    // trash/backups/devices indexes in parallel and embeds the
    // operation index; prior snapshot and operation bodies are
    // not read (live v0.6.13 paid 21 Graph requests doing so).
    await ctx.store.ensureLayout();
    if (!activeAlreadyChecked) await ctx.requireActive('Create snapshot', { force: true });
    const result = await ctx.lifecycle.createSnapshot({ deviceId: ctx.deviceId, page: null });
    S.verifiedSnapshotSeq = Math.max(
      S.verifiedSnapshotSeq ?? 0, result.snapshot.throughSeq ?? 0,
    );
    const cards = result.presenceCards ?? [];
    let own = cards.find((card) => card.deviceId === ctx.deviceId) ?? null;
    if (own) ctx.rememberCard(own);
    // Preserve the old refresh side effect: a clean current
    // device acknowledges the snapshot watermark, writing its
    // card only when appliedOp actually advances. Dirty/held/
    // conflict work never acknowledges.
    const watermark = result.watermark ?? result.snapshot.throughSeq ?? 0;
    if (ctx.cleanForAcknowledgement()
        && (!own || watermark > (own.appliedOp ?? 0)
          || S.appliedOp > (own.appliedOp ?? 0))) {
      own = await ctx.syncPresence({ knownWatermark: watermark, knownExisting: own });
      const index = cards.findIndex((card) => card.deviceId === ctx.deviceId);
      if (index >= 0) cards[index] = own; else cards.push(own);
      S.deferredWatermarkCheck = false;
    }
    const devices = {
      cards,
      operations: result.operationIndex ?? [],
      snapshots: (result.priorSnapshots ?? []).map((entry) => ({
        path: entry.path, rev: entry.rev,
        snapshot: { throughSeq: entry.throughSeq ?? 0, indexed: true },
      })),
      appliedOp: S.appliedOp, ownActive: S.ownActive, ownName: S.ownName,
    };
    return {
      ...result, devices,
      durationMs: Math.round(performance.now() - started),
      requests: ctx.requestDelta(requestsBefore),
    };
  } catch (error) {
    throw ctx.attachFailure(error, started, requestsBefore, 'snapshot');
  }
}
const createSnapshot = () => ctx.createSnapshotInner();
async function previewSnapshotRetention(options = {}) {
  const started = performance.now();
  const requestsBefore = ctx.requestSnapshot();
  try {
    const result = await ctx.lifecycle.previewSnapshotRetention(options);
    return {
      ...result,
      durationMs: Math.round(performance.now() - started),
      requests: ctx.requestDelta(requestsBefore),
    };
  } catch (error) {
    throw ctx.attachFailure(error, started, requestsBefore, 'snapshot-retention-preview');
  }
}
async function cleanupInner({ activeAlreadyChecked = false } = {}) {
  const started = performance.now();
  const requestsBefore = ctx.requestSnapshot();
  try {
    if (!activeAlreadyChecked) await ctx.requireActive('Clean up deletion log', { force: true });
    const result = await ctx.lifecycle.cleanup({
      knownSnapshotSeq: S.verifiedSnapshotSeq,
      // Exact synced base revisions prove deleted flags, so
      // cleanup need not re-read those page contents as marker
      // proof (live cleanup read both pages, 5449ms/9).
      knownPages: ctx.engine.exportState().base.map(([id, entry]) => ({
        id, rev: entry.rev, deleted: entry.page.deleted,
      })),
    });
    return {
      ...result,
      durationMs: Math.round(performance.now() - started),
      requests: ctx.requestDelta(requestsBefore),
    };
  } catch (error) {
    throw ctx.attachFailure(error, started, requestsBefore, 'cleanup');
  }
}

const cleanup = () => ctx.cleanupInner();
async function pruneSnapshotRetention(options = {}) {
  const started = performance.now();
  const requestsBefore = ctx.requestSnapshot();
  try {
    await ctx.requireActive('Snapshot retention', { force: true });
    const result = await ctx.lifecycle.pruneSnapshotRetention(options);
    return {
      ...result,
      durationMs: Math.round(performance.now() - started),
      requests: ctx.requestDelta(requestsBefore),
    };
  } catch (error) {
    throw ctx.attachFailure(error, started, requestsBefore, 'snapshot-retention');
  }
}

// Weekly automation, off the ordinary sync path: snapshot
// (skipped when a snapshot already landed at/after the due
// instant, so two devices do not duplicate it), then guarded
// cleanup, then approved retention. Cleanup guards are the
// lifecycle guards unchanged: a lagging active device blocks
// it and the result says so; retention never removes the
// snapshot covering an incomplete deletion.
async function runAutomation({
  dueAt = null,
  forceSnapshot = false,
  weeklySnapshot = true,
  cleanupAfterSnapshot = true,
  snapshotRetention = true,
} = {}) {
  const started = performance.now();
  const requestsBefore = ctx.requestSnapshot();
  try {
    await ctx.store.ensureLayout();
    await ctx.requireActive('Weekly automation', { force: true });
    let snapshot = null;
    let snapshotSkipped = null;
    if (weeklySnapshot) {
      if (!forceSnapshot && dueAt) {
        const index = await ctx.lifecycle.readSnapshotIndex();
        // Only a snapshot inside this week's window
        // [dueAt, dueAt + 7d), not dated in the future beyond
        // a small clock skew, counts as this week's. A
        // future-dated snapshot must not suppress this week
        // or every later week until its date passes.
        const dueMs = Date.parse(dueAt);
        const inWindow = (createdMs) => Number.isFinite(createdMs)
          && createdMs >= dueMs
          && createdMs < dueMs + 7 * 24 * 60 * 60 * 1000
          && createdMs <= Date.now() + 5 * 60 * 1000;
        const candidates = [...index].reverse().filter((entry) =>
          inWindow(entry.createdAt ? Date.parse(entry.createdAt) : Number.NaN));
        // A filename in this week's window is a claim, not
        // proof: a corrupt or renamed snapshot must not skip
        // the weekly snapshot. Verify content (one bounded
        // read, revision-cached) and the embedded createdAt /
        // throughSeq against the filename claim; fall through
        // to an older candidate, then to creating a fresh one.
        for (const candidate of candidates) {
          const [checked] = await ctx.lifecycle.readSnapshots({
            verifyAll: true, index: [candidate],
          });
          const snapshot = checked?.snapshot;
          if (checked?.verified && snapshot
            && snapshot.throughSeq === candidate.throughSeq
            && inWindow(Date.parse(snapshot.createdAt))) {
            snapshotSkipped = candidate;
            S.verifiedSnapshotSeq = null; // cleanup re-proves coverage fresh
            break;
          }
        }
      }
      if (!snapshotSkipped) {
        snapshot = await ctx.createSnapshotInner({ activeAlreadyChecked: true });
      }
    }
    const cleanupResult = weeklySnapshot && cleanupAfterSnapshot
      ? await ctx.cleanupInner({ activeAlreadyChecked: true })
      : null;
    const retention = snapshotRetention
      ? await ctx.lifecycle.pruneSnapshotRetention()
      : null;
    const blocked = cleanupResult?.status === 'blocked'
      || cleanupResult?.status === 'partial'
      || retention?.status === 'partial';
    return {
      status: blocked ? 'partial' : 'completed',
      dueAt,
      snapshot,
      snapshotSkipped,
      cleanup: cleanupResult,
      retention,
      durationMs: Math.round(performance.now() - started),
      requests: ctx.requestDelta(requestsBefore),
    };
  } catch (error) {
    throw ctx.attachFailure(error, started, requestsBefore, 'automation');
  }
}

  Object.assign(ctx, { createSnapshotInner, previewSnapshotRetention, cleanupInner, pruneSnapshotRetention, runAutomation, createSnapshot, cleanup });
}
