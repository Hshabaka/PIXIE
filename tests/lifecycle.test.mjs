// PIXIE tests: device presence, deletion-log cleanup, snapshots,
// deactivation, and returning-device safety. Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPage, pagePath, serializePage } from '../core/page.mjs';
import { createLifecycle } from '../core/lifecycle.mjs';
import { createSyncEngine } from '../core/sync-engine.mjs';
import { createMemoryStore } from './memory-store.mjs';
import { createSyncSession } from '../app/registry.mjs';

const PHONE = 'device-phone';
const LAPTOP = 'device-laptop';
const OLD = 'device-old-test';

function lifecycle(store) {
  let tick = 0;
  return createLifecycle({
    store,
    now: () => `2026-12-26T12:00:${String(tick++).padStart(2, '0')}.000Z`,
  });
}

async function seedDeletedPage(store, life) {
  const page = { ...createPage({ id: 'proof-page', lines: ['one'] }), deleted: true };
  await store.write(pagePath(page.id), serializePage(page), null);
  const op = await life.appendOperation({ type: 'delete', pageId: page.id, deviceId: PHONE });
  return { page, op };
}

test('cleanup is blocked by a lagging active device and by a missing snapshot', async () => {
  const store = createMemoryStore();
  const life = lifecycle(store);
  const { op } = await seedDeletedPage(store, life);
  await life.upsertPresence({ deviceId: PHONE, name: 'Phone', appliedOp: op.seq });
  await life.upsertPresence({ deviceId: LAPTOP, name: 'Laptop', appliedOp: 0 });

  let result = await life.cleanup();
  assert.equal(result.status, 'blocked');
  assert.deepEqual(result.blockers.lagging.map((d) => d.deviceId), [LAPTOP]);
  assert.equal(result.blockers.snapshotMissing, true);
  assert.equal((await life.readOperations()).length, 1);

  await life.upsertPresence({ deviceId: LAPTOP, name: 'Laptop', appliedOp: op.seq });
  result = await life.cleanup();
  assert.equal(result.status, 'blocked');
  assert.deepEqual(result.blockers.lagging, []);
  assert.equal(result.blockers.snapshotMissing, true);
  assert.equal((await life.readOperations()).length, 1);
});

test('cleanup runs after every active device applied the op and a snapshot exists', async () => {
  const store = createMemoryStore();
  const life = lifecycle(store);
  const { page, op } = await seedDeletedPage(store, life);
  await life.upsertPresence({ deviceId: PHONE, name: 'Phone', appliedOp: op.seq });
  await life.upsertPresence({ deviceId: LAPTOP, name: 'Laptop', appliedOp: op.seq });
  const snapshot = await life.createSnapshot({ deviceId: PHONE, page });
  assert.equal(snapshot.snapshot.throughSeq, op.seq);
  assert.match(snapshot.path, /^backups\/proof-snapshot-/);

  const result = await life.cleanup();
  assert.equal(result.status, 'cleaned');
  assert.deepEqual(result.cleanedSeqs, [op.seq]);
  assert.deepEqual(result.removedPageIds, ['proof-page']);
  assert.deepEqual(await life.readOperations(), []);
  assert.equal(await store.read(pagePath('proof-page')), null);

  // Sequence numbers are never reused after cleanup.
  const restore = await life.appendOperation({ type: 'restore', pageId: 'proof-page', deviceId: LAPTOP });
  assert.equal(restore.seq, op.seq + 1);
});

test('deactivating a dead device unblocks cleanup without reactivating it on sync', async () => {
  const store = createMemoryStore();
  const life = lifecycle(store);
  const { page, op } = await seedDeletedPage(store, life);
  await life.upsertPresence({ deviceId: PHONE, name: 'Phone', appliedOp: op.seq });
  await life.upsertPresence({ deviceId: OLD, name: 'Old test device', appliedOp: 0 });
  await life.createSnapshot({ deviceId: PHONE, page });
  assert.equal((await life.cleanup()).status, 'blocked');

  const deactivated = await life.setDeviceActive(OLD, false);
  assert.equal(deactivated.active, false);
  const afterSync = await life.upsertPresence({ deviceId: OLD, name: 'Old test device', appliedOp: 0 });
  assert.equal(afterSync.active, false);
  assert.equal((await life.cleanup()).status, 'cleaned');
});

