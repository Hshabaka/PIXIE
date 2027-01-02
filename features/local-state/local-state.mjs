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

import { deepEqual, isPlainObject } from './equality.mjs';
import { mergeLocalStates } from './merge.mjs';

export { mergeLocalStates };

const ENVELOPE_KEY = '__pixieStateVersion';

// The browser-storage adapter: the one place UI-facing code gets
// local/session storage. UI modules never touch localStorage or
// sessionStorage directly (docs/ARCHITECTURE.md); they ask this
// feature for a safe handle whose reads/writes report failure
// instead of throwing through render or startup. `kind` is
// 'local' or 'session'; an injected storage (tests) is wrapped
// the same way.
export function browserStorage(kind = 'local', injected) {
  let store = injected ?? null;
  if (injected === undefined) {
    try {
      store = (kind === 'session' ? globalThis.sessionStorage : globalThis.localStorage) ?? null;
    } catch { store = null; }
  }
  return {
    available: Boolean(store),
    get(key) {
      if (!store) return null;
      return store.getItem(key);
    },
    // Probe that storage is readable at all (throws when blocked,
    // unlike get() on a missing handle): restore uses this to tell
    // "blocked" apart from "nothing saved yet".
    probe(key) {
      if (!store) throw new Error('local storage unavailable');
      return store.getItem(key);
    },
    set(key, value) {
      try { store?.setItem(key, value); return Boolean(store); } catch { return false; }
    },
    // Removal is fail-closed: an erase that cannot remove must
    // stop its caller (account switch), never report success.
    remove(key) {
      if (!store) throw new Error('local storage unavailable');
      store.removeItem(key);
      return true;
    },
  };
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
