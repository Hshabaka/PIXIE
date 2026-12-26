// PIXIE core: device presence, numbered delete/restore operations,
// synthetic snapshots, and guarded cleanup over the provider contract.
// OneDrive remains the single reference. Presence cards live in
// devices/, immutable operations in trash/, snapshots in backups/.
// Cleanup never runs ahead of every active device or its snapshot.
import { cleanupEligible, snapshotRetentionPlan } from './deletion-log.mjs';
import { pagePath, parsePage } from './page.mjs';
import {
  OPERATION_SCHEMA, PRESENCE_SCHEMA, RECORD_SCHEMAS, SEQUENCE_SCHEMA,
  SNAPSHOT_SCHEMA, assertRecordFilename, isDeviceId, isStableId,
  recordIdFromPath,
} from './schema-registry.mjs';

export { OPERATION_SCHEMA, PRESENCE_SCHEMA, SNAPSHOT_SCHEMA };
export const SEQUENCE_PATH = 'trash/sequence.json';

const OPERATION_PATH = /^trash\/op-(\d+)\.json$/;
const SNAPSHOT_PATH = /^backups\/proof-snapshot-.*\.json$/;

export function presencePath(deviceId) {
  if (!isDeviceId(deviceId)) throw new Error(`invalid device id: ${deviceId}`);
  return `devices/${deviceId}.json`;
}

export function operationPath(seq) {
  if (!Number.isInteger(seq) || seq < 1) throw new Error(`invalid operation sequence: ${seq}`);
  return `trash/op-${String(seq).padStart(6, '0')}.json`;
}

function jsonText(value) {
  return JSON.stringify(value, null, 2) + '\n';
}

export function serializePresence(card) {
  return jsonText({
    schema: PRESENCE_SCHEMA,
    deviceId: card.deviceId,
    name: card.name,
    active: card.active !== false,
    appliedOp: card.appliedOp ?? 0,
    lastSyncAt: card.lastSyncAt ?? null,
    updatedAt: card.updatedAt ?? null,
    deactivatedAt: card.deactivatedAt ?? null,
  });
}

export function parsePresence(text) {
  const raw = JSON.parse(text);
  if (!RECORD_SCHEMAS.presence.readable.includes(raw.schema) || !isDeviceId(raw.deviceId)) {
    throw new Error('malformed presence card');
  }
  return {
    schema: raw.schema,
    deviceId: raw.deviceId,
    name: typeof raw.name === 'string' && raw.name ? raw.name : raw.deviceId,
    active: raw.active !== false,
    appliedOp: Number.isInteger(raw.appliedOp) && raw.appliedOp > 0 ? raw.appliedOp : 0,
    lastSyncAt: raw.lastSyncAt ?? null,
    updatedAt: raw.updatedAt ?? null,
    deactivatedAt: raw.deactivatedAt ?? null,
  };
}

export function serializeOperation(op) {
  return jsonText({
    schema: OPERATION_SCHEMA,
    seq: op.seq,
    type: op.type,
    pageId: op.pageId,
    deviceId: op.deviceId,
    createdAt: op.createdAt,
  });
}

export function parseOperation(text) {
  const raw = JSON.parse(text);
  if (!RECORD_SCHEMAS.operation.readable.includes(raw.schema) || !Number.isInteger(raw.seq) || raw.seq < 1
      || (raw.type !== 'delete' && raw.type !== 'restore')
      || !isStableId(raw.pageId) || !isDeviceId(raw.deviceId)) {
    throw new Error('malformed delete/restore operation');
  }
  return {
    schema: raw.schema, seq: raw.seq, type: raw.type,
    pageId: raw.pageId, deviceId: raw.deviceId, createdAt: raw.createdAt ?? null,
  };
}

export function parseSnapshot(text) {
  const raw = JSON.parse(text);
  if (!RECORD_SCHEMAS.snapshot.readable.includes(raw.schema) || raw.kind !== 'proof-snapshot'
      || !Number.isInteger(raw.throughSeq) || raw.throughSeq < 0) {
    throw new Error('malformed proof snapshot');
  }
  return raw;
}

