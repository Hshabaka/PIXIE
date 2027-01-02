// PIXIE core: device presence, numbered delete/restore operations,
// synthetic snapshots, and guarded cleanup over the provider contract.
// OneDrive remains the single reference. Presence cards live in
// devices/, immutable operations in trash/, snapshots in backups/.
// Cleanup never runs ahead of every active device or its snapshot.
//
// Division: record paths/parsers live in core/lifecycle/records.mjs
// (re-exported here so the public API is unchanged). This file only
// builds the one mutable lifecycle state object (S) and shared ctx,
// then installs one module per responsibility from core/lifecycle/:
// cache-io, presence, watermark, operations, snapshots-read,
// snapshot-create, retention, cleanup, seeds. Each module registers
// its functions on ctx; cross-module calls go through ctx.
import { installCacheIo } from './lifecycle/cache-io.mjs';
import { installPresence } from './lifecycle/presence.mjs';
import { installWatermark } from './lifecycle/watermark.mjs';
import { installOperations } from './lifecycle/operations.mjs';
import { installSnapshotsRead } from './lifecycle/snapshots-read.mjs';
import { installSnapshotCreate } from './lifecycle/snapshot-create.mjs';
import { installRetention } from './lifecycle/retention.mjs';
import { installCleanup } from './lifecycle/cleanup.mjs';
import { installSeeds } from './lifecycle/seeds.mjs';

export {
  OPERATION_SCHEMA, PRESENCE_SCHEMA, SNAPSHOT_SCHEMA, SEQUENCE_PATH,
  snapshotIndexEntry, presencePath, operationPath, serializePresence,
  parsePresence, serializeOperation, parseOperation, parseSnapshot,
} from './lifecycle/records.mjs';

// ctx-root: initial=now,presenceHeartbeatMs,state,store provides=-
export function createLifecycle({
  store,
  now = () => new Date().toISOString(),
  presenceHeartbeatMs = 5 * 60 * 1000,
} = {}) {
  if (!store?.read || !store?.write || !store?.list || !store?.remove) {
    throw new Error('lifecycle requires a store with read/write/list/remove');
  }
  // The one mutable lifecycle state object. Revision caches are
  // exact only for paths in the latest scoped listing; modules
  // prune vanished paths after every listing so a long session
  // cannot grow these maps without bound or resurrect stale
  // content. No module keeps a private copy of another's state.
  const S = {
    presenceCache: new Map(), // deviceId -> card with rev
    watermarkCache: null, // { fingerprint, watermark }
    highestWatermark: 0, // monotonic in-session watermark floor
    sequenceCache: null, // { id, nextSeq, rev } allocation point
    operationCache: new Map(), // path -> { rev, op }
    snapshotCache: new Map(), // path -> { rev, snapshot }
    snapshotIndexCache: null, // last scoped backups/ index entries
    markerCache: new Map(), // page path -> { rev, deleted }
  };
  const ctx = { store, now, presenceHeartbeatMs, state: S };
  installCacheIo(ctx);
  installPresence(ctx);
  installWatermark(ctx);
  installOperations(ctx);
  installSnapshotsRead(ctx);
  installSnapshotCreate(ctx);
  installRetention(ctx);
  installCleanup(ctx);
  installSeeds(ctx);
  return {
    seedPresence: ctx.seedPresence,
    seedPresenceCards: ctx.seedPresenceCards,
    exportPresenceCards: ctx.exportPresenceCards,
    seedOperations: ctx.seedOperations,
    exportOperations: ctx.exportOperations,
    resolvePresenceIdentity: ctx.resolvePresenceIdentity,
    seedSnapshotState: ctx.seedSnapshotState,
    exportSnapshotState: ctx.exportSnapshotState,
    seedSequence: ctx.seedSequence,
    exportSequence: ctx.exportSequence,
    readPresenceCards: ctx.readPresenceCards,
    readPresence: ctx.readPresence,
    upsertPresence: ctx.upsertPresence,
    readOperationWatermark: ctx.readOperationWatermark,
    acknowledgeOperationWatermark: ctx.acknowledgeOperationWatermark,
    knownOperationWatermark: ctx.knownOperationWatermark,
    acknowledgeKnownWatermark: ctx.acknowledgeKnownWatermark,
    setDeviceActive: ctx.setDeviceActive,
    deleteDevice: ctx.deleteDevice,
    readOperations: ctx.readOperations,
    allocateOperation: ctx.allocateOperation,
    appendAllocatedOperation: ctx.appendAllocatedOperation,
    appendOperation: ctx.appendOperation,
    warmSequenceCache: ctx.warmSequenceCache,
    readOperationIndex: ctx.readOperationIndex,
    readSnapshotIndex: ctx.readSnapshotIndex,
    readSnapshots: ctx.readSnapshots,
    previewSnapshotRetention: ctx.previewSnapshotRetention,
    pruneSnapshotRetention: ctx.pruneSnapshotRetention,
    createSnapshot: ctx.createSnapshot,
    cleanup: ctx.cleanup,
  };
}
