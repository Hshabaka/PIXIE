// PIXIE core/version-fence: the old-build write fence record.
// One small file in the records folder records the newest app version
// that has written to the cloud. A build older than that record may
// still Pull (reading is always safe), but every upload waits until
// the device updates, and its unsynced edits stay local. Pure
// parsing and comparison only; the session guard does the I/O.

export const FENCE_PATH = 'records/fence.json';
export const FENCE_SCHEMA = 1;

// Three numeric parts, compared left to right. Anything else is
// unknown, and an unknown version never locks a device out: a build
// whose version cannot be read is not evidence that it is old.
function parseVersion(version) {
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(String(version ?? ''));
  return match ? match.slice(1).map(Number) : null;
}

export function compareVersions(left, right) {
  const a = parseVersion(left);
  const b = parseVersion(right);
  if (!a || !b) return 0;
  for (let i = 0; i < 3; i += 1) {
    if (a[i] !== b[i]) return a[i] > b[i] ? 1 : -1;
  }
  return 0;
}

export function serializeFence({ minAppVersion, deviceId, at, extras = {} }) {
  // Future fields a newer build recorded survive a raise by this
  // build; known fields always win over a same-named extra.
  const { schema, minAppVersion: _m, updatedAt: _u, updatedBy: _b, ...rest } = extras ?? {};
  return `${JSON.stringify({
    ...rest,
    schema: FENCE_SCHEMA,
    minAppVersion,
    updatedAt: at,
    updatedBy: deviceId,
  }, null, 2)}\n`;
}

// A record this build cannot read is NOT no record: it may be a
// future build's fence (newer schema, or a version shape this
// build does not parse), and overwriting it with this build's
// version would silently downgrade the floor and re-admit old
// builds. Unreadable records are named as such and the guard
// fails closed on them; only a genuinely absent record raises.
export function parseFence(text) {
  let record;
  try {
    record = JSON.parse(text);
  } catch {
    return { unreadable: true, reason: 'malformed' };
  }
  if (!record || typeof record !== 'object' || Array.isArray(record)) {
    return { unreadable: true, reason: 'malformed' };
  }
  if (record.schema !== FENCE_SCHEMA) {
    return {
      unreadable: true,
      reason: Number.isInteger(record.schema) && record.schema > FENCE_SCHEMA
        ? 'future-schema' : 'malformed',
      schema: record.schema ?? null,
      minAppVersion: typeof record.minAppVersion === 'string'
        ? record.minAppVersion : null,
    };
  }
  if (!parseVersion(record.minAppVersion)) {
    return {
      unreadable: true, reason: 'unknown-version-shape',
      minAppVersion: typeof record.minAppVersion === 'string'
        ? record.minAppVersion : null,
    };
  }
  const { schema, minAppVersion, updatedAt, updatedBy, ...extras } = record;
  return {
    minAppVersion,
    updatedAt: typeof updatedAt === 'string' ? updatedAt : '',
    updatedBy: typeof updatedBy === 'string' ? updatedBy : '',
    extras,
  };
}

// 'blocked' means this build is older than the recorded floor.
// 'raise' means this build is newer and must move the floor up.
// 'current' means the floor already matches this build.
export function fenceDecision({ fence, appVersion }) {
  if (fence?.unreadable) return 'unreadable';
  if (!parseVersion(appVersion)) return 'unknown';
  if (!fence) return 'raise';
  const order = compareVersions(appVersion, fence.minAppVersion);
  if (order < 0) return 'blocked';
  return order > 0 ? 'raise' : 'current';
}
