// PIXIE features/local-state/merge: the three-way merge itself. Disjoint
// changes from two tabs both survive; a leaf both changed differently keeps
// the persisted value and is reported, never silently overwritten.
import { MISSING, deepEqual, entryKey, isPlainObject } from './equality.mjs';

function mergeValue(base, ours, theirs, path, conflicts) {
  if (deepEqual(ours, base)) return theirs;
  if (deepEqual(theirs, base)) return ours;
  if (deepEqual(ours, theirs)) return ours;
  if (isPlainObject(base) && isPlainObject(ours) && isPlainObject(theirs)) {
    const merged = {};
    const keys = new Set([
      ...Object.keys(base), ...Object.keys(ours), ...Object.keys(theirs),
    ]);
    for (const key of keys) {
      const value = mergeValue(
        Object.hasOwn(base, key) ? base[key] : MISSING,
        Object.hasOwn(ours, key) ? ours[key] : MISSING,
        Object.hasOwn(theirs, key) ? theirs[key] : MISSING,
        path ? `${path}.${key}` : key,
        conflicts,
      );
      if (value !== MISSING) merged[key] = value;
    }
    return merged;
  }
  if (Array.isArray(base) && Array.isArray(ours) && Array.isArray(theirs)) {
    return mergeArray(base, ours, theirs, path, conflicts);
  }
  if (ours === MISSING || theirs === MISSING) {
    // Deleted on one side, changed on the other: keep the
    // changed value; deletion never silently wins over an edit.
    conflicts.push(path);
    return ours === MISSING ? theirs : ours;
  }
  // Both sides changed the same leaf differently. The persisted
  // value (theirs) stays durable; ours remains in the caller's
  // memory and the conflict is reported, never silently dropped
  // or silently overwritten.
  conflicts.push(path);
  return theirs;
}

function mergeArray(base, ours, theirs, path, conflicts) {
  const keyed = [base, ours, theirs].every((list) =>
    list.every((item) => entryKey(item) !== null));
  if (keyed && (base.length || ours.length || theirs.length)) {
    const byKey = (list) => new Map(list.map((item) => [entryKey(item), item]));
    const baseMap = byKey(base);
    const oursMap = byKey(ours);
    const theirsMap = byKey(theirs);
    const keys = [
      ...theirs.map(entryKey),
      ...ours.map(entryKey).filter((key) => !theirsMap.has(key)),
    ];
    const merged = [];
    for (const key of keys) {
      const value = mergeValue(
        baseMap.has(key) ? baseMap.get(key) : MISSING,
        oursMap.has(key) ? oursMap.get(key) : MISSING,
        theirsMap.has(key) ? theirsMap.get(key) : MISSING,
        `${path}[${key}]`,
        conflicts,
      );
      if (value !== MISSING) merged.push(value);
    }
    return merged;
  }
  // Unkeyed arrays (held/absent id lists, sync history): three-way
  // set merge by exact value. Additions from either side survive;
  // a value one side removed while the other left it untouched
  // stays removed.
  const keyOf = (item) => JSON.stringify(item);
  const baseKeys = new Set(base.map(keyOf));
  const oursKeys = new Set(ours.map(keyOf));
  const theirsKeys = new Set(theirs.map(keyOf));
  const merged = [];
  const seen = new Set();
  const keep = (item) => {
    const key = keyOf(item);
    if (!seen.has(key)) { seen.add(key); merged.push(item); }
  };
  for (const item of theirs) {
    // Kept unless ours removed a base value theirs left alone.
    if (!baseKeys.has(keyOf(item)) || oursKeys.has(keyOf(item))) keep(item);
  }
  for (const item of ours) {
    if (!theirsKeys.has(keyOf(item)) && !baseKeys.has(keyOf(item))) keep(item);
  }
  return merged;
}

// Three-way merge of whole local states. Returns the merged
// state plus the leaf paths both sides changed differently.
export function mergeLocalStates(base, ours, theirs) {
  const conflicts = [];
  const state = mergeValue(base ?? {}, ours ?? {}, theirs ?? {}, '', conflicts);
  return { state, conflicts };
}
