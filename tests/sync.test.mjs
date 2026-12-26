// PIXIE tests: sync foundation, synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPage, parsePage, serializePage } from '../core/page.mjs';
import { mergeLines, mergePages } from '../core/merge.mjs';
import { createSyncSession } from '../features/pages/sync-session.mjs';
import { appendOperation, cleanupEligible, deactivateDevice, pendingFor } from '../core/deletion-log.mjs';
import { createMemoryStore } from '../data/memory-store.mjs';
import { createSyncEngine } from '../core/sync-engine.mjs';

test('one device creates a page, another pulls it', async () => {
  const store = createMemoryStore();
  const phone = createSyncEngine({ store, deviceId: 'phone' });
  const laptop = createSyncEngine({ store, deviceId: 'laptop' });
  const page = createPage({ id: 'p1', title: 'Synthetic', lines: ['one', 'two'] });
  assert.equal((await phone.push(page)).status, 'synced');
  assert.deepEqual((await laptop.pull()).pulled, ['p1']);
  assert.deepEqual(laptop.getLocal('p1').lines, ['one', 'two']);
});

test('offline edits in different places merge automatically', async () => {
  const store = createMemoryStore();
  const phone = createSyncEngine({ store, deviceId: 'phone' });
  const laptop = createSyncEngine({ store, deviceId: 'laptop' });
  const base = createPage({ id: 'p1', lines: ['a', 'b', 'c'] });
  await phone.push(base);
  await laptop.pull();
  await laptop.push({ ...base, lines: ['a', 'b', 'C-laptop'] });
  const result = await phone.push({ ...base, lines: ['A-phone', 'b', 'c'] });
  assert.equal(result.status, 'merged');
  assert.deepEqual(result.page.lines, ['A-phone', 'b', 'C-laptop']);
});

test('same-line edits conflict and preserve both versions', async () => {
  const store = createMemoryStore();
  const phone = createSyncEngine({ store, deviceId: 'phone' });
  const laptop = createSyncEngine({ store, deviceId: 'laptop' });
  const base = createPage({ id: 'p1', lines: ['a'] });
  await phone.push(base);
  await laptop.pull();
  await laptop.push({ ...base, lines: ['laptop version'] });
  const result = await phone.push({ ...base, lines: ['phone version'] });
  assert.equal(result.status, 'conflict');
  assert.equal(result.local.lines[0], 'phone version');
  assert.equal(result.remote.lines[0], 'laptop version');
});

test('delete versus edit is a conflict, never a silent delete', async () => {
  const store = createMemoryStore();
  const phone = createSyncEngine({ store, deviceId: 'phone' });
  const laptop = createSyncEngine({ store, deviceId: 'laptop' });
  const base = createPage({ id: 'p1', lines: ['a'] });
  await phone.push(base);
  await laptop.pull();
  await laptop.push({ ...base, lines: ['edited'] });
  const result = await phone.push({ ...base, deleted: true });
  assert.equal(result.status, 'conflict');
});

test('mergeLines appends from both sides at different indexes', () => {
  const result = mergeLines(['a'], ['a', 'phone'], ['A', 'b']);
  assert.equal(result.ok, true);
  assert.deepEqual(result.lines, ['A', 'phone', 'b']);
});

test('deletion log cleanup waits for every active device and a snapshot', () => {
  let log = appendOperation([], { type: 'delete', pageId: 'p1', deviceId: 'phone' });
  log = appendOperation(log, { type: 'restore', pageId: 'p1', deviceId: 'laptop' });
  const cards = [
    { deviceId: 'phone', appliedOp: 2, active: true },
    { deviceId: 'laptop', appliedOp: 1, active: true },
  ];
  assert.deepEqual(pendingFor(log, cards[1]).map((op) => op.seq), [2]);
  assert.deepEqual(cleanupEligible(log, cards, 2).map((op) => op.seq), [1]);
  const retired = deactivateDevice(cards, 'laptop');
  assert.deepEqual(cleanupEligible(log, retired, 2).map((op) => op.seq), [1, 2]);
  assert.deepEqual(cleanupEligible(log, retired, 0), []);
});