function isRevMismatch(error) {
  return error?.code === 'rev-mismatch';
}

export function createLifecycle({
  store,
  now = () => new Date().toISOString(),
  presenceHeartbeatMs = 5 * 60 * 1000,
} = {}) {
  if (!store?.read || !store?.write || !store?.list || !store?.remove) {
    throw new Error('lifecycle requires a store with read/write/list/remove');
  }

  const presenceCache = new Map(); // deviceId -> card with rev
  let watermarkCache = null; // { fingerprint, watermark }
  let sequenceCache = null; // { id, nextSeq, rev } allocation point
  const operationCache = new Map(); // path -> { rev, op }
  const snapshotCache = new Map(); // path -> { rev, snapshot }
  const markerCache = new Map(); // page path -> { rev, deleted }
  // Revision caches are exact only for paths in the latest scoped
  // listing. Prune vanished paths after every listing so a long
  // session with many devices/operations/snapshots cannot grow
  // these maps without bound or resurrect stale content.
  function pruneCache(cache, livePaths) {
    for (const path of cache.keys()) if (!livePaths.has(path)) cache.delete(path);
  }

  async function mapBounded(items, worker, limit = 4) {
    const results = new Array(items.length);
    let cursor = 0;
    async function run() {
      while (cursor < items.length) {
        const index = cursor++;
        results[index] = await worker(items[index]);
      }
    }
    await Promise.all(Array.from({ length: Math.min(limit, items.length) }, run));
    return results;
  }

  async function listEntries(prefix) {
    return store.listEntries
      ? store.listEntries(prefix)
      : (await store.list(prefix)).map((path) => ({ path, rev: null }));
  }
  async function readListed(path, reason, knownRev = null) {
    // A scoped listing moments ago carries id+revision, so the
    // following read is content-only, never content+metadata.
    return store.readContent
      ? store.readContent(path, { reason, knownRev })
      : store.read(path, { reason });
  }

  async function readPresenceCards() {
    const entries = (await listEntries('devices/'))
      .filter((entry) => /^devices\/device-[A-Za-z0-9-]+\.json$/.test(entry.path));
    const cards = (await mapBounded(entries, async ({ path, rev }) => {
      const deviceId = path.slice('devices/'.length, -'.json'.length);
      const cached = presenceCache.get(deviceId)?.path === path
        ? presenceCache.get(deviceId) : null;
      if (cached && rev && cached.rev === rev) return cached;
      const entry = await readListed(path, 'presence-card', rev);
      if (!entry) return null;
      const card = { ...assertRecordFilename('presence', path, parsePresence(entry.text)), path, rev: entry.rev };
      presenceCache.set(card.deviceId, card);
      return card;
    })).filter(Boolean);
    const liveIds = new Set(cards.map((card) => card.deviceId));
    for (const deviceId of presenceCache.keys()) {
      if (!liveIds.has(deviceId)) presenceCache.delete(deviceId);
    }
    return cards.sort((a, b) => a.name.localeCompare(b.name) || a.deviceId.localeCompare(b.deviceId));
  }

  async function readPresence(deviceId, { fresh = false } = {}) {
    if (!fresh && presenceCache.has(deviceId)) return presenceCache.get(deviceId);
    // Fresh deactivation check before upload: one scoped stat of the
    // known card. If its revision is unchanged, the cached card is
    // still exact and no content read is paid for.
    if (fresh && presenceCache.has(deviceId) && store.stat) {
      const cached = presenceCache.get(deviceId);
      const stat = await store.stat(presencePath(deviceId));
      if (stat && stat.rev === cached.rev) return cached;
      if (!stat) presenceCache.delete(deviceId);
    }
    const path = presencePath(deviceId);
    // A changed card revision (for example a stale persisted card
    // from the old deferred heartbeat, or a real deactivation)
    // needs the card content to decide active state, but not a
    // second metadata request: the fresh stat already supplied
    // the revision, and the devices listing is cached from it.
    const entry = fresh && presenceCache.has(deviceId) && store.readContent
      ? await store.readContent(path, { reason: 'presence-refresh' })
      : await store.read(path);
    const card = entry ? { ...assertRecordFilename('presence', path, parsePresence(entry.text)), path, rev: entry.rev } : null;
    if (card) presenceCache.set(deviceId, card); else presenceCache.delete(deviceId);
    return card;
  }

  // Presence updates are monotonic in appliedOp. A normal sync never
  // reactivates a deactivated card; rejoining is an explicit action.
  async function upsertPresence({ deviceId, name, appliedOp = 0, lastSyncAt = null, reactivate = false, fresh = false, knownExisting = undefined }) {
    const path = presencePath(deviceId);
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const existing = attempt === 0 && knownExisting !== undefined
        ? knownExisting
        : await readPresence(deviceId, { fresh: fresh || attempt > 0 });
      const at = now();
      const requestedName = name && name !== 'Unnamed device' ? name : '';
      const card = {
        deviceId,
        name: requestedName || existing?.name || deviceId,
        active: reactivate ? true : existing?.active !== false,
        appliedOp: Math.max(existing?.appliedOp ?? 0, appliedOp ?? 0),
        lastSyncAt: lastSyncAt ?? existing?.lastSyncAt ?? null,
        updatedAt: at,
        deactivatedAt: reactivate ? null : existing?.deactivatedAt ?? null,
      };
      // A heartbeat timestamp alone does not justify a cloud write
      // on every Pull. Identity, active state, applied operation,
      // or an explicit reactivation still write immediately.
      const lastSyncAge = existing?.lastSyncAt
        ? Date.parse(at) - Date.parse(existing.lastSyncAt)
        : Infinity;
      if (existing && !reactivate
          && card.name === existing.name
          && card.active === existing.active
          && card.appliedOp === existing.appliedOp
          && (!lastSyncAt || (lastSyncAge >= 0 && lastSyncAge < presenceHeartbeatMs))) {
        return existing;
      }
      try {
        const { rev } = await store.write(path, serializePresence(card), existing?.rev ?? null);
        const saved = { ...card, path, rev };
        presenceCache.set(deviceId, saved);
        return saved;
      } catch (error) {
        if (!isRevMismatch(error) || attempt === 4) throw error;
      }
    }
    throw new Error('presence update kept conflicting');
  }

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
    const trashEntries = store.listEntries
      ? await store.listEntries('trash/')
      : (await store.list('trash/')).map((path) => ({ path, rev: null }));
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
    if (sequenceListed && watermarkCache?.fingerprint === fingerprint) {
      return watermarkCache.watermark;
    }
    if (sequenceListed) {
      const sequenceEntry = await readListed(SEQUENCE_PATH, 'operation-sequence');
      if (!sequenceEntry) throw new Error('operation sequence vanished while reading watermark');
      const raw = JSON.parse(sequenceEntry.text);
      if (raw.schema !== undefined && !RECORD_SCHEMAS.sequence.readable.includes(raw.schema)
          || !Number.isInteger(raw.nextSeq) || raw.nextSeq < 1) throw new Error('malformed operation sequence');
      watermark = Math.max(watermark, raw.nextSeq - 1);
      sequenceCache = { id: sequenceEntry.id ?? sequenceListed?.id ?? null, nextSeq: Math.max(raw.nextSeq, watermark + 1), rev: sequenceEntry.rev };
      watermarkCache = { fingerprint, watermark };
      return watermark;
    }
    const snapshots = await readSnapshots();
    return Math.max(watermark, snapshots.at(-1)?.snapshot.throughSeq ?? 0);
  }

  // Call only after this device has reviewed and accepted current
  // cloud state (for example explicit acceptance of a cleaned
  // permanent deletion, or a clean Pull confirming it). A held or
  // conflicting local edit must not acknowledge the watermark yet.
  async function acknowledgeOperationWatermark({
    deviceId, name, appliedOp = 0,
  }) {
    const watermark = await readOperationWatermark();
    // Accounting acknowledgement is not a heartbeat: presence is
    // written only when appliedOp, name, or active state actually
    // changes (upsertPresence skips the write otherwise), never
    // merely because a timestamp aged on the Pull critical path.
    return upsertPresence({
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
      sequenceCache ? sequenceCache.nextSeq - 1 : 0,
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
    return upsertPresence({
      deviceId, name, appliedOp: target, lastSyncAt: null, knownExisting,
    });
  }

  async function setDeviceActive(deviceId, active) {
    const path = presencePath(deviceId);
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const existing = await readPresence(deviceId, { fresh: true });
      if (!existing) throw new Error(`unknown device: ${deviceId}`);
      const at = now();
      const card = {
        ...existing,
        active: active === true,
        updatedAt: at,
        deactivatedAt: active ? null : at,
      };
      try {
        const { rev } = await store.write(path, serializePresence(card), existing.rev);
        const saved = { ...card, path, rev };
        presenceCache.set(deviceId, saved);
        return saved;
      } catch (error) {
        if (!isRevMismatch(error) || attempt === 4) throw error;
      }
    }
    throw new Error('device activation update kept conflicting');
  }

  async function readOperations() {
    const entries = await listEntries('trash/');
    const operationEntries = entries.filter((entry) => OPERATION_PATH.test(entry.path));
    const sequenceListed = entries.find((entry) => entry.path === SEQUENCE_PATH) ?? null;
    const [operations, sequenceEntry] = await Promise.all([
      mapBounded(operationEntries, async ({ path, rev }) => {
        const cached = operationCache.get(path);
        if (cached && rev && cached.rev === rev) return { ...cached.op, path, rev };
        const entry = await readListed(path, 'operation', rev);
        if (!entry) return null;
        const op = assertRecordFilename('operation', path, parseOperation(entry.text));
        if (op.seq !== recordIdFromPath('operation', path)) {
          throw new Error(`operation sequence mismatch: ${path}`);
        }
        operationCache.set(path, { rev: entry.rev, op });
        return { ...op, path, rev: entry.rev };
      }),
      sequenceListed && sequenceListed.rev !== sequenceCache?.rev
        ? readListed(SEQUENCE_PATH, 'operation-sequence', sequenceListed.rev) : null,
    ]);
    const sorted = operations.filter(Boolean).sort((a, b) => a.seq - b.seq);
    pruneCache(operationCache, new Set(sorted.map((op) => op.path)));
    if (sequenceEntry) {
      const raw = JSON.parse(sequenceEntry.text);
      if (raw.schema !== undefined && !RECORD_SCHEMAS.sequence.readable.includes(raw.schema)
          || !Number.isInteger(raw.nextSeq) || raw.nextSeq < 1) throw new Error('malformed operation sequence');
      sequenceCache = {
        id: sequenceEntry.id ?? sequenceListed?.id ?? null,
        nextSeq: Math.max(raw.nextSeq, (sorted.at(-1)?.seq ?? 0) + 1),
        rev: sequenceEntry.rev,
      };
    }
    return sorted;
  }

  // The sequence file is the allocation point. Conditional writes
  // serialize concurrent appends; a crash or a page write that
  // fails after allocation may leave a harmless gap, but a
  // sequence is never reused after cleanup. Allocation and the
  // operation record are separate steps so a caller can overlap
  // allocation with the page PUT after the device-active guard,
  // then create the record only for a proven transition. The
  // persisted sequence id+revision makes warm allocation one
  // conditional PUT with no resolve listing; stale id/revision
  // falls back in the store and then to a fresh scoped warm.
  async function warmSequenceCache() {
    if (sequenceCache) return { ...sequenceCache };
    const entries = await listEntries('trash/');
    let maxOp = 0;
    for (const entry of entries) {
      const match = OPERATION_PATH.exec(entry.path);
      if (match) maxOp = Math.max(maxOp, Number(match[1]));
    }
    const sequenceListed = entries.find((entry) => entry.path === SEQUENCE_PATH) ?? null;
    let storedNext = 1;
    let sequenceRev = null;
    let sequenceId = sequenceListed?.id ?? null;
    if (sequenceListed) {
      const sequenceEntry = await readListed(SEQUENCE_PATH, 'operation-sequence');
      if (!sequenceEntry) throw new Error('operation sequence vanished while allocating');
      const raw = JSON.parse(sequenceEntry.text);
      if (raw.schema !== undefined && !RECORD_SCHEMAS.sequence.readable.includes(raw.schema)
          || !Number.isInteger(raw.nextSeq) || raw.nextSeq < 1) throw new Error('malformed operation sequence');
      storedNext = raw.nextSeq;
      sequenceRev = sequenceEntry.rev;
      sequenceId = sequenceEntry.id ?? sequenceId;
    }
    sequenceCache = {
      id: sequenceId,
      nextSeq: Math.max(storedNext, maxOp + 1),
      rev: sequenceRev,
    };
    return { ...sequenceCache };
  }

  async function allocateOperation() {
    for (let attempt = 0; attempt < 10; attempt += 1) {
      const current = sequenceCache ?? await warmSequenceCache();
      const seq = current.nextSeq;
      let sequenceWrite;
      try {
        sequenceWrite = await store.write(
          SEQUENCE_PATH,
          jsonText({ schema: SEQUENCE_SCHEMA, nextSeq: seq + 1 }),
          current.rev,
          {
            reason: 'operation-sequence-write-put',
            knownItemId: current.id ?? null,
          },
        );
      } catch (error) {
        if (isRevMismatch(error)) { sequenceCache = null; continue; }
        throw error;
      }
      sequenceCache = {
        id: sequenceWrite.id ?? current.id ?? null,
        nextSeq: seq + 1,
        rev: sequenceWrite.rev,
      };
      return { seq, sequence: { ...sequenceCache } };
    }
    throw new Error('delete/restore sequence allocation kept conflicting');
  }

  async function appendAllocatedOperation({ seq, type, pageId, deviceId }) {
    if (!Number.isInteger(seq) || seq < 1) throw new Error(`invalid operation sequence: ${seq}`);
    if (type !== 'delete' && type !== 'restore') throw new Error(`unknown operation: ${type}`);
    presencePath(deviceId);
    const op = { seq, type, pageId, deviceId, createdAt: now() };
    const path = operationPath(seq);
    const { rev } = await store.write(path, serializeOperation(op), null, {
      reason: 'operation-write-put',
    });
    return { ...op, path, rev };
  }

  async function appendOperation({ type, pageId, deviceId }) {
    if (type !== 'delete' && type !== 'restore') throw new Error(`unknown operation: ${type}`);
    presencePath(deviceId);
    for (let attempt = 0; attempt < 10; attempt += 1) {
      const allocation = await allocateOperation();
      try {
        return await appendAllocatedOperation({ seq: allocation.seq, type, pageId, deviceId });
      } catch (error) {
        // A 409 with different bytes means this number was taken
        // by a concurrent record. Sequence already advanced, so
        // reallocating leaves a gap and never reuses the number.
        // Identical bytes are adopted inside the store instead.
        if (isRevMismatch(error)) continue;
        throw error;
      }
    }
    throw new Error('delete/restore log append kept conflicting');
  }

  async function readSnapshots() {
    const entries = (await listEntries('backups/'))
      .filter((entry) => SNAPSHOT_PATH.test(entry.path));
    const snapshots = (await mapBounded(entries, async ({ path, rev }) => {
      const cached = snapshotCache.get(path);
      if (cached && rev && cached.rev === rev) return { path, rev, snapshot: cached.snapshot };
      const entry = await readListed(path, 'snapshot', rev);
      if (!entry) { snapshotCache.delete(path); return null; }
      const snapshot = parseSnapshot(entry.text);
      snapshotCache.set(path, { rev: entry.rev, snapshot });
      return { path, rev: entry.rev, snapshot };
    })).filter(Boolean);
    pruneCache(snapshotCache, new Set(snapshots.map((entry) => entry.path)));
    return snapshots.sort((a, b) => a.snapshot.throughSeq - b.snapshot.throughSeq);
  }

  async function createSnapshot({ deviceId, page = null, operations = null, presenceCards = null }) {
    presencePath(deviceId);
    const ops = operations ?? await readOperations();
    const cards = presenceCards ?? await readPresenceCards();
    // Supplied operations came from a lifecycle read that also
    // seeded the sequence cache. A snapshot covering only what was
    // reviewed is safe; re-reading trash/sequence here is redundant.
    // Without supplied operations, readOperations seeded the cache.
    const throughSeq = Math.max(
      ops.at(-1)?.seq ?? 0,
      sequenceCache ? sequenceCache.nextSeq - 1 : 0,
    );
    const createdAt = now();
    const stamp = createdAt.replace(/[^0-9]/g, '').slice(0, 14) || 'snapshot';
    const snapshot = {
      schema: SNAPSHOT_SCHEMA,
      kind: 'proof-snapshot',
      createdAt,
      createdBy: deviceId,
      throughSeq,
      page,
      operations: ops.map(({ path, rev, ...op }) => op),
      presenceCards: cards.map(({ path, rev, ...card }) => card),
    };
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const suffix = attempt ? `-${attempt + 1}` : '';
      const path = `backups/proof-snapshot-through-${throughSeq}-${stamp}-${deviceId.slice(-8)}${suffix}.json`;
      try {
        const { rev } = await store.write(path, jsonText(snapshot), null);
        // Hash verification proves the bytes landed; one scoped
        // content readback proves the snapshot is actually in the
        // cloud backups folder with the coverage it claims, so the
        // UI never reports a snapshot that cannot be read back.
        const readback = await readListed(path, 'snapshot', rev);
        const stored = readback ? parseSnapshot(readback.text) : null;
        if (!stored || stored.throughSeq !== throughSeq
          || stored.createdAt !== createdAt || stored.createdBy !== deviceId) {
          throw new Error(`snapshot readback verification failed: ${path}`);
        }
        snapshotCache.set(path, { rev: readback.rev ?? rev, snapshot: stored });
        return { path, rev: readback.rev ?? rev, snapshot: stored, verified: true };
      } catch (error) {
        if (!isRevMismatch(error) || attempt === 4) throw error;
      }
    }
    throw new Error('snapshot creation kept conflicting');
  }

  // Preview only: names retention candidates, deletes nothing.
  // Actual snapshot pruning needs Hossam's explicit policy
  // approval and a separate conditional-delete implementation.
  async function previewSnapshotRetention(options = {}) {
    const [operations, presenceCards, snapshots] = await Promise.all([
      readOperations(), readPresenceCards(), readSnapshots(),
    ]);
    const active = presenceCards.filter((card) => card.active !== false);
    const cleanupFloorSeq = active.length
      ? Math.min(...active.map((card) => card.appliedOp ?? 0),
        snapshots.at(-1)?.snapshot.throughSeq ?? 0)
      : 0;
    return {
      ...snapshotRetentionPlan(snapshots, { cleanupFloorSeq, ...options }),
      latestSeq: operations.at(-1)?.seq ?? 0,
    };
  }

  async function cleanup() {
    const [operations, presenceCards, snapshots] = await Promise.all([
      readOperations(),
      readPresenceCards(),
      readSnapshots(),
    ]);
    const snapshotSeq = snapshots.at(-1)?.snapshot.throughSeq ?? 0;
    const latestSeq = operations.at(-1)?.seq ?? 0;
    const active = presenceCards.filter((card) => card.active !== false);
    const lagging = active
      .filter((card) => card.appliedOp < latestSeq)
      .map((card) => ({
        deviceId: card.deviceId, name: card.name,
        appliedOp: card.appliedOp, latestSeq,
      }));
    const blockers = {
      noActiveDevices: active.length === 0,
      lagging,
      snapshotSeq,
      latestSeq,
      snapshotMissing: latestSeq > 0 && snapshotSeq < latestSeq,
    };
    if (!operations.length) {
      return { status: 'nothing', cleanedSeqs: [], remainingSeqs: [], removedPageIds: [], blockers };
    }
    const eligible = cleanupEligible(operations, presenceCards, snapshotSeq);
    if (!eligible.length) {
      return {
        status: 'blocked', cleanedSeqs: [],
        remainingSeqs: operations.map((op) => op.seq),
        removedPageIds: [], blockers,
      };
    }

    const eligibleSeqs = new Set(eligible.map((op) => op.seq));
    // Remove a deleted page marker only when its latest operation is
    // an eligible delete. A later restore, eligible or not, keeps it.
    const latestByPage = new Map();
    for (const op of operations) latestByPage.set(op.pageId, op);
    const markerOps = [...latestByPage.values()]
      .filter((op) => op.type === 'delete' && eligibleSeqs.has(op.seq));
    const pageEntries = markerOps.length ? await listEntries('pages/') : [];
    const pageRevByPath = new Map(pageEntries.map((entry) => [entry.path, entry.rev]));
    const markers = (await mapBounded(markerOps, async (op) => {
      const path = pagePath(op.pageId);
      if (!pageRevByPath.has(path)) return null;
      const rev = pageRevByPath.get(path);
      const cached = markerCache.get(path);
      if (cached && rev && cached.rev === rev) {
        return cached.deleted ? { op, path, rev } : null;
      }
      const entry = await readListed(path, 'page', rev);
      if (!entry) { markerCache.delete(path); return null; }
      const deleted = parsePage(entry.text).deleted;
      markerCache.set(path, { rev: entry.rev, deleted });
      return deleted ? { op, path, rev: entry.rev } : null;
    })).filter(Boolean);
    const removals = [
      ...markers.map((marker) => ({ path: marker.path, rev: marker.rev, pageId: marker.op.pageId })),
      ...eligible.map((op) => ({ path: op.path, rev: op.rev, pageId: null })),
    ];
    // Conditional deletes run in parallel. Absence is then verified
    // once with scoped pages/trash indexes instead of one verify
    // request per removed file; nothing is reported cleaned while
    // a removed path is still listed.
    await mapBounded(removals, async (removal) => {
      await store.remove(removal.path, removal.rev, { verify: false });
      operationCache.delete(removal.path);
      markerCache.delete(removal.path);
    });
    const [remainingPages, remainingTrash] = await Promise.all([
      markers.length ? listEntries('pages/') : [],
      listEntries('trash/'),
    ]);
    const stillListed = new Set([
      ...remainingPages.map((entry) => entry.path),
      ...remainingTrash.map((entry) => entry.path),
    ]);
    const unverified = removals.filter((removal) => stillListed.has(removal.path));
    if (unverified.length) {
      throw new Error(`cleanup delete unverified: ${unverified.map((r) => r.path).join(', ')}`);
    }
    pruneCache(markerCache, new Set());
    const removedPageIds = markers.map((marker) => marker.op.pageId);
    const remainingSeqs = operations.filter((op) => !eligibleSeqs.has(op.seq)).map((op) => op.seq);
    return {
      status: remainingSeqs.length ? 'partial' : 'cleaned',
      cleanedSeqs: eligible.map((op) => op.seq),
      remainingSeqs,
      removedPageIds,
      blockers,
    };
  }

  // Seed the own-card cache from persisted session state so the
  // fresh pre-upload check is one revision stat, not a full card
  // read. The stat still runs fresh before every upload window;
  // a changed revision forces a full read, so a deactivation that
  // landed while the app was closed is still caught.
  function seedPresence(card) {
    if (card?.deviceId && card?.rev) presenceCache.set(card.deviceId, card);
  }
  function seedSequence(sequence) {
    if (Number.isInteger(sequence?.nextSeq) && sequence.nextSeq >= 1 && sequence.rev) {
      sequenceCache = {
        id: typeof sequence.id === 'string' && sequence.id ? sequence.id : null,
        nextSeq: sequence.nextSeq,
        rev: sequence.rev,
      };
    }
  }
  function exportSequence() {
    return sequenceCache ? { ...sequenceCache } : null;
  }

  return {
    seedPresence,
    seedSequence,
    exportSequence,
    readPresenceCards,
    readPresence,
    upsertPresence,
    readOperationWatermark,
    acknowledgeOperationWatermark,
    knownOperationWatermark,
    acknowledgeKnownWatermark,
    setDeviceActive,
    readOperations,
    allocateOperation,
    appendAllocatedOperation,
    appendOperation,
    warmSequenceCache,
    readSnapshots,
    previewSnapshotRetention,
    createSnapshot,
    cleanup,
  };
}