test('concurrent delete/restore appends get unique ordered sequences', async () => {
  const store = createMemoryStore();
  const phoneLife = lifecycle(store);
  const laptopLife = lifecycle(store);
  const [a, b] = await Promise.all([
    phoneLife.appendOperation({ type: 'delete', pageId: 'proof-page', deviceId: PHONE }),
    laptopLife.appendOperation({ type: 'restore', pageId: 'proof-page', deviceId: LAPTOP }),
  ]);
  assert.deepEqual([a.seq, b.seq].sort((x, y) => x - y), [1, 2]);
  assert.deepEqual((await phoneLife.readOperations()).map((op) => op.seq), [1, 2]);
});

test('operation record collision reallocates and never reuses the taken number', async () => {
  const store = createMemoryStore();
  const life = lifecycle(store);
  await life.warmSequenceCache();
  // A concurrent record lands at the next number after warm-up.
  await store.write('trash/op-000001.json', JSON.stringify({
    schema: 1, seq: 1, type: 'delete', pageId: 'other-page',
    deviceId: LAPTOP, createdAt: '2026-12-26T00:00:00.000Z',
  }) + '\n', null);
  const op = await life.appendOperation({
    type: 'restore', pageId: 'proof-page', deviceId: PHONE,
  });
  assert.equal(op.seq, 2);
  assert.deepEqual((await life.readOperations()).map((item) => item.seq), [1, 2]);
});

test('returning stale device reviews cloud first and cannot overwrite newer edits', async () => {
  const store = createMemoryStore();
  const phone = createSyncEngine({ store, deviceId: PHONE });
  const laptop = createSyncEngine({ store, deviceId: LAPTOP });
  const base = createPage({ id: 'proof-page', lines: ['one', 'two'] });
  await phone.push(base);
  await laptop.pull();

  // Laptop goes away with an offline edit; phone moves the cloud on.
  laptop.setLocal({ ...base, lines: ['one', 'two from laptop'] });
  await phone.push({ ...base, lines: ['one from phone', 'two'] });

  const held = await laptop.pull();
  assert.deepEqual(held.held, ['proof-page']);
  assert.equal(laptop.getLocal('proof-page').lines[1], 'two from laptop');

  const result = await laptop.push(laptop.getLocal('proof-page'));
  assert.equal(result.status, 'merged');
  assert.equal(result.reviewed, true);
  assert.deepEqual(result.page.lines, ['one from phone', 'two from laptop']);
});

test('accepting a cleaned permanent deletion advances presence to the operation watermark', async () => {
  const store = createMemoryStore();
  const life = lifecycle(store);
  const phone = createSyncEngine({ store, deviceId: PHONE });
  const returning = createSyncEngine({ store, deviceId: OLD });
  const base = createPage({ id: 'proof-page', lines: ['one', 'two'] });
  await phone.push(base);
  await returning.pull();

  // Operation #1 is a restore both devices applied. The returning
  // device then saves an offline edit while operation #2 deletes
  // the page, a snapshot covers #2, and cleanup removes #2 and the
  // deleted page marker after the returning device is deactivated.
  const restore = await life.appendOperation({ type: 'restore', pageId: base.id, deviceId: PHONE });
  assert.equal(restore.seq, 1);
  await life.upsertPresence({ deviceId: PHONE, name: 'Phone', appliedOp: restore.seq });
  await life.upsertPresence({ deviceId: OLD, name: 'Returning', appliedOp: restore.seq });
  returning.setLocal({ ...base, lines: ['one', 'two final-delete-test'] });

  const deleted = { ...base, deleted: true };
  await phone.push(deleted);
  const deletion = await life.appendOperation({ type: 'delete', pageId: base.id, deviceId: PHONE });
  assert.equal(deletion.seq, 2);
  await life.upsertPresence({ deviceId: PHONE, name: 'Phone', appliedOp: deletion.seq });
  await life.setDeviceActive(OLD, false);
  const snapshot = await life.createSnapshot({ deviceId: PHONE, page: deleted });
  assert.equal(snapshot.snapshot.throughSeq, 2);
  assert.equal((await life.cleanup()).status, 'cleaned');
  assert.deepEqual(await life.readOperations(), []);
  assert.equal(await store.read(pagePath(base.id)), null);
  assert.equal(await life.readOperationWatermark(), 2);

  // Reactivation and the explicit conflict do not acknowledge the
  // cleaned deletion yet, and nothing is resurrected.
  await life.setDeviceActive(OLD, true);
  const conflict = await returning.push(returning.getLocal(base.id));
  assert.equal(conflict.status, 'conflict');
  assert.equal(conflict.reason, 'remote-deleted');
  assert.equal((await life.readPresence(OLD)).appliedOp, 1);
  assert.equal(await store.read(pagePath(base.id)), null);

  // Explicit acceptance advances accounting to the watermark even
  // though the log is empty; the page and log stay untouched.
  const accepted = await returning.resolveWith(
    { ...returning.getLocal(base.id), deleted: true },
    null,
  );
  assert.equal(accepted.status, 'already-deleted');
  const card = await life.acknowledgeOperationWatermark({
    deviceId: OLD, name: 'Returning', appliedOp: 1,
  });
  assert.equal(card.active, true);
  assert.equal(card.appliedOp, 2);
  assert.deepEqual(await life.readOperations(), []);
  assert.equal(await store.read(pagePath(base.id)), null);

  // A clean Pull confirming the same permanently removed state
  // keeps the card at the watermark, and a later snapshot does not
  // regress its coverage to operation 0.
  const pulled = await returning.pull();
  assert.deepEqual(pulled.held, []);
  assert.deepEqual(pulled.absent, [base.id]);
  assert.equal((await life.acknowledgeOperationWatermark({
    deviceId: OLD, name: 'Returning', appliedOp: card.appliedOp,
  })).appliedOp, 2);
  assert.equal((await life.createSnapshot({ deviceId: PHONE })).snapshot.throughSeq, 2);
});

