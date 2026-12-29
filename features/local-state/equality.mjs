// PIXIE features/local-state/equality: how a local-state merge decides two
// values are the same, and what makes an array entry addressable by key.
export function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

export function deepEqual(a, b) {
  if (a === b) return true;
  if (typeof a !== typeof b || !a || !b) return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b)
      && a.length === b.length
      && a.every((item, index) => deepEqual(item, b[index]));
  }
  if (isPlainObject(a) && isPlainObject(b)) {
    const keysA = Object.keys(a);
    const keysB = Object.keys(b);
    return keysA.length === keysB.length
      && keysA.every((key) => Object.hasOwn(b, key) && deepEqual(a[key], b[key]));
  }
  return false;
}

export const MISSING = Symbol('missing');

// Key for keyed-array entries: [id, value] pairs (engine
// base/local, conflicts, tag entries) and objects carrying an
// id/deviceId. Returns null for unkeyed arrays.
export function entryKey(item) {
  if (Array.isArray(item) && item.length === 2 && typeof item[0] === 'string') {
    return `pair:${item[0]}`;
  }
  if (isPlainObject(item)) {
    if (typeof item.id === 'string') return `id:${item.id}`;
    if (typeof item.deviceId === 'string') return `device:${item.deviceId}`;
  }
  return null;
}
