// PIXIE core/lifecycle/watermark: Operation watermark accounting, acknowledgement, and device activate/deactivate.
// Installed by lifecycle.mjs on the shared ctx and S (the one
// mutable lifecycle state object). Cross-module calls go through
// ctx; cleanup guards are unchanged by this division.
import { SEQUENCE_PATH, OPERATION_PATH, presencePath, serializePresence, isRevMismatch } from './records.mjs';
import { RECORD_SCHEMAS } from '../schema-registry.mjs';

export function installWatermark(ctx) {
  const S = ctx.state;
// Cleanup empties the operation log, so the latest allocated
// operation must still be recoverable from the sequence file and
// snapshot coverage. This watermark is accounting only: reading it
// never resurrects a page or changes the log.
async function readOperationWatermark() {
  // Scoped accounting only, and only on a delete/restore/absent
  // signal: one trash/ index, then the sequence content only
  // when its listed revision (or the operation names) changed
  // since the cached watermark. Snapshot contents are a
  // fallback only when the sequence file is absent.
  const trashEntries = ctx.store.listEntries
    ? await ctx.store.listEntries('trash/')
    : (await ctx.store.list('trash/')).map((path) => ({ path, rev: null }));
  let watermark = 0;
  for (const entry of trashEntries) {
    const match = OPERATION_PATH.exec(entry.path);
    if (match) watermark = Math.max(watermark, Number(match[1]));
  }
  const sequenceListed = trashEntries.find((entry) => entry.path === SEQUENCE_PATH) ?? null;
  const fingerprint = trashEntries
    .map((entry) => `${entry.path}@${entry.rev ?? ''}`)
    .sort()
    .join('|');
  if (sequenceListed && S.watermarkCache?.fingerprint === fingerprint) {
    return S.watermarkCache.watermark;
  }
  if (sequenceListed && sequenceListed.rev && S.sequenceCache?.rev === sequenceListed.rev) {
    // Persisted allocation point proves this exact sequence
    // revision; after a reload its content need not be re-read
    // merely because the in-memory fingerprint cache is cold.
    watermark = Math.max(watermark, S.sequenceCache.nextSeq - 1);
    S.sequenceCache = { ...S.sequenceCache, id: sequenceListed.id ?? S.sequenceCache.id ?? null };
    S.watermarkCache = { fingerprint, watermark };
    return watermark;
  }
  if (sequenceListed) {
    const sequenceEntry = await ctx.readListed(SEQUENCE_PATH, 'operation-sequence');
    if (!sequenceEntry) throw new Error('operation sequence vanished while reading watermark');
    const raw = JSON.parse(sequenceEntry.text);
    if (raw.schema !== undefined && !RECORD_SCHEMAS.sequence.readable.includes(raw.schema)
        || !Number.isInteger(raw.nextSeq) || raw.nextSeq < 1) throw new Error('malformed operation sequence');
    watermark = Math.max(watermark, raw.nextSeq - 1);
    S.sequenceCache = { id: sequenceEntry.id ?? sequenceListed?.id ?? null, nextSeq: Math.max(raw.nextSeq, watermark + 1), rev: sequenceEntry.rev };
    S.watermarkCache = { fingerprint, watermark };
    return watermark;
  }
  const snapshots = await ctx.readSnapshots();
  return Math.max(watermark, snapshots.at(-1)?.snapshot.throughSeq ?? 0);
}

// Call only after this device has reviewed and accepted current
// cloud state (for example explicit acceptance of a cleaned
// permanent deletion, or a clean Pull confirming it). A held or
// conflicting local edit must not acknowledge the watermark yet.
async function acknowledgeOperationWatermark({
  deviceId, name, appliedOp = 0,
}) {
  const watermark = await ctx.readOperationWatermark();
  // Accounting acknowledgement is not a heartbeat: presence is
  // written only when appliedOp, name, or active state actually
  // changes (upsertPresence skips the write otherwise), never
  // merely because a timestamp aged on the Pull critical path.
  return ctx.upsertPresence({
    deviceId, name, appliedOp: Math.max(appliedOp ?? 0, watermark),
    lastSyncAt: null,
  });
}

// Watermark from lifecycle data a caller already read (devices
// refresh): operation names/records, snapshot coverage, and the
// sequence cache readOperations seeded. No request is made here.
function knownOperationWatermark({ operations = [], snapshots = [] } = {}) {
  return Math.max(
    0,
    ...operations.map((op) => op.seq ?? 0),
    ...snapshots.map((entry) => entry.snapshot?.throughSeq ?? 0),
    S.sequenceCache ? S.sequenceCache.nextSeq - 1 : 0,
  );
}

// Acknowledge a watermark the caller already proved. Presence
// is written only when appliedOp actually advances (or identity
// must be created/corrected by upsertPresence); a known card at
// or past the watermark costs zero requests.
async function acknowledgeKnownWatermark({
  deviceId, name, appliedOp = 0, watermark = 0, knownExisting = undefined,
}) {
  const target = Math.max(appliedOp ?? 0, watermark ?? 0);
  const requestedName = name && name !== 'Unnamed device' ? name : '';
  if (knownExisting && knownExisting.appliedOp >= target
      && (!requestedName || knownExisting.name === requestedName)) {
    return knownExisting;
  }
  return ctx.upsertPresence({
    deviceId, name, appliedOp: target, lastSyncAt: null, knownExisting,
  });
}

async function setDeviceActive(deviceId, active) {
  const path = presencePath(deviceId);
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const existing = await ctx.readPresence(deviceId, { fresh: true, forceContent: attempt > 0 });
    if (!existing) throw new Error(`unknown device: ${deviceId}`);
    const at = ctx.now();
    const card = {
      ...existing,
      active: active === true,
      updatedAt: at,
      deactivatedAt: active ? null : at,
    };
    try {
      const written = await ctx.store.write(path, serializePresence(card), existing.rev, {
        reason: 'presence-write-put', knownItemId: existing.id ?? null,
      });
      const saved = { ...card, path, rev: written.rev, id: written.id ?? existing.id ?? null };
      S.presenceCache.set(deviceId, saved);
      return saved;
    } catch (error) {
      if (!isRevMismatch(error) || attempt === 4) throw error;
    }
  }
  throw new Error('device activation update kept conflicting');
}
  Object.assign(ctx, { readOperationWatermark, acknowledgeOperationWatermark, knownOperationWatermark, acknowledgeKnownWatermark, setDeviceActive });
}