test('returning stale device cannot silently resurrect a cleaned-up deleted page', async () => {
  const store = createMemoryStore();
  const life = lifecycle(store);
  const phone = createSyncEngine({ store, deviceId: PHONE });
  const returning = createSyncEngine({ store, deviceId: OLD });
  const base = createPage({ id: 'proof-page', lines: ['one'] });
  await phone.push(base);
  await returning.pull();

  // Returning device edits offline. Meanwhile the page is deleted,
  // every active device applies it, a snapshot is taken, and both
  // the log entry and deleted page marker are cleaned up.
  returning.setLocal({ ...base, lines: ['offline edit'] });
  const deleted = { ...base, deleted: true };
  await phone.push(deleted);
  const op = await life.appendOperation({ type: 'delete', pageId: base.id, deviceId: PHONE });
  await life.upsertPresence({ deviceId: PHONE, name: 'Phone', appliedOp: op.seq });
  await life.upsertPresence({ deviceId: OLD, name: 'Old test device', appliedOp: 0 });
  await life.setDeviceActive(OLD, false);
  await life.createSnapshot({ deviceId: PHONE, page: deleted });
  assert.equal((await life.cleanup()).status, 'cleaned');
  assert.equal(await store.read(pagePath(base.id)), null);

  const held = await returning.pull();
  assert.deepEqual(held.held, ['proof-page']);
  assert.deepEqual(held.absent, ['proof-page']);
  assert.equal(returning.getLocal('proof-page').lines[0], 'offline edit');

  const result = await returning.push(returning.getLocal('proof-page'));
  assert.equal(result.status, 'conflict');
  assert.equal(result.reason, 'remote-deleted');
  assert.equal(result.remote, null);
  assert.equal(await store.read(pagePath(base.id)), null);

  // Only an explicit final choice may restore it.
  const restored = await returning.resolveWith(returning.getLocal('proof-page'), null);
  assert.equal(restored.status, 'synced');
  assert.equal((await store.read(pagePath(base.id))).text.includes('offline edit'), true);
});

