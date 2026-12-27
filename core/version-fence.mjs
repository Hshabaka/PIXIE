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
export function parseVersion(version) {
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

export function serializeFence({ minAppVersion, deviceId, at }) {
  return `${JSON.stringify({
    schema: FENCE_SCHEMA,
    minAppVersion,
    updatedAt: at,
    updatedBy: deviceId,
  }, null, 2)}\n`;
}

// A record this build cannot read is treated as no record at all:
// the guard then raises it again from its own version instead of
// blocking every device on a damaged file.
export function parseFence(text) {
  let record;
  try {
    record = JSON.parse(text);
  } catch {
    return null;
  }
  if (record?.schema !== FENCE_SCHEMA) return null;
  if (!parseVersion(record.minAppVersion)) return null;
  return {
    minAppVersion: record.minAppVersion,
    updatedAt: typeof record.updatedAt === 'string' ? record.updatedAt : '',
    updatedBy: typeof record.updatedBy === 'string' ? record.updatedBy : '',
  };
}

// 'blocked' means this build is older than the recorded floor.
// 'raise' means this build is newer and must move the floor up.
// 'current' means the floor already matches this build.
export function fenceDecision({ fence, appVersion }) {
  if (!parseVersion(appVersion)) return 'unknown';
  if (!fence) return 'raise';
  const order = compareVersions(appVersion, fence.minAppVersion);
  if (order < 0) return 'blocked';
  return order > 0 ? 'raise' : 'current';
}
