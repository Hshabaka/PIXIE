// PIXIE core/lifecycle/watermark: Operation watermark accounting, acknowledgement, and device activate/deactivate.
// Installed by lifecycle.mjs on the shared ctx and S (the one
// mutable lifecycle state object). Cross-module calls go through
// ctx; cleanup guards are unchanged by this division.
import { SEQUENCE_PATH, SEQUENCE_ERROR, OPERATION_PATH, presencePath, serializePresence, isRevMismatch } from './records.mjs';
import { RECORD_SCHEMAS } from '../schema-registry.mjs';

// ctx-contract: requires=now,readListed,readPresence,readPresenceCards,readSnapshots,state,store,upsertPresence install-requires=state provides=acknowledgeKnownWatermark,acknowledgeOperationWatermark,deleteDevice,knownOperationWatermark,readOperationWatermark,setDeviceActive
export function installWatermark(ctx) {
  const S = ctx.state;
// Cleanup empties the operation log, so the latest allocated
// operation must still be recoverable from the sequence file and
// snapshot coverage. This watermark is accounting only: reading it
// never resurrects a page or changes the log.
// The watermark never regresses inside a session, and an empty
// log after cleanup is not zero: proved snapshot coverage (any
// verified snapshot, not only the last row, which may be a
// malformed or merely filename-claimed entry), then presence
// appliedOp (devices that already applied the cleaned
// operations), are the surviving accounting proof.
function provedSnapshotWatermark(snapshots) {
  let proved = 0;
  for (const entry of snapshots ?? []) {
    const snapshot = entry?.snapshot;
    if (!snapshot || !Number.isInteger(snapshot.throughSeq)) continue;
    const operations = Array.isArray(snapshot.operations) ? snapshot.operations : null;
    const operationIndex = Array.isArray(snapshot.operationIndex) ? snapshot.operationIndex : null;
    const covers = snapshot.throughSeq === 0
      || operations?.some((op) => op.seq === snapshot.throughSeq)
      || operationIndex?.some((op) => op.seq === snapshot.throughSeq)
      || entry.verified === true;
    if (covers) proved = Math.max(proved, snapshot.throughSeq);
  }
  return proved;
}
function rememberWatermark(value) {
  S.highestWatermark = Math.max(S.highestWatermark ?? 0, value ?? 0);
  return S.highestWatermark;
}

async function readOperationWatermark() {
  const trashEntries = ctx.store.listEntries
    ? await ctx.store.listEntries('trash/')
    : (await ctx.store.list('trash/')).map((path) => ({ path, rev: null }));
  let appended = 0;
  for (const entry of trashEntries) {
    const match = OPERATION_PATH.exec(entry.path);
    if (match) appended = Math.max(appended, Number(match[1]));
  }
  const sequenceListed = trashEntries.find((entry) => entry.path === SEQUENCE_PATH) ?? null;
  const fingerprint = trashEntries
    .map((entry) => `${entry.path}@${entry.rev ?? ''}`)
    .sort()
    .join('|');
  if (appended > 0 && sequenceListed && S.watermarkCache?.fingerprint === fingerprint) {
    return rememberWatermark(S.watermarkCache.watermark);
  }
  // Refresh the allocation cache, but never acknowledge the
  // allocation point: an allocated record may not be appended yet.
  if (sequenceListed && !(sequenceListed.rev && S.sequenceCache?.rev === sequenceListed.rev)) {
    const sequenceEntry = await ctx.readListed(SEQUENCE_PATH, 'operation-sequence', sequenceListed.rev);
    if (!sequenceEntry) throw new Error('operation sequence vanished while reading watermark');
    const raw = JSON.parse(sequenceEntry.text);
    if (raw.schema !== undefined && !RECORD_SCHEMAS.sequence.readable.includes(raw.schema)
        || !Number.isInteger(raw.nextSeq) || raw.nextSeq < 1) throw new Error(SEQUENCE_ERROR);
    S.sequenceCache = {
      id: sequenceEntry.id ?? sequenceListed.id ?? null,
      nextSeq: Math.max(raw.nextSeq, appended + 1),
      rev: sequenceEntry.rev,
    };
  } else if (sequenceListed && S.sequenceCache) {
    S.sequenceCache = { ...S.sequenceCache, id: sequenceListed.id ?? S.sequenceCache.id ?? null };
  }
  if (appended > 0) {
    S.watermarkCache = { fingerprint, watermark: appended };
    return rememberWatermark(appended);
  }
  const snapshots = await ctx.readSnapshots();
  const proved = provedSnapshotWatermark(snapshots);
  if (proved > 0) return rememberWatermark(proved);
  if ((S.highestWatermark ?? 0) > 0) return S.highestWatermark;
  // Empty log, no proved snapshot (cleanup emptied the log and
  // retention later pruned its snapshot): presence appliedOp is
  // the last surviving proof that operations up to there were
  // applied. Reading cards is paid only in this empty case.
  if (sequenceListed && (S.sequenceCache?.nextSeq ?? 1) > 1) {
    const cards = await ctx.readPresenceCards();
    const applied = Math.max(0, ...cards.map((card) => card.appliedOp ?? 0));
    if (applied > 0) return rememberWatermark(applied);
  }
  return 0;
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
  const appended = Math.max(0, ...operations.map((op) => op.seq ?? 0));
  return rememberWatermark(Math.max(appended, provedSnapshotWatermark(snapshots)));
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
// Deleting a device removes its presence card from the account, so it
// leaves the list everywhere. Only a deactivated card may be deleted; a
// device that signs in again after that registers itself as a new card.
async function deleteDevice(deviceId) {
  const existing = await ctx.readPresence(deviceId, { fresh: true });
  if (!existing) throw new Error(`unknown device: ${deviceId}`);
  if (existing.active !== false) throw new Error('disconnect the device before deleting it');
  await ctx.store.remove(existing.path, existing.rev, {
    reason: 'presence-delete', knownItemId: existing.id ?? null,
  });
  S.presenceCache.delete(deviceId);
  return { deviceId, name: existing.name };
}

  Object.assign(ctx, { readOperationWatermark, acknowledgeOperationWatermark, knownOperationWatermark, acknowledgeKnownWatermark, setDeviceActive, deleteDevice });
}