test('cold snapshot indexes filenames/revisions without reading operation or prior snapshot bodies', async () => {
  const base = createMemoryStore();
  // Live v0.6.13 shape: ops #3..#10, five prior snapshots, two cards.
  for (let seq = 3; seq <= 10; seq += 1) {
    await base.write(`trash/op-${String(seq).padStart(6, '0')}.json`, JSON.stringify({
      schema: 1, seq, type: seq % 2 ? 'delete' : 'restore',
      pageId: 'proof-page', deviceId: PHONE, createdAt: '2026-12-26T00:00:00.000Z',
    }) + '\n', null);
  }
  await base.write('trash/sequence.json', JSON.stringify({ schema: 1, nextSeq: 11 }) + '\n', null);
  for (const through of [2, 4, 6, 8, 10]) {
    await base.write(
      `backups/proof-snapshot-through-${through}-20261226120000-device01.json`,
      JSON.stringify({ schema: 1, kind: 'proof-snapshot', throughSeq: through }) + '\n', null,
    );
  }
  const seedLife = lifecycle(base);
  await seedLife.upsertPresence({ deviceId: PHONE, name: 'Phone', appliedOp: 10 });
  await seedLife.upsertPresence({ deviceId: LAPTOP, name: 'Laptop', appliedOp: 10 });

  const reads = [];
  const lists = [];
  const store = {
    ...base,
    read: async (path, options) => { reads.push(path); return base.read(path, options); },
    readContent: async (path, options) => { reads.push(path); return base.readContent(path, options); },
    listEntries: async (prefix) => { lists.push(prefix); return base.listEntries(prefix); },
  };
  const cold = lifecycle(store);
  const snapshot = await cold.createSnapshot({ deviceId: PHONE });
  assert.equal(snapshot.snapshot.throughSeq, 10);
  assert.equal(snapshot.verified, true);
  assert.equal(snapshot.snapshot.operationIndex, true);
  assert.deepEqual(snapshot.snapshot.operations.map((op) => op.seq),
    [3, 4, 5, 6, 7, 8, 9, 10]);
  assert.ok(snapshot.snapshot.operations.every((op) => op.path && op.rev));
  assert.deepEqual(lists.sort(), ['backups/', 'devices/', 'trash/']);
  // Only sequence (revision changed vs empty cache), both cards,
  // and the new snapshot readback are read. Zero operation bodies,
  // zero prior snapshot bodies.
  assert.deepEqual(reads.filter((path) => path.startsWith('trash/op-')), []);
  assert.deepEqual(
    reads.filter((path) => path.startsWith('backups/') && path !== snapshot.path), [],
  );
  assert.deepEqual(reads.sort(), [
    snapshot.path, `devices/${LAPTOP}.json`, `devices/${PHONE}.json`,
    'trash/sequence.json',
  ].sort());

  // Cleanup revalidates known coverage with exactly one scoped
  // backups index (overlapped with the other indexes) and no
  // snapshot content read while the exact verified revision is
  // still listed; fresh cards/operations still guard it.
  lists.length = 0;
  reads.length = 0;
  const cleaned = await cold.cleanup({ knownSnapshotSeq: snapshot.snapshot.throughSeq });
  assert.equal(cleaned.status, 'cleaned');
  assert.deepEqual(cleaned.cleanedSeqs, [3, 4, 5, 6, 7, 8, 9, 10]);
  assert.deepEqual(lists.filter((prefix) => prefix === 'backups/'), ['backups/'],
    'known coverage is revalidated with one backups index before removal');
  assert.deepEqual(reads.filter((path) => path.startsWith('backups/')), [],
    'exact listed revision reuses verified coverage without a content read');
});

test('snapshot filename claim never inflates verified coverage', async () => {
  const base = createMemoryStore();
  await base.write('backups/proof-snapshot-through-99-20261226120000-device01.json',
    JSON.stringify({ schema: 1, kind: 'proof-snapshot', throughSeq: 2 }) + '\n', null);
  await base.write('backups/proof-snapshot-through-5-20261226110000-device01.json',
    JSON.stringify({ schema: 1, kind: 'proof-snapshot', throughSeq: 5 }) + '\n', null);
  await base.write('backups/proof-snapshot-through-7-20261226100000-device01.json',
    'not json\n', null);
  const reads = [];
  const store = {
    ...base,
    readContent: async (path, options) => { reads.push(path); return base.readContent(path, options); },
  };
  const snapshots = await lifecycle(store).readSnapshots();
  // Highest claim verified first (content says 2), malformed 7
  // skipped, then 5 verifies and stops: three reads, coverage 5.
  assert.equal(snapshots.at(-1).snapshot.throughSeq, 5);
  assert.equal(snapshots.at(-1).verified, true);
  assert.equal(reads.length, 3);
});

test('cleanup marker proof reuses exact known base revisions without page contents', async () => {
  const base = createMemoryStore();
  const seed = lifecycle(base);
  const live = createPage({ id: 'live-page', lines: ['live'] });
  const other = createPage({ id: 'other-page', lines: ['other'] });
  const liveWrite = await base.write(pagePath(live.id), serializePage(live), null);
  const otherWrite = await base.write(pagePath(other.id), serializePage(other), null);
  await seed.appendOperation({ type: 'delete', pageId: live.id, deviceId: PHONE });
  await seed.appendOperation({ type: 'restore', pageId: live.id, deviceId: LAPTOP });
  await seed.upsertPresence({ deviceId: PHONE, name: 'Phone', appliedOp: 2 });
  await seed.upsertPresence({ deviceId: LAPTOP, name: 'Laptop', appliedOp: 2 });
  const snapshot = await seed.createSnapshot({ deviceId: PHONE });

  const reads = [];
  const lists = [];
  const store = {
    ...base,
    read: async (path, options) => { reads.push(path); return base.read(path, options); },
    readContent: async (path, options) => { reads.push(path); return base.readContent(path, options); },
    listEntries: async (prefix) => { lists.push(prefix); return base.listEntries(prefix); },
  };
  const cold = lifecycle(store);
  cold.seedPresenceCards(seed.exportPresenceCards());
  const cleaned = await cold.cleanup({
    knownSnapshotSeq: snapshot.snapshot.throughSeq,
    knownPages: [
      { id: live.id, rev: liveWrite.rev, deleted: false },
      { id: other.id, rev: otherWrite.rev, deleted: false },
    ],
  });
  assert.equal(cleaned.status, 'cleaned');
  assert.deepEqual(cleaned.cleanedSeqs, [1, 2]);
  assert.deepEqual(cleaned.removedPageIds, []);
  assert.deepEqual(reads.filter((path) => path.startsWith('pages/')), [],
    'exact known base revisions prove no deleted marker; no page contents');
  assert.deepEqual(reads.filter((path) => path.startsWith('devices/')), [],
    'persisted presence cards at listed revisions are not re-read');
  assert.ok(lists.includes('pages/'), 'fresh pages index still proves revisions/absences');
});

