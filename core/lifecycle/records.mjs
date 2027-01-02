// PIXIE core/lifecycle/records: presence/operation/snapshot record
// paths, filename claims, and pure serialize/parse guards. No store
// access here; lifecycle.mjs re-exports the public record API.
import { OPERATION_SCHEMA, PRESENCE_SCHEMA, RECORD_SCHEMAS, SNAPSHOT_SCHEMA, isDeviceId, isStableId } from '../schema-registry.mjs';

export { OPERATION_SCHEMA, PRESENCE_SCHEMA, SNAPSHOT_SCHEMA };
export const SEQUENCE_PATH = 'trash/sequence.json';
// One sentence for every reader that refuses a malformed sequence record.
export const SEQUENCE_ERROR = 'malformed operation sequence';

export const OPERATION_PATH = /^trash\/op-(\d+)\.json$/;
export const SNAPSHOT_PATH = /^backups\/proof-snapshot-.*\.json$/;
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

export function jsonText(value) {
  return JSON.stringify(value, null, 2) + '\n';
}

export function serializePresence(card) {
  const known = new Set(['schema', 'deviceId', 'name', 'active', 'appliedOp',
    'lastSyncAt', 'updatedAt', 'deactivatedAt', 'path', 'rev', 'id']);
  const extras = Object.fromEntries(Object.entries(card ?? {})
    .filter(([key]) => !known.has(key)));
  return jsonText({
    ...extras,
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
  const known = new Set(['schema', 'deviceId', 'name', 'active', 'appliedOp',
    'lastSyncAt', 'updatedAt', 'deactivatedAt']);
  const extras = Object.fromEntries(Object.entries(raw)
    .filter(([key]) => !known.has(key)));
  return {
    ...extras,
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

export function isRevMismatch(error) {
  return error?.code === 'rev-mismatch';
}
