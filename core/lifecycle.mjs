// PIXIE core: device presence, numbered delete/restore operations,
// synthetic snapshots, and guarded cleanup over the provider contract.
// OneDrive remains the single reference. Presence cards live in
// devices/, immutable operations in trash/, snapshots in backups/.
// Cleanup never runs ahead of every active device or its snapshot.
import { cleanupEligible } from './deletion-log.mjs';
import { pagePath, parsePage } from './page.mjs';

export const PRESENCE_SCHEMA = 1;
export const OPERATION_SCHEMA = 1;
export const SNAPSHOT_SCHEMA = 1;
export const SEQUENCE_PATH = 'trash/sequence.json';

const DEVICE_ID = /^device-[A-Za-z0-9-]+$/;
const OPERATION_PATH = /^trash\/op-(\d+)\.json$/;
const SNAPSHOT_PATH = /^backups\/proof-snapshot-.*\.json$/;

export function presencePath(deviceId) {
  if (!DEVICE_ID.test(deviceId ?? '')) throw new Error(`invalid device id: ${deviceId}`);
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
  if (raw.schema !== PRESENCE_SCHEMA || !DEVICE_ID.test(raw.deviceId ?? '')) {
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
  if (raw.schema !== OPERATION_SCHEMA || !Number.isInteger(raw.seq) || raw.seq < 1
      || (raw.type !== 'delete' && raw.type !== 'restore') || !raw.pageId || !raw.deviceId) {
    throw new Error('malformed delete/restore operation');
  }
  return {
    schema: raw.schema, seq: raw.seq, type: raw.type,
    pageId: raw.pageId, deviceId: raw.deviceId, createdAt: raw.createdAt ?? null,
  };
}

export function parseSnapshot(text) {
  const raw = JSON.parse(text);
  if (raw.schema !== SNAPSHOT_SCHEMA || raw.kind !== 'proof-snapshot'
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

  async function readPresenceCards() {
    const paths = (await store.list('devices/'))
      .filter((path) => /^devices\/device-[A-Za-z0-9-]+\.json$/.test(path));
    const cards = (await mapBounded(paths, async (path) => {
      const entry = await store.read(path);
      if (!entry) return null;
      const card = { ...parsePresence(entry.text), path, rev: entry.rev };
      presenceCache.set(card.deviceId, card);
      return card;
    })).filter(Boolean);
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
    const card = entry ? { ...parsePresence(entry.text), path, rev: entry.rev } : null;
    if (card) presenceCache.set(deviceId, card); else presenceCache.delete(deviceId);
    return card;
  }

  // Presence updates are monotonic in appliedOp. A normal sync never
  // reactivates a deactivated card; rejoining is an explicit action.
  async function upsertPresence({ deviceId, name, appliedOp = 0, lastSyncAt = null, reactivate = false, fresh = false }) {
    const path = presencePath(deviceId);
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const existing = await readPresence(deviceId, { fresh: fresh || attempt > 0 });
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
      const sequenceEntry = await store.read(SEQUENCE_PATH, { reason: 'operation-sequence' });
      if (!sequenceEntry) throw new Error('operation sequence vanished while reading watermark');
      const raw = JSON.parse(sequenceEntry.text);
      if (!Number.isInteger(raw.nextSeq) || raw.nextSeq < 1) throw new Error('malformed operation sequence');
      watermark = Math.max(watermark, raw.nextSeq - 1);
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
    const paths = (await store.list('trash/')).filter((path) => OPERATION_PATH.test(path));
    const operations = (await mapBounded(paths, async (path) => {
      const entry = await store.read(path);
      if (!entry) return null;
      const op = parseOperation(entry.text);
      if (op.seq !== Number(OPERATION_PATH.exec(path)[1])) {
        throw new Error(`operation sequence mismatch: ${path}`);
      }
      return { ...op, path, rev: entry.rev };
    })).filter(Boolean);
    return operations.sort((a, b) => a.seq - b.seq);
  }

  // The sequence file is the allocation point. Conditional writes
  // serialize concurrent appends; a crash may leave a harmless gap,
  // but a sequence is never reused after cleanup.
  async function appendOperation({ type, pageId, deviceId }) {
    if (type !== 'delete' && type !== 'restore') throw new Error(`unknown operation: ${type}`);
    presencePath(deviceId);
    for (let attempt = 0; attempt < 10; attempt += 1) {
      const operations = await readOperations();
      const sequenceEntry = await store.read(SEQUENCE_PATH, { reason: 'operation-sequence' });
      let storedNext = 1;
      if (sequenceEntry) {
        const raw = JSON.parse(sequenceEntry.text);
        if (!Number.isInteger(raw.nextSeq) || raw.nextSeq < 1) throw new Error('malformed operation sequence');
        storedNext = raw.nextSeq;
      }
      const seq = Math.max(storedNext, (operations.at(-1)?.seq ?? 0) + 1);
      try {
        await store.write(
          SEQUENCE_PATH,
          jsonText({ schema: 1, nextSeq: seq + 1 }),
          sequenceEntry?.rev ?? null,
        );
      } catch (error) {
        if (isRevMismatch(error)) continue;
        throw error;
      }
      const op = { seq, type, pageId, deviceId, createdAt: now() };
      const path = operationPath(seq);
      try {
        const { rev } = await store.write(path, serializeOperation(op), null);
        return { ...op, path, rev };
      } catch (error) {
        if (isRevMismatch(error)) continue;
        throw error;
      }
    }
    throw new Error('delete/restore log append kept conflicting');
  }

  async function readSnapshots() {
    const paths = (await store.list('backups/')).filter((path) => SNAPSHOT_PATH.test(path));
    const snapshots = (await mapBounded(paths, async (path) => {
      const entry = await store.read(path);
      return entry ? { path, rev: entry.rev, snapshot: parseSnapshot(entry.text) } : null;
    })).filter(Boolean);
    return snapshots.sort((a, b) => a.snapshot.throughSeq - b.snapshot.throughSeq);
  }

  async function createSnapshot({ deviceId, page = null, operations = null, presenceCards = null }) {
    presencePath(deviceId);
    const ops = operations ?? await readOperations();
    const cards = presenceCards ?? await readPresenceCards();
    const throughSeq = Math.max(ops.at(-1)?.seq ?? 0, await readOperationWatermark());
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
        return { path, rev, snapshot };
      } catch (error) {
        if (!isRevMismatch(error) || attempt === 4) throw error;
      }
    }
    throw new Error('snapshot creation kept conflicting');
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
    const removedPageIds = [];
    // Remove a deleted page marker only when its latest operation is
    // an eligible delete. A later restore, eligible or not, keeps it.
    const latestByPage = new Map();
    for (const op of operations) latestByPage.set(op.pageId, op);
    for (const op of latestByPage.values()) {
      if (op.type !== 'delete' || !eligibleSeqs.has(op.seq)) continue;
      const path = pagePath(op.pageId);
      const entry = await store.read(path);
      if (!entry) continue;
      const page = parsePage(entry.text);
      if (!page.deleted) continue;
      await store.remove(path, entry.rev);
      removedPageIds.push(op.pageId);
    }
    for (const op of eligible) await store.remove(op.path, op.rev);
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

  return {
    seedPresence,
    readPresenceCards,
    readPresence,
    upsertPresence,
    readOperationWatermark,
    acknowledgeOperationWatermark,
    setDeviceActive,
    readOperations,
    appendOperation,
    readSnapshots,
    createSnapshot,
    cleanup,
  };
}