test('persisted presence cards seed a cold snapshot without card contents', async () => {
  const base = createMemoryStore();
  const seed = lifecycle(base);
  await seed.upsertPresence({ deviceId: PHONE, name: 'Phone', appliedOp: 0 });
  await seed.upsertPresence({ deviceId: LAPTOP, name: 'Laptop', appliedOp: 0 });
  const reads = [];
  const store = {
    ...base,
    readContent: async (path, options) => { reads.push(path); return base.readContent(path, options); },
  };
  const cold = lifecycle(store);
  cold.seedPresenceCards(seed.exportPresenceCards());
  const snapshot = await cold.createSnapshot({ deviceId: PHONE });
  assert.equal(snapshot.verified, true);
  assert.deepEqual(reads.filter((path) => path.startsWith('devices/')), []);
  assert.deepEqual(reads, [snapshot.path], 'only snapshot readback content');
});

test('persisted snapshot coverage skips backups index on snapshot and content on cleanup', async () => {
  const base = createMemoryStore();
  const seed = lifecycle(base);
  const { op } = await seedDeletedPage(base, seed);
  await seed.upsertPresence({ deviceId: PHONE, name: 'Phone', appliedOp: op.seq });
  await seed.upsertPresence({ deviceId: LAPTOP, name: 'Laptop', appliedOp: op.seq });
  await seed.createSnapshot({ deviceId: PHONE });

  const reads = [];
  const lists = [];
  const store = {
    ...base,
    read: async (path, options) => { reads.push(path); return base.read(path, options); },
    readContent: async (path, options) => { reads.push(path); return base.readContent(path, options); },
    listEntries: async (prefix) => { lists.push(prefix); return base.listEntries(prefix); },
  };
  const cold = lifecycle(store);
  cold.seedPresenceCards(seed.exportPresenceCards());
  cold.seedSnapshotState(seed.exportSnapshotState());
  cold.seedSequence(seed.exportSequence());
  const snapshot = await cold.createSnapshot({ deviceId: PHONE });
  assert.equal(snapshot.verified, true);
  assert.ok(!lists.includes('backups/'),
    'persisted snapshot index skips the backups listing on snapshot create');
  assert.deepEqual(reads, [snapshot.path],
    'unchanged presence cards and prior snapshot are not re-read');

  reads.length = 0;
  lists.length = 0;
  const reloaded = lifecycle(store);
  reloaded.seedPresenceCards(cold.exportPresenceCards());
  reloaded.seedSnapshotState(cold.exportSnapshotState());
  const cleaned = await reloaded.cleanup();
  assert.equal(cleaned.status, 'cleaned');
  assert.ok(lists.includes('backups/'),
    'cleanup still lists backups fresh to prove coverage exists');
  assert.deepEqual(reads.filter((path) => path.startsWith('backups/')), [],
    'exact revision match reuses verified snapshot coverage');
  assert.deepEqual(reads.filter((path) => path.startsWith('devices/')), [],
    'unchanged presence cards are not re-read');
});

test('pull signals likely restore from the index before fetching page content', async () => {
  const base = createMemoryStore();
  const deleted = { ...createPage({ id: 'restore-page', lines: ['one'] }), deleted: true };
  await base.write(pagePath(deleted.id), serializePage(deleted), null);
  const events = [];
  const store = {
    ...base,
    read: async (path, options) => { events.push(`read:${path}`); return base.read(path, options); },
  };
  const engine = createSyncEngine({ store, deviceId: PHONE });
  await engine.pull();
  const restored = { ...deleted, deleted: false, lines: ['restored'] };
  const current = await base.read(pagePath(deleted.id));
  await base.write(pagePath(deleted.id), serializePage(restored), current.rev);
  events.length = 0;
  const result = await engine.pull({
    onOperationSignal: () => events.push('signal'),
  });
  assert.deepEqual(result.operationReview.signals, [{ type: 'restore', pageId: deleted.id }]);
  assert.ok(events.indexOf('signal') < events.indexOf(`read:${pagePath(deleted.id)}`),
    'watermark check can overlap the restore page fetch');
});