test('offline edit survives a reload through exported state, then merges', async () => {
  const store = createMemoryStore();
  const phone = createSyncEngine({ store, deviceId: 'phone' });
  const laptop = createSyncEngine({ store, deviceId: 'laptop' });
  const base = createPage({ id: 'p1', lines: ['a', 'b', 'c'] });
  await phone.push(base);
  await laptop.pull();
  // Phone edits offline and the app closes; state is restored later.
  phone.setLocal({ ...base, lines: ['A-phone', 'b', 'c'] });
  const saved = JSON.parse(JSON.stringify(phone.exportState()));
  await laptop.push({ ...base, lines: ['a', 'b', 'C-laptop'] });
  const restored = createSyncEngine({ store, deviceId: 'phone' });
  restored.importState(saved);
  const result = await restored.push(restored.getLocal('p1'));
  assert.equal(result.status, 'merged');
  assert.deepEqual(result.page.lines, ['A-phone', 'b', 'C-laptop']);
});

test('pull never overwrites an unsynced local edit', async () => {
  const store = createMemoryStore();
  const phone = createSyncEngine({ store, deviceId: 'phone' });
  const laptop = createSyncEngine({ store, deviceId: 'laptop' });
  const base = createPage({ id: 'p1', lines: ['a'] });
  await phone.push(base);
  await laptop.pull();
  phone.setLocal({ ...base, lines: ['phone offline'] });
  await laptop.push({ ...base, lines: ['laptop online'] });
  const result = await phone.pull();
  assert.deepEqual(result.pulled, []);
  assert.deepEqual(result.held, ['p1']);
  assert.equal(phone.getLocal('p1').lines[0], 'phone offline');
});


test('page metadata: schema 1 parses, tags merge as a set, date conflicts visibly', () => {
  const legacy = parsePage(JSON.stringify({
    schema: 1, id: 'p1', title: 'Old', lines: ['a'], deleted: false,
  }));
  assert.deepEqual(legacy.tags, []);
  assert.equal(legacy.date, null);
  assert.equal(JSON.parse(serializePage(legacy)).schema, 2);

  const base = createPage({ id: 'p1', lines: ['a'], tags: ['keep', 'remove-me'], date: '2026-12-27' });
  const local = { ...base, tags: ['keep', 'local-tag'], date: '2026-12-28' };
  const remote = { ...base, tags: ['keep', 'remove-me', 'remote-tag'] };
  const merged = mergePages(base, local, remote);
  assert.equal(merged.ok, true);
  assert.deepEqual(merged.page.tags, ['keep', 'local-tag', 'remote-tag']);
  assert.equal(merged.page.date, '2026-12-28');

  const dateConflict = mergePages(base, local, { ...base, date: '2026-12-29' });
  assert.equal(dateConflict.ok, false);
  assert.equal(dateConflict.conflicts[0].reason, 'date-conflict');

  const deleteVsMetadata = mergePages(
    base,
    { ...base, tags: ['keep', 'remove-me', 'new-tag'] },
    { ...base, deleted: true },
  );
  assert.equal(deleteVsMetadata.ok, false);
  assert.equal(deleteVsMetadata.conflicts[0].reason, 'delete-vs-edit');
});

test('delete log append failure keeps pending op and retries without duplicate', async () => {
  const memory = createMemoryStore();
  let failOperationOnce = true;
  const store = {
    ...memory,
    ensureLayout: async () => ({ folders: [] }),
    write: async (path, text, expectedRev) => {
      if (failOperationOnce && /^trash\/op-/.test(path)) {
        failOperationOnce = false;
        throw new Error('synthetic operation append failure');
      }
      return memory.write(path, text, expectedRev);
    },
  };
  const session = createSyncSession({
    store, deviceId: 'device-laptop', deviceName: () => 'Home PC',
  });
  const page = session.createLocalPage({ id: 'page-pending-op', lines: ['one'] });
  await session.syncAll();
  session.setLocal({ ...page, deleted: true });
  const deleted = await session.syncAll();
  assert.match(deleted.pushes[0].warning, /will retry/);
  assert.deepEqual(session.status().pendingOps, [{ type: 'delete', pageId: page.id }]);
  await session.pull();
  assert.deepEqual(session.status().pendingOps, []);
  assert.equal((await session.lifecycle.readOperations()).length, 1);
});
