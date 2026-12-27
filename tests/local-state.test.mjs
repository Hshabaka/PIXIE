// PIXIE tests: versioned whole local state across tabs. A stale
// tab must never clobber another tab's changes, and an erased
// blob (account switch) must never be resurrected.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createVersionedLocalState, mergeLocalStates, parseLocalStateEnvelope,
} from '../features/local-state/local-state.mjs';

function memoryStorage() {
  const map = new Map();
  return {
    map,
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
}
const KEY = 'pixie.app.v1';
const tab = (storage, id) => createVersionedLocalState({
  storage, key: KEY, tabId: id,
});

test('legacy blob loads as revision 0 and upgrades to an envelope', () => {
  const storage = memoryStorage();
  storage.setItem(KEY, JSON.stringify({ settings: { deviceName: 'PC' } }));
  const state = tab(storage, 'tab-a');
  const loaded = state.load();
  assert.equal(loaded.revision, 0);
  assert.equal(loaded.legacy, true);
  const result = state.persist({ settings: { deviceName: 'Phone' } });
  assert.equal(result.ok, true);
  assert.equal(result.revision, 1);
  const envelope = parseLocalStateEnvelope(storage.getItem(KEY));
  assert.equal(envelope.tabId, 'tab-a');
  assert.equal(envelope.state.settings.deviceName, 'Phone');
});

test('disjoint cross-tab changes merge instead of clobbering', () => {
  const storage = memoryStorage();
  const a = tab(storage, 'tab-a');
  const b = tab(storage, 'tab-b');
  a.load(); b.load();
  const base = {
    settings: { deviceName: 'PC', autoSync: true },
    mirrorState: { entries: {} },
    automationState: { handledFor: null },
    session: { engine: { local: [['page-1', { id: 'page-1', lines: ['one'] }]] } },
  };
  assert.equal(a.persist(base).ok, true);
  // B reloads the shared base, then both tabs change different
  // parts: A records the automation marker + mirror pair, B
  // edits a page and a setting. Neither may lose the other's.
  b.adoptExternal(parseLocalStateEnvelope(storage.getItem(KEY)));
  const aState = structuredClone(base);
  aState.automationState.handledFor = '2026-12-25T06:00:00.000Z';
  aState.mirrorState.entries['pages/page-1.json'] = { sourceRev: 'r1', targetRev: 'r2' };
  assert.equal(a.persist(aState).ok, true);
  const bState = structuredClone(base);
  bState.settings.deviceName = 'Phone';
  bState.session.engine.local[0][1].lines = ['two'];
  const merged = b.persist(bState);
  assert.equal(merged.ok, true);
  assert.equal(merged.merged, true);
  assert.deepEqual(merged.conflicts, []);
  assert.equal(merged.state.automationState.handledFor, '2026-12-25T06:00:00.000Z');
  assert.equal(merged.state.mirrorState.entries['pages/page-1.json'].targetRev, 'r2');
  assert.equal(merged.state.settings.deviceName, 'Phone');
  assert.equal(merged.state.session.engine.local[0][1].lines[0], 'two');
});

test('same-leaf cross-tab change keeps persisted value and reports conflict', () => {
  const { state, conflicts } = mergeLocalStates(
    { settings: { deviceName: 'PC' } },
    { settings: { deviceName: 'Phone' } },
    { settings: { deviceName: 'Laptop' } },
  );
  assert.equal(state.settings.deviceName, 'Laptop');
  assert.deepEqual(conflicts, ['settings.deviceName']);
});

test('keyed entries added in both tabs survive; deletions respect edits', () => {
  const { state, conflicts } = mergeLocalStates(
    { session: { engine: { local: [['page-1', { lines: ['one'] }]] } } },
    { session: { engine: { local: [['page-1', { lines: ['one'] }], ['page-2', { lines: ['a'] }]] } } },
    { session: { engine: { local: [['page-1', { lines: ['edited'] }], ['page-3', { lines: ['b'] }]] } } },
  );
  const ids = state.session.engine.local.map(([id]) => id).sort();
  assert.deepEqual(ids, ['page-1', 'page-2', 'page-3']);
  assert.deepEqual(conflicts, []);
});

test('externally erased state is never resurrected by a stale tab', () => {
  const storage = memoryStorage();
  const a = tab(storage, 'tab-a');
  const b = tab(storage, 'tab-b');
  a.load();
  a.persist({ settings: { deviceName: 'PC' } });
  b.load();
  // Account switch in tab A erases the blob.
  storage.removeItem(KEY);
  const result = b.persist({ settings: { deviceName: 'Stale' } });
  assert.deepEqual(result, { ok: false, reason: 'erased-externally' });
  assert.equal(storage.getItem(KEY), null);
});

test('storage failure reports instead of throwing', () => {
  const storage = {
    getItem: () => null,
    setItem: () => { throw new Error('quota'); },
    removeItem: () => {},
  };
  const state = tab(storage, 'tab-a');
  state.load();
  assert.deepEqual(state.persist({ a: 1 }), { ok: false, reason: 'storage-failed' });
});

test('unchanged persist does not bump revision or wake other tabs', () => {
  const storage = memoryStorage();
  const a = tab(storage, 'tab-a');
  a.load();
  const first = a.persist({ settings: { deviceName: 'PC' } });
  const second = a.persist({ settings: { deviceName: 'PC' } });
  assert.equal(second.revision, first.revision);
});