test('cleanup never sweeps a deleted marker without its eligible delete op', async () => {
  const store = createMemoryStore();
  const life = lifecycle(store);
  const { page, op } = await seedDeletedPage(store, life);
  // Second marker whose delete operation append is still pending
  // on another device: no numbered op exists for it yet.
  const pending = { ...createPage({ id: 'pending-page', lines: ['x'] }), deleted: true };
  await store.write(pagePath(pending.id), serializePage(pending), null);
  await life.upsertPresence({ deviceId: PHONE, name: 'Phone', appliedOp: op.seq });
  await life.upsertPresence({ deviceId: LAPTOP, name: 'Laptop', appliedOp: op.seq });
  await life.createSnapshot({ deviceId: PHONE, page });
  const result = await life.cleanup();
  assert.deepEqual(result.removedPageIds, ['proof-page']);
  assert.notEqual(await store.read(pagePath('pending-page')), null);
});

// One deleted page, both devices applied, snapshot covering the
// delete op: a cleanup that would fully clean, with remove()
// overridden to inject a single failure at a chosen path.
async function cleanupFailureScenario(inject) {
  const base = createMemoryStore();
  const store = {
    ...base,
    remove: async (path, rev, options) => inject(base, path, rev, options),
  };
  const life = lifecycle(store);
  const { page, op } = await seedDeletedPage(store, life);
  await life.upsertPresence({ deviceId: PHONE, name: 'Phone', appliedOp: op.seq });
  await life.upsertPresence({ deviceId: LAPTOP, name: 'Laptop', appliedOp: op.seq });
  const snapshot = await life.createSnapshot({ deviceId: PHONE, page });
  return { base, life, page, op, snapshot };
}

for (const scenario of [
  {
    name: 'marker delete rejected', target: 'pages/proof-page.json', mode: 'reject',
    markerGone: false, opGone: false,
  },
  {
    name: 'marker delete unverified', target: 'pages/proof-page.json', mode: 'noop',
    markerGone: false, opGone: false,
  },
  {
    name: 'operation delete rejected', target: 'trash/op-000001.json', mode: 'reject',
    markerGone: true, opGone: false,
  },
  {
    name: 'operation delete unverified', target: 'trash/op-000001.json', mode: 'noop',
    markerGone: true, opGone: false,
  },
]) {
  test(`cleanup partial failure converges on retry: ${scenario.name}`, async () => {
    let injected = false;
    const { base, life, op } = await cleanupFailureScenario(
      async (store, path, rev, options) => {
        if (!injected && path === scenario.target) {
          injected = true;
          if (scenario.mode === 'reject') throw new Error('synthetic remove failure');
          return { removed: true, verified: false }; // claims success, file stays
        }
        return store.remove(path, rev, options);
      },
    );

    const first = await life.cleanup();
    assert.equal(first.status, 'partial', 'partial progress is explicit, not thrown');
    assert.equal(first.failures.length, 1);
    assert.equal(first.failures[0].path, scenario.target);
    assert.match(first.failures[0].reason, /synthetic remove failure|delete-unverified/);
    assert.deepEqual(first.cleanedSeqs, [], 'nothing unverified is claimed cleaned');
    assert.deepEqual(first.remainingSeqs, [op.seq]);
    assert.deepEqual(first.remainingPageIds,
      scenario.markerGone ? [] : ['proof-page']);
    assert.deepEqual(first.removedPageIds,
      scenario.markerGone ? ['proof-page'] : []);
    // The stranded-marker shape never occurs: while the marker
    // remains, its delete operation proof remains with it.
    assert.equal(await base.read(pagePath('proof-page')) === null, scenario.markerGone);
    assert.equal((await life.readOperations()).length, scenario.opGone ? 0 : 1);
    if (!scenario.markerGone) {
      assert.equal((await life.readOperations()).length, 1,
        'operation proof retained while its marker remains');
    }

    const second = await life.cleanup();
    assert.equal(second.status, 'cleaned', 'retry converges');
    assert.deepEqual(second.failures, []);
    assert.equal(await base.read(pagePath('proof-page')), null);
    assert.deepEqual(await life.readOperations(), []);
  });
}

