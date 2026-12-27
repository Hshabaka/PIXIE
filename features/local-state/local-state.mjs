// PIXIE features: versioned whole local state, cross-tab safe.
//
// The whole app state (settings, session, mirror pairs,
// automation marker, history) lives in one local-storage blob.
// Two open tabs each hold a copy in memory; without protection
// the tab that persists last silently clobbers everything the
// other tab changed since it loaded -- a page edit, a mirror
// revision pair, the automation handled marker.
//
// Protection: every persist writes an envelope carrying a
// monotonically increasing revision and the writing tab id, and
// remembers the revision + state it based its copy on. Persist
// re-reads the blob first (the read-check-write runs in one
// synchronous block, so no other tab's persist interleaves):
//   - same revision as our base: ordinary write, revision + 1.
//   - newer revision (another tab wrote): three-way merge of
//     base / ours / theirs. Disjoint changes from both tabs
//     survive; a leaf both tabs changed differently keeps the
//     already-persisted value and is reported as a conflict so
//     the caller can surface it and preserve its in-memory edit
//     for sync, instead of silently overwriting either side.
//   - blob erased externally (account switch in another tab):
//     persist refuses; resurrecting the old account's state
//     after an explicit erase is exactly what must not happen.
// Legacy blobs without an envelope load as revision 0 and are
// upgraded on the next persist.

const ENVELOPE_KEY = '__pixieStateVersion';

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function deepEqual(a, b) {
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

const MISSING = Symbol('missing');

// Key for keyed-array entries: [id, value] pairs (engine
// base/local, conflicts, tag entries) and objects carrying an
// id/deviceId. Returns null for unkeyed arrays.
function entryKey(item) {
  if (Array.isArray(item) && item.length === 2 && typeof item[0] === 'string') {
    return `pair:${item[0]}`;
  }
  if (isPlainObject(item)) {
    if (typeof item.id === 'string') return `id:${item.id}`;
    if (typeof item.deviceId === 'string') return `device:${item.deviceId}`;
  }
  return null;
}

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

export function parseLocalStateEnvelope(raw) {
  if (raw === null || raw === undefined) return null;
  const parsed = JSON.parse(raw);
  if (isPlainObject(parsed) && parsed[ENVELOPE_KEY] === 1
    && Number.isInteger(parsed.revision) && isPlainObject(parsed.state)) {
    return {
      state: parsed.state,
      revision: parsed.revision,
      tabId: typeof parsed.tabId === 'string' ? parsed.tabId : null,
      legacy: false,
    };
  }
  if (isPlainObject(parsed)) {
    return { state: parsed, revision: 0, tabId: null, legacy: true };
  }
  throw new Error('local state blob is not an object');
}

export function createVersionedLocalState({
  storage = (() => { try { return globalThis.localStorage ?? null; } catch { return null; } })(),
  key,
  tabId = `tab-${globalThis.crypto?.randomUUID?.() ?? Math.random().toString(36).slice(2)}`,
  now = () => new Date().toISOString(),
} = {}) {
  if (!key) throw new Error('versioned local state requires a storage key');
  let baseRevision = null; // revision our in-memory copy is based on
  let baseState = null; // state at baseRevision (merge ancestor)
  let lastWrittenText = null;

  function readRaw() {
    if (!storage) throw new Error('local storage unavailable');
    return storage.getItem(key);
  }

  return {
    tabId,
    revision: () => baseRevision,
    // Initial load. Returns the parsed envelope or null when no
    // state exists yet; throws on corrupt/unavailable storage so
    // the caller keeps its backup-and-warn behaviour.
    load() {
      const envelope = parseLocalStateEnvelope(readRaw());
      if (envelope) {
        baseRevision = envelope.revision;
        baseState = envelope.state;
      } else {
        baseRevision = 0;
        baseState = null;
      }
      return envelope;
    },
    // Adopt an externally written state (storage event reload)
    // as the new merge base without writing anything.
    adoptExternal(envelope) {
      if (!envelope) return false;
      if (baseRevision !== null && envelope.revision <= baseRevision
        && envelope.tabId === tabId) return false;
      baseRevision = envelope.revision;
      baseState = envelope.state;
      lastWrittenText = null;
      return true;
    },
    // Forget the base after an explicit erase (account switch):
    // the next persist starts a fresh revision line instead of
    // refusing against the erased blob.
    reset() {
      baseRevision = 0;
      baseState = null;
      lastWrittenText = null;
    },
    // Persist `state`. Returns one of:
    //   { ok: true, revision, merged, conflicts, state }
    //   { ok: false, reason: 'erased-externally' | 'storage-failed' }
    // On a merge the returned state is what was written; the
    // caller adopts it so both tabs converge on the same copy.
    persist(state) {
      let raw;
      try {
        raw = readRaw();
      } catch {
        return { ok: false, reason: 'storage-failed' };
      }
      let current = null;
      try {
        current = parseLocalStateEnvelope(raw);
      } catch {
        current = null; // corrupt blob: caller backed it up already
      }
      if (!current && baseRevision !== null && baseRevision > 0) {
        // We based our copy on a persisted revision that is now
        // gone: another tab erased it (account switch). Writing
        // our stale copy back would resurrect the old state.
        return { ok: false, reason: 'erased-externally' };
      }
      let toWrite = state;
      let merged = false;
      let conflicts = [];
      if (current && baseRevision !== null
        && current.revision !== baseRevision) {
        if (current.tabId === tabId && current.revision > baseRevision) {
          // Our own newer write (e.g. a second persist path):
          // adopt it as base, then write ours on top.
          baseRevision = current.revision;
          baseState = current.state;
        } else {
          const result = mergeLocalStates(baseState ?? {}, state, current.state);
          toWrite = result.state;
          conflicts = result.conflicts;
          merged = true;
        }
      }
      const revision = (current?.revision ?? 0) + 1;
      const text = JSON.stringify({
        [ENVELOPE_KEY]: 1,
        revision,
        tabId,
        updatedAt: now(),
        state: toWrite,
      });
      if (text === lastWrittenText) {
        return { ok: true, revision: baseRevision, merged, conflicts, state: toWrite };
      }
      // No-op write avoidance: identical state at the revision we
      // already based on needs no new revision (and must not wake
      // other tabs with a storage event).
      if (!merged && current && current.revision === baseRevision
        && deepEqual(current.state, toWrite)) {
        return { ok: true, revision: baseRevision, merged, conflicts, state: toWrite };
      }
      try {
        storage.setItem(key, text);
      } catch {
        return { ok: false, reason: 'storage-failed' };
      }
      lastWrittenText = text;
      baseRevision = revision;
      baseState = toWrite;
      return { ok: true, revision, merged, conflicts, state: toWrite };
    },
  };
}
