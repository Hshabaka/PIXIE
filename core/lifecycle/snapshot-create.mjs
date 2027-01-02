// PIXIE core/lifecycle/snapshot-create: Proof snapshot creation with embedded operation index and cloud readback.
// Installed by lifecycle.mjs on the shared ctx and S (the one
// mutable lifecycle state object). Cross-module calls go through
// ctx; cleanup guards are unchanged by this division.
import { snapshotIndexEntry, presencePath, parseSnapshot, isRevMismatch, jsonText } from './records.mjs';
import { SNAPSHOT_SCHEMA } from '../schema-registry.mjs';

// ctx-contract: requires=now,readListed,readOperationIndex,readPresenceCards,readSnapshotIndex,readSnapshots,state,store install-requires=state provides=createSnapshot
export function installSnapshotCreate(ctx) {
  const S = ctx.state;
async function createSnapshot({ deviceId, page = null, operations = null, presenceCards = null }) {
  presencePath(deviceId);
  // Reviewed-state path: supplied operations/cards came from a
  // lifecycle read that also seeded the sequence cache, and are
  // embedded in full. Fast path (nothing supplied): three
  // scoped indexes in parallel — trash/ operation filenames +
  // sequence revision, backups/ snapshot filenames, devices/
  // cards (content only for uncached/changed revisions). No
  // operation or prior-snapshot body is read; the embedded
  // operation index (seq/path/rev) plus this snapshot's own
  // cloud readback is the coverage proof.
  let ops = operations;
  let cards = presenceCards;
  let operationIndex = null;
  let priorSnapshots = null;
  let indexWatermark = 0;
  if (!ops || !cards) {
    const [opIndex, snapshotIndex, readCards] = await Promise.all([
      ops ? null : ctx.readOperationIndex(),
      // A persisted backups/ index is enough for the embedded
      // prior-snapshot list: coverage comes from the fresh trash
      // index plus this snapshot's own readback, never from a
      // filename claim. Cleanup still lists backups/ fresh and
      // matches the verified coverage revision before trusting it.
      ops ? null : (S.snapshotIndexCache ?? ctx.readSnapshotIndex()),
      cards ? null : ctx.readPresenceCards(),
    ]);
    if (opIndex) {
      operationIndex = opIndex.operations;
      priorSnapshots = snapshotIndex;
      indexWatermark = opIndex.watermark;
      if (!opIndex.sequenceListed && !operationIndex.length && snapshotIndex.length) {
        // No sequence and no log left: prior coverage is the
        // only watermark source. Persisted content-verified
        // coverage (exact path+revision) may supply it without a
        // read; otherwise verify the highest claim's content once
        // instead of trusting its filename or regressing to zero.
        const cachedCoverage = Math.max(0, ...snapshotIndex.map((entry) => {
          const cached = S.snapshotCache.get(entry.path);
          return cached && entry.rev && cached.rev === entry.rev
            ? cached.snapshot.throughSeq ?? 0 : 0;
        }));
        if (cachedCoverage > 0) {
          indexWatermark = cachedCoverage;
        } else {
          const verified = await ctx.readSnapshots();
          indexWatermark = verified.at(-1)?.snapshot.throughSeq ?? 0;
        }
      }
    }
    cards ??= readCards;
  }
  // Coverage may claim only operations that actually exist in
  // the log (or prior verified coverage after cleanup emptied
  // it). An allocated-but-not-appended sequence number is not
  // covered: its record and page transition may not have landed.
  // An empty log after cleanup must not mint a through-0
  // snapshot that regresses accounting: prior proved coverage /
  // the session watermark floor is the minimum claim.
  const throughSeq = Math.max(
    ops
      ? ops.at(-1)?.seq ?? 0
      : operationIndex.length
        ? operationIndex.at(-1).seq
        : indexWatermark,
    S.highestWatermark ?? 0,
  );
  S.highestWatermark = Math.max(S.highestWatermark ?? 0, throughSeq);
  const createdAt = ctx.now();
  const stamp = createdAt.replace(/[^0-9]/g, '').slice(0, 14) || 'snapshot';
  const snapshot = {
    schema: SNAPSHOT_SCHEMA,
    kind: 'proof-snapshot',
    createdAt,
    createdBy: deviceId,
    throughSeq,
    page,
    operations: ops
      ? ops.map(({ path, rev, ...op }) => op)
      : operationIndex,
    ...(ops ? {} : {
      operationIndex: true,
      priorSnapshots: priorSnapshots.map(({ path, rev, throughSeq: claimed }) => (
        { path, rev, throughSeq: claimed }
      )),
    }),
    presenceCards: cards.map(({ path, rev, id, ...card }) => card),
  };
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const suffix = attempt ? `-${attempt + 1}` : '';
    const path = `backups/proof-snapshot-through-${throughSeq}-${stamp}-${deviceId.slice(-8)}${suffix}.json`;
    try {
      const { rev } = await ctx.store.write(path, jsonText(snapshot), null);
      // Hash verification proves the bytes landed; one scoped
      // content readback proves the snapshot is actually in the
      // cloud backups folder with the coverage it claims, so the
      // UI never reports a snapshot that cannot be read back.
      const readback = await ctx.readListed(path, 'snapshot', rev);
      const stored = readback ? parseSnapshot(readback.text) : null;
      if (!stored || stored.throughSeq !== throughSeq
        || stored.createdAt !== createdAt || stored.createdBy !== deviceId) {
        throw new Error(`snapshot readback verification failed: ${path}`);
      }
      S.snapshotCache.set(path, { rev: readback.rev ?? rev, snapshot: stored });
      if (S.snapshotIndexCache) {
        S.snapshotIndexCache = [...S.snapshotIndexCache.filter((entry) => entry.path !== path),
          snapshotIndexEntry({ path, rev: readback.rev ?? rev })];
      }
      return {
        path, rev: readback.rev ?? rev, snapshot: stored, verified: true,
        // Index state reviewed for this snapshot, so a following
        // cleanup can reuse verified coverage instead of paying
        // another backups/ index + snapshot content read.
        operationIndex, priorSnapshots, presenceCards: cards,
        watermark: throughSeq,
      };
    } catch (error) {
      if (!isRevMismatch(error) || attempt === 4) throw error;
    }
  }
  throw new Error('snapshot creation kept conflicting');
}
  Object.assign(ctx, { createSnapshot });
}