test('cleanup revalidates known snapshot coverage after the snapshot is deleted', async () => {
  const store = createMemoryStore();
  const life = lifecycle(store);
  const { page, op } = await seedDeletedPage(store, life);
  await life.upsertPresence({ deviceId: PHONE, name: 'Phone', appliedOp: op.seq });
  await life.upsertPresence({ deviceId: LAPTOP, name: 'Laptop', appliedOp: op.seq });
  const snapshot = await life.createSnapshot({ deviceId: PHONE, page });

  // The covering snapshot disappears after its coverage was
  // proved (retention on another device, manual removal). The
  // remembered number alone must not authorize final deletion,
  // neither from the session that proved it nor a cold one.
  await store.remove(snapshot.path, snapshot.rev);
  for (const candidate of [life, lifecycle(store)]) {
    const blocked = await candidate.cleanup({ knownSnapshotSeq: op.seq });
    assert.equal(blocked.status, 'blocked');
    assert.equal(blocked.blockers.snapshotMissing, true);
    assert.equal(blocked.blockers.snapshotSeq, 0);
    assert.deepEqual(blocked.cleanedSeqs, []);
    assert.equal((await life.readOperations()).length, 1, 'operation retained');
    assert.notEqual(await store.read(pagePath(page.id)), null, 'marker retained');
  }

  // A fresh snapshot re-proves coverage; even a cold lifecycle
  // holding only the remembered number verifies its content
  // against the fresh index and then cleans.
  await life.createSnapshot({ deviceId: PHONE, page });
  const cleaned = await lifecycle(store).cleanup({ knownSnapshotSeq: op.seq });
  assert.equal(cleaned.status, 'cleaned');
  assert.deepEqual(cleaned.cleanedSeqs, [op.seq]);
  assert.deepEqual(cleaned.removedPageIds, [page.id]);
  assert.deepEqual(await life.readOperations(), []);
  assert.equal(await store.read(pagePath(page.id)), null);
});

test('weekly retention keeps one snapshot per week, not the four newest', async () => {
  const store = createMemoryStore();
  const life = lifecycle(store);
  const snap = async (name, createdAt) => {
    const path = `backups/proof-snapshot-through-0-`
      + `${createdAt.replace(/[^0-9]/g, '').slice(0, 14)}-${name}.json`;
    await store.write(path, JSON.stringify({
      schema: 1, kind: 'proof-snapshot', createdAt,
      createdBy: PHONE, throughSeq: 0, page: null, operations: [], presenceCards: [],
    }), null);
    return path;
  };
  // Four snapshots inside one week, plus one from the week before.
  const earlier = await snap('earlier', '2026-11-03T00:00:00.000Z');
  for (let i = 0; i < 4; i += 1) {
    await snap(`same${i}`, `2026-11-${String(10 + i).padStart(2, '0')}T00:00:00.000Z`);
  }
  const result = await life.pruneSnapshotRetention({ now: new Date('2026-11-14T00:00:00.000Z') });
  assert.ok(result.keep.some((entry) => entry.path === earlier && entry.reason === 'weekly'),
    'the earlier week keeps a snapshot even though four newer ones share a week');
  assert.equal(await store.read(earlier) !== null, true);
});

test('retention execution deletes old snapshots but never incomplete-deletion coverage', async () => {
  const store = createMemoryStore();
  const life = lifecycle(store);
  const { op } = await seedDeletedPage(store, life);
  await life.upsertPresence({ deviceId: PHONE, name: 'Phone', appliedOp: op.seq });
  await life.upsertPresence({ deviceId: LAPTOP, name: 'Laptop', appliedOp: 0 });
  const snap = async (name, throughSeq, createdAt) => {
    const path = `backups/proof-snapshot-through-${throughSeq}-`
      + `${createdAt.replace(/[^0-9]/g, '').slice(0, 14)}-${name}.json`;
    await store.write(path, JSON.stringify({
      schema: 1, kind: 'proof-snapshot', createdAt,
      createdBy: PHONE, throughSeq, page: null, operations: [], presenceCards: [],
    }), null);
    return path;
  };
  const old = await snap('old', 0, '2025-01-01T00:00:00.000Z');
  const covering = await snap('cover', op.seq, '2025-02-01T00:00:00.000Z');
  // One snapshot per week for five weeks: the weekly rule keeps the newest
  // snapshot of each of the last four weeks, so the oldest week goes.
  for (let i = 0; i < 5; i += 1) {
    await snap(`new${i}`, 0, `2026-11-${String(1 + i * 7).padStart(2, '0')}T00:00:00.000Z`);
  }
  const result = await life.pruneSnapshotRetention({
    now: new Date('2026-12-27T00:00:00.000Z'),
  });
  assert.equal(result.protectedThroughSeq, op.seq);
  assert.ok(result.removed.some((entry) => entry.path === old));
  assert.ok(result.keep.some((entry) => entry.path === covering
    && entry.reason === 'incomplete-deletion-coverage'));
  assert.equal(await store.read(old), null);
  assert.notEqual(await store.read(covering), null);
  assert.equal((await life.readOperations()).length, 1,
    'retention never completes the blocked deletion cleanup itself');
});

