// PIXIE core: single registry for persisted record schemas and
// stable-id filename rules. Writers import current versions from
// here; parsers declare readable versions here; listings validate
// that a record id is exactly the id encoded by its filename, so a
// copied/renamed file can never impersonate another record.

export const PAGE_SCHEMA = 5;
export const TAG_SCHEMA = 2;
export const PRESENCE_SCHEMA = 1;
export const OPERATION_SCHEMA = 1;
export const SEQUENCE_SCHEMA = 1;
export const SNAPSHOT_SCHEMA = 1;
export const SETTINGS_SCHEMA = 2;

// Existing synthetic ids (p1, proof-page) and generated ids
// (page-<uuid>, tag-<uuid>, device-<uuid>) all fit this shape.
// No slash, dot, whitespace, or leading punctuation can reach a
// provider path through an id.
export const STABLE_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;
export const DEVICE_ID_PATTERN = /^device-[A-Za-z0-9][A-Za-z0-9_-]{0,119}$/;

export const RECORD_SCHEMAS = Object.freeze({
  page: Object.freeze({
    kind: 'page', folder: 'pages', current: PAGE_SCHEMA,
    readable: Object.freeze([1, 2, 3, 4, PAGE_SCHEMA]), idField: 'id',
    filename: '<stable-id>.json',
  }),
  tag: Object.freeze({
    kind: 'tag', folder: 'tags', current: TAG_SCHEMA,
    readable: Object.freeze([1, TAG_SCHEMA]), idField: 'id',
    filename: '<stable-id>.json',
  }),
  presence: Object.freeze({
    kind: 'presence', folder: 'devices', current: PRESENCE_SCHEMA,
    readable: Object.freeze([PRESENCE_SCHEMA]), idField: 'deviceId',
    filename: '<device-id>.json',
  }),
  operation: Object.freeze({
    kind: 'operation', folder: 'trash', current: OPERATION_SCHEMA,
    readable: Object.freeze([OPERATION_SCHEMA]), idField: 'seq',
    filename: 'op-<zero-padded-seq>.json',
  }),
  sequence: Object.freeze({
    kind: 'sequence', folder: 'trash', current: SEQUENCE_SCHEMA,
    readable: Object.freeze([SEQUENCE_SCHEMA]), idField: null,
    filename: 'sequence.json',
  }),
  snapshot: Object.freeze({
    kind: 'snapshot', folder: 'backups', current: SNAPSHOT_SCHEMA,
    readable: Object.freeze([SNAPSHOT_SCHEMA]), idField: null,
    filename: 'proof-snapshot-<...>.json',
  }),
  settings: Object.freeze({
    kind: 'settings', folder: null, current: SETTINGS_SCHEMA,
    readable: Object.freeze([1, SETTINGS_SCHEMA]), idField: null,
    filename: null,
  }),
});

export function isStableId(value) {
  return typeof value === 'string' && STABLE_ID_PATTERN.test(value);
}

export function requireStableId(value, label = 'id') {
  if (!isStableId(value)) {
    const error = new Error(`malformed ${label}`);
    error.code = `malformed-${label.replace(/\s+/g, '-')}`;
    throw error;
  }
  return value;
}

export function isDeviceId(value) {
  return typeof value === 'string' && DEVICE_ID_PATTERN.test(value);
}

export function recordIdFromPath(kind, path) {
  const schema = RECORD_SCHEMAS[kind];
  if (!schema?.folder || typeof path !== 'string') return null;
  const prefix = `${schema.folder}/`;
  if (!path.startsWith(prefix) || !path.endsWith('.json')) return null;
  const id = path.slice(prefix.length, -'.json'.length);
  if (kind === 'presence') return isDeviceId(id) ? id : null;
  if (kind === 'operation') {
    const match = /^op-(\d+)$/.exec(id);
    return match ? Number(match[1]) : null;
  }
  return isStableId(id) ? id : null;
}

export function assertRecordFilename(kind, path, record) {
  const schema = RECORD_SCHEMAS[kind];
  const filenameId = recordIdFromPath(kind, path);
  const recordId = schema?.idField ? record?.[schema.idField] : null;
  if (filenameId === null || filenameId !== recordId) {
    const error = new Error(`${kind} filename does not match record id: ${path}`);
    error.code = `malformed-${kind}-filename`;
    throw error;
  }
  return record;
}
