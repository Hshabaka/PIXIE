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
// Snapshot filenames carry their claimed coverage and creation
// stamp (proof-snapshot-through-<seq>-<yyyymmddhhmmss>-<device>),
// so a scoped backups/ index alone ranks prior snapshots. The
// claim is only trusted for coverage after the highest-ranked
// snapshot's content is read and verified (readSnapshots), or
// when a new snapshot's own readback proves its throughSeq.
const SNAPSHOT_INDEX_PATH = /^backups\/proof-snapshot-through-(\d+)(?:-(\d{14}))?(?:-.*)?\.json$/;

export function snapshotIndexEntry({ path, rev = null }) {
  const match = SNAPSHOT_INDEX_PATH.exec(path);
  const stamp = match?.[2] ?? null;
  const createdAt = stamp
    ? `${stamp.slice(0, 4)}-${stamp.slice(4, 6)}-${stamp.slice(6, 8)}`
      + `T${stamp.slice(8, 10)}:${stamp.slice(10, 12)}:${stamp.slice(12, 14)}.000Z`
    : null;
  return {
    path,
    rev,
    throughSeq: match ? Number(match[1]) : null,
    createdAt: createdAt && Number.isFinite(Date.parse(createdAt)) ? createdAt : null,
  };
}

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
  let snapshotIndexCache = null; // last scoped backups/ index entries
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

  async function listPresenceEntries() {
    return (await listEntries('devices/'))
      .filter((entry) => /^devices\/device-[A-Za-z0-9-]+\.json$/.test(entry.path));
  }

  async function readPresenceCards(prefetchedEntries = null) {
    const entries = prefetchedEntries ?? await listPresenceEntries();
    const cards = (await mapBounded(entries, async ({ path, rev, id }) => {
      const deviceId = path.slice('devices/'.length, -'.json'.length);
      const cached = presenceCache.get(deviceId)?.path === path
        ? presenceCache.get(deviceId) : null;
      if (cached && rev && cached.rev === rev) {
        return id && cached.id !== id ? { ...cached, id } : cached;
      }
      const entry = await readListed(path, 'presence-card', rev);
      if (!entry) return null;
      const card = { ...assertRecordFilename('presence', path, parsePresence(entry.text)), path, rev: entry.rev, id: entry.id ?? id ?? null };
      presenceCache.set(card.deviceId, card);
      return card;
    })).filter(Boolean);
    const liveIds = new Set(cards.map((card) => card.deviceId));
    for (const deviceId of presenceCache.keys()) {
      if (!liveIds.has(deviceId)) presenceCache.delete(deviceId);
    }
    return cards.sort((a, b) => a.name.localeCompare(b.name) || a.deviceId.localeCompare(b.deviceId));
  }

  async function readPresence(deviceId, { fresh = false, forceContent = false } = {}) {
    if (!fresh && presenceCache.has(deviceId)) return presenceCache.get(deviceId);
    // Fresh deactivation check before upload: one scoped stat of the
    // known card. If its revision is unchanged, the cached card is
    // still exact and no content read is paid for.
    if (fresh && !forceContent && presenceCache.has(deviceId) && store.stat) {
      const cached = presenceCache.get(deviceId);
      const stat = await store.stat(presencePath(deviceId));
      if (stat && stat.rev === cached.rev) {
        const card = stat.id && cached.id !== stat.id ? { ...cached, id: stat.id } : cached;
        presenceCache.set(deviceId, card);
        return card;
      }
      if (!stat) presenceCache.delete(deviceId);
    }
    const path = presencePath(deviceId);
    // A changed card revision (for example a stale persisted card
    // from the old deferred heartbeat, or a real deactivation)
    // needs the card content to decide active state, but not a
    // second metadata request: the fresh stat already supplied
    // the revision, and the devices listing is cached from it.
    const entry = (fresh || forceContent) && presenceCache.has(deviceId) && store.readContent
      ? await store.readContent(path, { reason: 'presence-refresh' })
      : await store.read(path);
    const card = entry ? { ...assertRecordFilename('presence', path, parsePresence(entry.text)), path, rev: entry.rev, id: entry.id ?? presenceCache.get(deviceId)?.id ?? null } : null;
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
        : await readPresence(deviceId, { fresh: fresh || attempt > 0, forceContent: attempt > 0 });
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
        const written = await store.write(path, serializePresence(card), existing?.rev ?? null, {
          reason: 'presence-write-put', knownItemId: existing?.id ?? null,
        });
        const saved = { ...card, path, rev: written.rev, id: written.id ?? existing?.id ?? null };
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
    if (sequenceListed && sequenceListed.rev && sequenceCache?.rev === sequenceListed.rev) {
      // Persisted allocation point proves this exact sequence
      // revision; after a reload its content need not be re-read
      // merely because the in-memory fingerprint cache is cold.
      watermark = Math.max(watermark, sequenceCache.nextSeq - 1);
      sequenceCache = { ...sequenceCache, id: sequenceListed.id ?? sequenceCache.id ?? null };
      watermarkCache = { fingerprint, watermark };
      return watermark;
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
      const existing = await readPresence(deviceId, { fresh: true, forceContent: attempt > 0 });
      if (!existing) throw new Error(`unknown device: ${deviceId}`);
      const at = now();
      const card = {
        ...existing,
        active: active === true,
        updatedAt: at,
        deactivatedAt: active ? null : at,
      };
      try {
        const written = await store.write(path, serializePresence(card), existing.rev, {
          reason: 'presence-write-put', knownItemId: existing.id ?? null,
        });
        const saved = { ...card, path, rev: written.rev, id: written.id ?? existing.id ?? null };
        presenceCache.set(deviceId, saved);
        return saved;
      } catch (error) {
        if (!isRevMismatch(error) || attempt === 4) throw error;
      }
    }
    throw new Error('device activation update kept conflicting');
  }

  async function readOperations(prefetchedEntries = null) {
    const entries = prefetchedEntries ?? await listEntries('trash/');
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
      }, 8),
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
    operationCache.set(path, { rev, op });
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

  // Filename/revision index of prior snapshots: no content reads.
  // throughSeq here is the filename claim, not yet proof.
  async function readSnapshotIndex() {
    const entries = (await listEntries('backups/'))
      .filter((entry) => SNAPSHOT_PATH.test(entry.path))
      .map((entry) => snapshotIndexEntry(entry));
    pruneCache(snapshotCache, new Set(entries.map((entry) => entry.path)));
    snapshotIndexCache = entries;
    return entries.sort((a, b) => (a.throughSeq ?? -1) - (b.throughSeq ?? -1)
      || String(a.path).localeCompare(String(b.path)));
  }

  // Coverage proof without reading every snapshot body: rank by
  // the filename claim, then read contents from the highest claim
  // down only until one verifies at or above every remaining
  // claim. Normally that is exactly one content read (zero when
  // its revision is cached); a lying or malformed highest file
  // falls through to the next candidate instead of inflating or
  // blocking coverage. Unverified entries keep their filename
  // claim marked indexed, for retention ranking only; the last
  // entry's throughSeq is always content-verified, which is the
  // value cleanup and the watermark rely on.
  async function readSnapshots({ verifyAll = false, index: prefetchedIndex = null } = {}) {
    const index = prefetchedIndex ?? await readSnapshotIndex();
    const byPath = new Map(index.map((entry) => [entry.path, {
      path: entry.path,
      rev: entry.rev,
      snapshot: {
        kind: 'proof-snapshot',
        throughSeq: entry.throughSeq ?? 0,
        createdAt: entry.createdAt,
        indexed: true,
      },
    }]));
    const claim = (entry) => entry.throughSeq ?? Number.MAX_SAFE_INTEGER;
    const candidates = [...index].sort((a, b) =>
      claim(b) - claim(a) || String(b.path).localeCompare(String(a.path)));
    let verifiedThrough = -1;
    // Retention deletes by rank, so it verifies every snapshot
    // body (bounded parallel, revision-cached) instead of trusting
    // filename claims: a renamed file must never hide the snapshot
    // covering an incomplete deletion. Ordinary cleanup keeps the
    // one-content-read coverage proof above.
    async function verifyCandidate(candidate) {
      const cached = snapshotCache.get(candidate.path);
      let snapshot = cached && candidate.rev && cached.rev === candidate.rev
        ? cached.snapshot : null;
      let rev = candidate.rev;
      if (!snapshot) {
        const entry = await readListed(candidate.path, 'snapshot', candidate.rev);
        if (!entry) { byPath.delete(candidate.path); return; }
        rev = entry.rev;
        try {
          snapshot = parseSnapshot(entry.text);
        } catch {
          // A malformed snapshot proves no coverage; it must not
          // block cleanup or hide a valid covering snapshot.
          byPath.set(candidate.path, {
            path: candidate.path, rev,
            snapshot: { kind: 'proof-snapshot', throughSeq: 0, createdAt: candidate.createdAt, indexed: true, malformed: true },
          });
          return;
        }
        snapshotCache.set(candidate.path, { rev, snapshot });
      }
      byPath.set(candidate.path, { path: candidate.path, rev, snapshot, verified: true });
      verifiedThrough = Math.max(verifiedThrough, snapshot.throughSeq);
    }
    if (verifyAll) {
      await mapBounded(candidates, verifyCandidate, 8);
    } else {
      for (const candidate of candidates) {
        if (candidate.throughSeq !== null
            && candidate.throughSeq <= verifiedThrough) break;
        await verifyCandidate(candidate);
      }
    }
    return [...byPath.values()]
      .sort((a, b) => a.snapshot.throughSeq - b.snapshot.throughSeq
        || String(a.path).localeCompare(String(b.path)));
  }

  // Operation filename/revision index plus the sequence watermark.
  // Operation bodies are never read here: seq comes from the
  // filename, and the sequence content is read only when its
  // listed revision differs from the cached allocation point.
  async function readOperationIndex() {
    const entries = await listEntries('trash/');
    const operations = entries
      .map((entry) => {
        const match = OPERATION_PATH.exec(entry.path);
        return match ? { seq: Number(match[1]), path: entry.path, rev: entry.rev ?? null } : null;
      })
      .filter(Boolean)
      .sort((a, b) => a.seq - b.seq);
    const sequenceListed = entries.find((entry) => entry.path === SEQUENCE_PATH) ?? null;
    let watermark = operations.at(-1)?.seq ?? 0;
    if (sequenceListed && sequenceListed.rev !== sequenceCache?.rev) {
      const sequenceEntry = await readListed(SEQUENCE_PATH, 'operation-sequence', sequenceListed.rev);
      if (!sequenceEntry) throw new Error('operation sequence vanished while reading index');
      const raw = JSON.parse(sequenceEntry.text);
      if (raw.schema !== undefined && !RECORD_SCHEMAS.sequence.readable.includes(raw.schema)
          || !Number.isInteger(raw.nextSeq) || raw.nextSeq < 1) throw new Error('malformed operation sequence');
      watermark = Math.max(watermark, raw.nextSeq - 1);
      sequenceCache = {
        id: sequenceEntry.id ?? sequenceListed.id ?? null,
        nextSeq: Math.max(raw.nextSeq, watermark + 1),
        rev: sequenceEntry.rev,
      };
    } else if (sequenceCache) {
      watermark = Math.max(watermark, sequenceCache.nextSeq - 1);
    }
    return { operations, watermark, sequenceListed: Boolean(sequenceListed), entries };
  }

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
        ops ? null : readOperationIndex(),
        // A persisted backups/ index is enough for the embedded
        // prior-snapshot list: coverage comes from the fresh trash
        // index plus this snapshot's own readback, never from a
        // filename claim. Cleanup still lists backups/ fresh and
        // matches the verified coverage revision before trusting it.
        ops ? null : (snapshotIndexCache ?? readSnapshotIndex()),
        cards ? null : readPresenceCards(),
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
            const cached = snapshotCache.get(entry.path);
            return cached && entry.rev && cached.rev === entry.rev
              ? cached.snapshot.throughSeq ?? 0 : 0;
          }));
          if (cachedCoverage > 0) {
            indexWatermark = cachedCoverage;
          } else {
            const verified = await readSnapshots();
            indexWatermark = verified.at(-1)?.snapshot.throughSeq ?? 0;
          }
        }
      }
      cards ??= readCards;
    }
    const throughSeq = Math.max(
      ops?.at(-1)?.seq ?? 0,
      indexWatermark,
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
        if (snapshotIndexCache) {
          snapshotIndexCache = [...snapshotIndexCache.filter((entry) => entry.path !== path),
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

  // Approved retention plan over content-verified snapshots.
  // protectedThroughSeq is the latest operation whose deletion
  // cleanup has not completed; the newest snapshot covering it
  // is never a candidate. Preview and execution share this plan.
  async function snapshotRetentionState(options = {}) {
    const [opIndex, presenceCards, snapshots] = await Promise.all([
      readOperationIndex(), readPresenceCards(),
      readSnapshots({ verifyAll: true }),
    ]);
    const active = presenceCards.filter((card) => card.active !== false);
    const snapshotSeq = Math.max(0, ...snapshots
      .filter((entry) => entry.verified)
      .map((entry) => entry.snapshot.throughSeq ?? 0));
    const latestSeq = opIndex.operations.at(-1)?.seq ?? 0;
    const watermark = Math.max(latestSeq, opIndex.watermark ?? 0);
    const cleanupFloorSeq = active.length
      ? Math.min(...active.map((card) => card.appliedOp ?? 0), snapshotSeq)
      : 0;
    const protectedThroughSeq = latestSeq > 0
      ? latestSeq
      : (watermark > snapshotSeq ? watermark : 0);
    return {
      ...snapshotRetentionPlan(snapshots, {
        cleanupFloorSeq, protectedThroughSeq, ...options,
      }),
      latestSeq,
      watermark,
      snapshotSeq,
    };
  }

  async function previewSnapshotRetention(options = {}) {
    return snapshotRetentionState(options);
  }

  // Execute the approved retention policy: conditional deletes
  // by exact revision, bounded parallel, then one scoped backups/
  // index verifies absence. A candidate without a revision, or
  // whose revision moved, is kept and named; nothing is reported
  // removed while it is still listed.
  async function pruneSnapshotRetention(options = {}) {
    const plan = await snapshotRetentionState(options);
    const removable = plan.candidates.filter((entry) => entry.rev);
    const skipped = plan.candidates.filter((entry) => !entry.rev)
      .map((entry) => ({ ...entry, reason: 'missing-revision-keep' }));
    const removed = [];
    const failed = [];
    await mapBounded(removable, async (entry) => {
      try {
        await store.remove(entry.path, entry.rev, { verify: false });
        removed.push(entry);
      } catch (error) {
        if (isRevMismatch(error)) {
          failed.push({ ...entry, reason: 'revision-moved-keep' });
          return;
        }
        throw error;
      }
    }, 8);
    if (removed.length) {
      const remaining = new Set((await listEntries('backups/'))
        .map((entry) => entry.path));
      const unverified = removed.filter((entry) => remaining.has(entry.path));
      if (unverified.length) {
        throw new Error(
          `snapshot retention delete unverified: ${unverified.map((e) => e.path).join(', ')}`);
      }
      const removedPaths = new Set(removed.map((entry) => entry.path));
      for (const path of removedPaths) snapshotCache.delete(path);
      if (snapshotIndexCache) {
        snapshotIndexCache = snapshotIndexCache
          .filter((entry) => !removedPaths.has(entry.path));
      }
    }
    return {
      ...plan,
      status: failed.length || skipped.length ? 'partial' : 'pruned',
      removed: removed.sort((a, b) => String(a.path).localeCompare(String(b.path))),
      skipped: [...skipped, ...failed],
    };
  }

  // Revalidate previously proved snapshot coverage against a
  // fresh backups/ index before cleanup removes anything: the
  // covering snapshot may have been deleted (retention elsewhere,
  // manual removal) since it was proved, and a bare remembered
  // number must never authorize final deletion on its own. One
  // scoped index, overlapped with the other cleanup indexes, is
  // the whole cost when the exact path+revision is still listed
  // in the verified-coverage cache; only when the cache cannot
  // prove coverage for this watermark is the highest remaining
  // snapshot's content verified (reusing the same index, so no
  // second listing). Ordinary sync never pays any of this.
  async function revalidateSnapshotCoverage(watermark) {
    const index = await readSnapshotIndex();
    const cachedCoverage = Math.max(0, ...index.map((entry) => {
      const cached = snapshotCache.get(entry.path);
      return cached && entry.rev && cached.rev === entry.rev
        ? cached.snapshot.throughSeq ?? 0 : 0;
    }));
    if (cachedCoverage >= watermark) return cachedCoverage;
    const snapshots = await readSnapshots({ index });
    return snapshots.at(-1)?.snapshot.throughSeq ?? 0;
  }

  // knownSnapshotSeq is coverage this session already proved by
  // content readback (its own snapshot creation) or by a verified
  // readSnapshots. It is only a hint for where coverage should
  // be: before any removal it is revalidated against a fresh
  // backups/ index (above), so a since-deleted snapshot blocks
  // cleanup instead of being trusted from memory. Cards and
  // operations are likewise read fresh in parallel, so no guard
  // is stale. The revalidation index is skipped entirely when
  // there is no watermark to cover or the known coverage already
  // falls short (cleanup blocks either way), and snapshot
  // content is re-read only when the verified cache cannot prove
  // the exact listed revision.
  async function cleanup({ knownSnapshotSeq = null, knownPages = [] } = {}) {
    // Exact base revisions the session already synced prove a
    // page's deleted flag at that revision; seed the marker cache
    // so cleanup need not re-read those page contents merely to
    // prove no marker exists (live cleanup read both pages).
    for (const known of knownPages ?? []) {
      if (known?.id && known.rev && typeof known.deleted === 'boolean') {
        markerCache.set(pagePath(known.id), {
          rev: known.rev, deleted: known.deleted, pageId: known.id,
        });
      }
    }
    // Eligibility and blockers need only operation seqs (filename
    // index), fresh presence cards, and verified snapshot
    // coverage — all in parallel, no operation bodies. Once the
    // operation index and snapshot coverage prove cleanup is
    // potentially eligible, the pages index (marker proof) starts
    // in parallel with presence-card contents instead of serially
    // after them; a lagging-device block may therefore pay that
    // one speculative index, overlapped, while snapshot-missing
    // and empty cleanups never start it.
    const opIndexPromise = readOperationIndex();
    const presenceCardsPromise = readPresenceCards();
    // Coverage actually proven for this cleanup: a fresh verified
    // read when nothing is known, otherwise the known number
    // revalidated once the watermark is known (and only when it
    // could authorize removal). Starts as soon as the operation
    // index lands, overlapped with presence cards and the
    // speculative pages index.
    const coveragePromise = knownSnapshotSeq === null
      ? readSnapshots().then((snaps) => snaps.at(-1)?.snapshot.throughSeq ?? 0)
      : opIndexPromise.then((index) => {
        const watermark = Math.max(
          index.operations.at(-1)?.seq ?? 0, index.watermark ?? 0,
        );
        return watermark > 0 && knownSnapshotSeq >= watermark
          ? revalidateSnapshotCoverage(watermark)
          : knownSnapshotSeq;
      });
    const pagesIndexPromise = Promise.all([opIndexPromise, coveragePromise])
      .then(([index, coverage]) => {
        const latest = index.operations.at(-1)?.seq ?? 0;
        const watermark = Math.max(latest, index.watermark ?? 0);
        return watermark > 0 && coverage >= watermark
          ? listEntries('pages/') : null;
      })
      .then((entries) => ({ entries }), (error) => ({ error }));
    const [opIndex, presenceCards, snapshotSeq] = await Promise.all([
      opIndexPromise, presenceCardsPromise, coveragePromise,
    ]);
    const operations = opIndex.operations;
    const latestSeq = operations.at(-1)?.seq ?? 0;
    const watermark = Math.max(latestSeq, opIndex.watermark ?? 0);
    const active = presenceCards.filter((card) => card.active !== false);
    const lagging = active
      .filter((card) => card.appliedOp < (latestSeq || watermark))
      .map((card) => ({
        deviceId: card.deviceId, name: card.name,
        appliedOp: card.appliedOp, latestSeq: latestSeq || watermark,
      }));
    const blockers = {
      noActiveDevices: active.length === 0,
      lagging,
      snapshotSeq,
      latestSeq,
      snapshotMissing: watermark > 0 && snapshotSeq < watermark,
    };
    const eligible = operations.length
      ? cleanupEligible(operations, presenceCards, snapshotSeq) : [];
    if (operations.length && !eligible.length) {
      await pagesIndexPromise; // settle speculative index for a complete ledger
      return {
        status: 'blocked', cleanedSeqs: [],
        remainingSeqs: operations.map((op) => op.seq),
        removedPageIds: [], remainingPageIds: [], failures: [], blockers,
      };
    }
    const fullCleanup = eligible.length === operations.length
      && active.length > 0 && !lagging.length && !blockers.snapshotMissing;

    // Marker removal is final deletion: a deleted page marker is
    // removed only when its latest eligible operation is a delete
    // for that exact page. A marker whose operation append is
    // still pending elsewhere has no such proof and is retained,
    // as is an empty-log marker. Partial cleanup likewise retains
    // an eligible delete operation while its marker still exists,
    // so the proof survives until a full cleanup can use it.
    const eligibleBodies = await mapBounded(eligible, async (op) => {
      const cached = operationCache.get(op.path);
      if (cached && op.rev && cached.rev === op.rev) return { ...cached.op, path: op.path, rev: op.rev };
      const entry = await readListed(op.path, 'operation', op.rev);
      if (!entry) return null;
      const body = assertRecordFilename('operation', op.path, parseOperation(entry.text));
      operationCache.set(op.path, { rev: entry.rev, op: body });
      return { ...body, path: op.path, rev: entry.rev };
    }, 8);
    const latestEligibleByPage = new Map();
    for (const op of eligibleBodies.filter(Boolean)) {
      if (!latestEligibleByPage.has(op.pageId)
          || op.seq > latestEligibleByPage.get(op.pageId).seq) {
        latestEligibleByPage.set(op.pageId, op);
      }
    }
    let markers = [];
    let deletedMarkerIds = new Set();
    if (operations.length && watermark > 0
        && (fullCleanup || eligibleBodies.some((op) => op?.type === 'delete'))) {
      const speculative = await pagesIndexPromise;
      if (speculative.error) throw speculative.error;
      const pageEntries = speculative.entries ?? await listEntries('pages/');
      const deleted = (await mapBounded(pageEntries, async ({ path, rev }) => {
        const cached = markerCache.get(path);
        if (cached && rev && cached.rev === rev) {
          return cached.deleted ? { path, rev, pageId: cached.pageId } : null;
        }
        const entry = await readListed(path, 'page', rev);
        if (!entry) { markerCache.delete(path); return null; }
        const page = parsePage(entry.text);
        markerCache.set(path, { rev: entry.rev, deleted: page.deleted, pageId: page.id });
        return page.deleted && pagePath(page.id) === path
          ? { path, rev: entry.rev, pageId: page.id } : null;
      }, 8)).filter(Boolean);
      deletedMarkerIds = new Set(deleted.map((marker) => marker.pageId));
      if (fullCleanup) {
        markers = deleted.filter((marker) =>
          latestEligibleByPage.get(marker.pageId)?.type === 'delete');
      }
    } else {
      await pagesIndexPromise; // settle speculative index for a complete ledger
    }
    const removableOps = eligible.filter((op) => {
      if (fullCleanup) return true;
      const body = eligibleBodies.find((item) => item?.seq === op.seq);
      return !(body?.type === 'delete' && deletedMarkerIds.has(body.pageId));
    });
    if (!operations.length && !markers.length) {
      return {
        status: 'nothing', cleanedSeqs: [], remainingSeqs: [],
        removedPageIds: [], remainingPageIds: [], failures: [], blockers,
      };
    }
    // Removal order is the convergence guarantee. Markers go
    // first and their absence is verified with one scoped pages/
    // index; operation records are removed only after every
    // marker is proven gone. A marker failure (rejected delete or
    // still listed afterwards) therefore retains every operation
    // record as its proof, so a later cleanup retries the same
    // full cleanup instead of stranding a marker whose eligible
    // delete op was already removed in parallel. An operation
    // failure after the markers are gone likewise converges: the
    // next cleanup finds no marker and removes the remaining ops.
    // Partial progress is reported explicitly (status 'partial',
    // named failures, only verified removals claimed) rather
    // than thrown after some deletes already landed. Request
    // count is unchanged: the same deletes plus one pages/ and
    // one trash/ verification index, sequenced instead of
    // parallel; each phase's deletes stay bounded-parallel at 8.
    const failures = [];
    const attemptRemovals = async (removals) => {
      const attempted = await mapBounded(removals, async (removal) => {
        try {
          await store.remove(removal.path, removal.rev, { verify: false });
          return { ...removal, removed: true };
        } catch (error) {
          return {
            ...removal, removed: false,
            reason: error?.code ?? error?.message ?? String(error),
          };
        }
      }, 8);
      return attempted;
    };
    const verifyAbsent = async (attempted, prefix) => {
      const claimed = attempted.filter((removal) => removal.removed);
      if (!claimed.length) return attempted;
      const stillListed = new Set((await listEntries(prefix))
        .map((entry) => entry.path));
      return attempted.map((removal) => (removal.removed && stillListed.has(removal.path)
        ? { ...removal, removed: false, reason: 'delete-unverified' }
        : removal));
    };

    const markerResults = markers.length
      ? await verifyAbsent(await attemptRemovals(
        markers.map((marker) => ({
          path: marker.path, rev: marker.rev, pageId: marker.pageId, seq: null,
        })),
      ), 'pages/')
      : [];
    for (const result of markerResults) {
      if (result.removed) markerCache.delete(result.path);
      else failures.push({ path: result.path, pageId: result.pageId, seq: null, reason: result.reason });
    }
    const removedPageIds = markerResults.filter((r) => r.removed).map((r) => r.pageId);
    const remainingPageIds = markerResults.filter((r) => !r.removed).map((r) => r.pageId);

    // Any marker failure retains all operation records this round.
    const opResults = !remainingPageIds.length && removableOps.length
      ? await verifyAbsent(await attemptRemovals(
        removableOps.map((op) => ({
          path: op.path, rev: op.rev, pageId: null, seq: op.seq,
        })),
      ), 'trash/')
      : [];
    for (const result of opResults) {
      if (result.removed) operationCache.delete(result.path);
      else failures.push({ path: result.path, pageId: null, seq: result.seq, reason: result.reason });
    }
    const cleanedSeqs = opResults.filter((r) => r.removed).map((r) => r.seq);
    const cleanedSet = new Set(cleanedSeqs);
    const remainingSeqs = operations
      .filter((op) => !cleanedSet.has(op.seq)).map((op) => op.seq);
    if (!failures.length) pruneCache(markerCache, new Set());
    return {
      status: failures.length || remainingSeqs.length ? 'partial' : 'cleaned',
      cleanedSeqs,
      remainingSeqs,
      removedPageIds,
      remainingPageIds,
      failures,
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
  // Persisted presence cards from a prior refresh/snapshot/
  // cleanup: a fresh devices index revision match proves the
  // cached card exact, so its content is not re-read. A changed
  // revision always forces a fresh content read.
  function seedPresenceCards(cards) {
    for (const card of cards ?? []) seedPresence(card);
  }
  function exportPresenceCards() {
    return [...presenceCache.values()];
  }
  function seedOperations(operations) {
    for (const op of operations ?? []) {
      if (Number.isInteger(op?.seq) && op.rev && op.type && op.pageId) {
        operationCache.set(operationPath(op.seq), {
          rev: op.rev,
          op: { seq: op.seq, type: op.type, pageId: op.pageId, deviceId: op.deviceId, createdAt: op.createdAt },
        });
      }
    }
  }
  function exportOperations() {
    return [...operationCache.entries()].map(([path, entry]) => ({
      ...entry.op, path, rev: entry.rev,
    }));
  }
  // One scoped devices index to learn the own card's item id
  // before an acknowledgement write, started by the session in
  // parallel with the watermark check so a pre-upgrade persisted
  // card without an id does not pay presence-resolve-index
  // serially after it. Only an exact revision match seeds the id;
  // a changed card is left for the fresh read/write guard.
  async function resolvePresenceIdentity(deviceId, expectedRev = null) {
    const entries = await listPresenceEntries();
    const entry = entries.find((item) => item.path === presencePath(deviceId)) ?? null;
    if (!entry) return null;
    const cached = presenceCache.get(deviceId);
    if (cached && (!expectedRev || entry.rev === expectedRev)) {
      const card = { ...cached, id: entry.id ?? cached.id ?? null, rev: entry.rev ?? cached.rev };
      presenceCache.set(deviceId, card);
      return card;
    }
    return { deviceId, path: entry.path, rev: entry.rev, id: entry.id ?? null };
  }
  // Persisted snapshot index + content-verified coverage. The
  // index lets a later snapshot skip the backups/ listing; the
  // coverage lets cleanup skip snapshot content only when a fresh
  // backups/ listing proves the same path at the same revision.
  // A moved/deleted snapshot therefore forces a fresh read and can
  // never inflate cleanup coverage.
  function seedSnapshotState(state) {
    if (Array.isArray(state?.index)) {
      const entries = state.index
        .filter((entry) => typeof entry?.path === 'string' && SNAPSHOT_PATH.test(entry.path))
        .map((entry) => snapshotIndexEntry(entry));
      if (entries.length) snapshotIndexCache = entries;
    }
    for (const entry of state?.coverage ?? []) {
      if (typeof entry?.path === 'string' && SNAPSHOT_PATH.test(entry.path)
          && typeof entry.rev === 'string' && entry.rev
          && Number.isInteger(entry.throughSeq) && entry.throughSeq >= 0) {
        snapshotCache.set(entry.path, {
          rev: entry.rev,
          snapshot: {
            kind: 'proof-snapshot', throughSeq: entry.throughSeq,
            createdAt: typeof entry.createdAt === 'string' ? entry.createdAt : null,
          },
        });
      }
    }
  }
  function exportSnapshotState() {
    return {
      index: (snapshotIndexCache ?? []).map(({ path, rev, throughSeq, createdAt }) => (
        { path, rev, throughSeq, createdAt }
      )),
      coverage: [...snapshotCache.entries()].map(([path, entry]) => ({
        path, rev: entry.rev,
        throughSeq: entry.snapshot.throughSeq ?? 0,
        createdAt: entry.snapshot.createdAt ?? null,
      })),
    };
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
    seedPresenceCards,
    exportPresenceCards,
    seedOperations,
    exportOperations,
    resolvePresenceIdentity,
    seedSnapshotState,
    exportSnapshotState,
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
    readOperationIndex,
    readSnapshotIndex,
    readSnapshots,
    previewSnapshotRetention,
    pruneSnapshotRetention,
    createSnapshot,
    cleanup,
  };
}