test('weekly automation snapshots once, cleans guarded, then retention runs', async () => {
  const store = createMemoryStore();
  const session = createSyncSession({
    store, deviceId: PHONE, deviceName: () => 'Phone',
  });
  // The window is [dueAt, dueAt + 7d) and a snapshot counts only when it falls
  // inside it and is not in the future, so the anchor has to be relative to the
  // run: a fixed date silently left the window behind once real time moved on.
  const dueAt = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  const first = await session.runAutomation({ dueAt });
  assert.equal(first.status, 'completed');
  assert.ok(first.snapshot?.path);
  assert.equal(first.cleanup.status, 'nothing');
  assert.equal(first.retention.status, 'pruned');
  const second = await session.runAutomation({ dueAt });
  assert.equal(second.snapshot, null);
  assert.ok(second.snapshotSkipped, 'same-week snapshot is not duplicated');
  const snapshots = await store.list('backups/');
  assert.equal(snapshots.length, 1);
});

test('future-dated snapshot does not suppress weekly automation snapshot', async () => {
  const store = createMemoryStore();
  await store.ensureLayout?.();
  await store.write(
    'backups/proof-snapshot-through-0-20270101090000-device01.json',
    JSON.stringify({
      schema: 1, kind: 'proof-snapshot', throughSeq: 0,
      createdAt: '2027-01-01T09:00:00.000Z', createdBy: 'device-future',
    }) + '\n',
    null,
  );
  const session = createSyncSession({
    store, deviceId: PHONE, deviceName: () => 'Phone',
  });
  const result = await session.runAutomation({ dueAt: '2026-12-25T06:00:00.000Z' });
  assert.equal(result.snapshotSkipped, null,
    'snapshot dated next week is not this week\'s snapshot');
  assert.ok(result.snapshot?.path, 'this week still creates its snapshot');
});

test('watermark does not regress to zero after empty-log cleanup', async () => {
  const store = createMemoryStore();
  const life = lifecycle(store);
  await life.upsertPresence({ deviceId: PHONE, name: 'Phone', appliedOp: 0 });
  const { op } = await seedDeletedPage(store, life);
  const snapshot = await life.createSnapshot({ deviceId: PHONE });
  assert.equal(snapshot.snapshot.throughSeq, op.seq);
  await life.acknowledgeOperationWatermark({ deviceId: PHONE, name: 'Phone' });
  const cleaned = await life.cleanup();
  assert.equal(cleaned.status, 'cleaned');
  assert.deepEqual(await store.list('trash/'), ['trash/sequence.json'],
    'cleanup emptied the operation log');
  assert.equal(await life.readOperationWatermark(), op.seq,
    'empty log still proves the watermark from snapshot coverage');
  // Retention prunes the snapshot too: presence appliedOp is the
  // surviving proof, and a fresh lifecycle must not read zero.
  for (const path of await store.list('backups/')) {
    const entry = await store.read(path);
    await store.remove(path, entry.rev);
  }
  const fresh = lifecycle(store);
  assert.equal(await fresh.readOperationWatermark(), op.seq,
    'watermark survives snapshot pruning via presence accounting');
  const empty = await fresh.createSnapshot({ deviceId: PHONE });
  assert.equal(empty.snapshot.throughSeq, op.seq,
    'a snapshot of an empty log never mints through-0');
});

test('weekly automation does not skip on a corrupt snapshot filename', async () => {
  const store = createMemoryStore();
  const dueAt = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  const stamp = new Date().toISOString().replace(/[^0-9]/g, '').slice(0, 14);
  await store.write(
    `backups/proof-snapshot-through-0-${stamp}-device01.json`,
    '{corrupt snapshot content', null);
  const session = createSyncSession({
    store, deviceId: PHONE, deviceName: () => 'Phone',
  });
  const result = await session.runAutomation({ dueAt });
  assert.equal(result.snapshotSkipped, null,
    'corrupt content in this week\'s filename does not skip the weekly snapshot');
  assert.ok(result.snapshot?.path, 'a fresh verified snapshot is created');
  assert.equal((await store.list('backups/')).length, 2);
});
