// PIXIE tests: the old-build write fence. Synthetic data only.
// A build older than the floor recorded in the cloud cannot upload;
// it keeps its unsynced edit and can still Pull. A newer build
// raises the floor, and the same device uploads its retained edit
// once it runs a build at or above the floor.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  FENCE_PATH, compareVersions, fenceDecision, parseFence, serializeFence,
} from '../core/version-fence.mjs';
import { createSyncSession } from '../app/registry.mjs';
import { createMemoryStore } from './memory-store.mjs';

test('version comparison orders three numeric parts and ignores unknown text', () => {
  assert.equal(compareVersions('0.6.57', '0.6.56'), 1);
  assert.equal(compareVersions('0.6.56', '0.6.57'), -1);
  assert.equal(compareVersions('0.6.57', '0.6.57'), 0);
  assert.equal(compareVersions('0.7.0', '0.6.99'), 1);
  assert.equal(compareVersions('1.0.0', '0.99.99'), 1);
  assert.equal(compareVersions('', '0.6.57'), 0, 'unknown build versions never lock a device out');
  assert.equal(compareVersions('0.6.57-dev', '0.6.57'), 0);
});

test('fence decisions cover raise, current, blocked and unknown', () => {
  assert.equal(fenceDecision({ fence: null, appVersion: '0.6.57' }), 'raise');
  assert.equal(fenceDecision({ fence: { minAppVersion: '0.6.56' }, appVersion: '0.6.57' }), 'raise');
  assert.equal(fenceDecision({ fence: { minAppVersion: '0.6.57' }, appVersion: '0.6.57' }), 'current');
  assert.equal(fenceDecision({ fence: { minAppVersion: '0.6.58' }, appVersion: '0.6.57' }), 'blocked');
  assert.equal(fenceDecision({ fence: { minAppVersion: '0.6.58' }, appVersion: 'nightly' }), 'unknown');
});

test('a damaged or future fence record is unreadable, never no record', () => {
  assert.equal(parseFence('{').unreadable, true);
  assert.equal(parseFence('{"schema":9,"minAppVersion":"0.6.57"}').reason, 'future-schema');
  assert.equal(parseFence('{"schema":1}').unreadable, true);
  assert.equal(fenceDecision({
    fence: parseFence('{"schema":9,"minAppVersion":"9.9.9"}'), appVersion: '0.6.57',
  }), 'unreadable', 'an unreadable fence is never raised over');
  const record = parseFence(serializeFence({ minAppVersion: '0.6.57', deviceId: 'device-a', at: '2026-12-27T20:00:00.000Z' }));
  assert.equal(record.minAppVersion, '0.6.57');
  assert.equal(record.updatedBy, 'device-a');
});

test('the first upload records the fence at this build version', async () => {
  const store = createMemoryStore();
  const session = createSyncSession({
    store, deviceId: 'device-phone', deviceName: () => 'Phone', appVersion: '0.6.57',
  });
  const page = session.createLocalPage({ id: 'page-fence-first', title: 'First', lines: ['one'] });
  assert.equal((await session.pushPage(page)).status, 'synced');
  const fence = parseFence((await store.read(FENCE_PATH)).text);
  assert.equal(fence.minAppVersion, '0.6.57');
  assert.equal(fence.updatedBy, 'device-phone');
});

test('a build older than the fence cannot upload, keeps its edit, and can still Pull', async () => {
  const store = createMemoryStore();
  const newer = createSyncSession({
    store, deviceId: 'device-laptop', deviceName: () => 'Laptop', appVersion: '0.6.58',
  });
  const shared = newer.createLocalPage({ id: 'page-fence-shared', title: 'Shared', lines: ['from laptop'] });
  assert.equal((await newer.pushPage(shared)).status, 'synced');

  const older = createSyncSession({
    store, deviceId: 'device-phone', deviceName: () => 'Phone', appVersion: '0.6.57',
  });
  const offline = older.createLocalPage({ id: 'page-fence-offline', title: 'Offline', lines: ['kept locally'] });
  await assert.rejects(
    () => older.pushPage(offline),
    /older than the version your cloud requires \(0\.6\.58\).*Update PIXIE/s,
    'an old build is blocked with an update instruction',
  );
  assert.equal(await store.read('pages/page-fence-offline.json'), null,
    'a blocked build uploads nothing');
  assert.deepEqual(older.getLocal('page-fence-offline').lines, ['kept locally'],
    'the blocked device keeps its unsynced edit');
  assert.equal(older.isDirty(older.getLocal('page-fence-offline')), true);
  assert.equal(parseFence((await store.read(FENCE_PATH)).text).minAppVersion, '0.6.58',
    'a blocked build never lowers or rewrites the floor');

  const pulled = await older.pull();
  assert.deepEqual(pulled.pulled, ['page-fence-shared'], 'reading is still allowed');
  assert.equal(older.getLocal('page-fence-shared').lines[0], 'from laptop');
});

test('the retained edit uploads once the device runs a build at the floor', async () => {
  const store = createMemoryStore();
  const newer = createSyncSession({
    store, deviceId: 'device-laptop', deviceName: () => 'Laptop', appVersion: '0.6.58',
  });
  await newer.pushPage(newer.createLocalPage({ id: 'page-fence-base', title: 'Base', lines: ['x'] }));

  const older = createSyncSession({
    store, deviceId: 'device-phone', deviceName: () => 'Phone', appVersion: '0.6.57',
  });
  const offline = older.createLocalPage({ id: 'page-fence-retained', title: 'Retained', lines: ['draft'] });
  await assert.rejects(() => older.pushPage(offline), /older than the version/);

  // The same device after updating: the app restores its persisted
  // local page into the new session, and the upload now lands.
  const updated = createSyncSession({
    store, deviceId: 'device-phone', deviceName: () => 'Phone', appVersion: '0.6.58',
  });
  updated.setLocal(offline);
  assert.equal((await updated.pushPage(offline)).status, 'synced');
  assert.equal(JSON.parse((await store.read('pages/page-fence-retained.json')).text).lines[0], 'draft');
  assert.equal(parseFence((await store.read(FENCE_PATH)).text).minAppVersion, '0.6.58');
});

test('a blocked build stays blocked on every later push in the same session', async () => {
  const store = createMemoryStore();
  const newer = createSyncSession({
    store, deviceId: 'device-laptop', deviceName: () => 'Laptop', appVersion: '0.6.58',
  });
  await newer.pushPage(newer.createLocalPage({ id: 'page-fence-floor', title: 'Floor', lines: ['x'] }));

  const older = createSyncSession({
    store, deviceId: 'device-phone', deviceName: () => 'Phone', appVersion: '0.6.57',
  });
  for (const id of ['page-fence-first', 'page-fence-second', 'page-fence-third']) {
    const page = older.createLocalPage({ id, title: id, lines: ['draft'] });
    await assert.rejects(() => older.pushPage(page), /older than the version/,
      `${id} is blocked, not only the first upload of the session`);
    assert.equal(await store.read(`pages/${id}.json`), null, `${id} never reaches the cloud`);
    assert.equal(older.isDirty(older.getLocal(id)), true, `${id} stays dirty on the device`);
  }
});

test('unknown build version is allowed consistently, never an undefined-floor block', async () => {
  const store = createMemoryStore();
  const session = createSyncSession({
    store, deviceId: 'device-unknown', deviceName: () => 'Unknown', appVersion: 'nightly',
  });
  for (const id of ['page-unknown-1', 'page-unknown-2']) {
    const page = session.createLocalPage({ id, title: id, lines: ['x'] });
    assert.equal((await session.pushPage(page)).status, 'synced', `${id} uploads`);
  }
});

test('a future fence record is never downgraded by an older build', async () => {
  const store = createMemoryStore();
  await store.write(FENCE_PATH, JSON.stringify({
    schema: 2, minAppVersion: '9.9.9', futureField: true,
  }) + '\n', null);
  const session = createSyncSession({
    store, deviceId: 'device-old', deviceName: () => 'Old', appVersion: '0.6.96',
  });
  const page = session.createLocalPage({ id: 'page-future-fence', title: 'x', lines: ['x'] });
  await assert.rejects(() => session.pushPage(page), /newer PIXIE.*paused/s);
  const fence = JSON.parse((await store.read(FENCE_PATH)).text);
  assert.equal(fence.schema, 2, 'future fence untouched');
  assert.equal(fence.minAppVersion, '9.9.9', 'floor never lowered');
  assert.equal(await store.read('pages/page-future-fence.json'), null, 'nothing uploaded');
});

test('an old tab re-reads the fence after the recheck window', async () => {
  const store = createMemoryStore();
  const session = createSyncSession({
    store, deviceId: 'device-tab', deviceName: () => 'Tab', appVersion: '0.6.96',
  });
  const first = session.createLocalPage({ id: 'page-tab-1', title: '1', lines: ['x'] });
  assert.equal((await session.pushPage(first)).status, 'synced');
  // Another device raises the floor while this tab stays open.
  const fence = await store.read(FENCE_PATH);
  await store.write(FENCE_PATH, serializeFence({
    minAppVersion: '0.6.97', deviceId: 'device-newer', at: new Date().toISOString(),
  }), fence.rev);
  const realNow = Date.now;
  Date.now = () => realNow() + 61_000;
  try {
    const second = session.createLocalPage({ id: 'page-tab-2', title: '2', lines: ['x'] });
    await assert.rejects(() => session.pushPage(second),
      /older than the version your cloud requires \(0\.6\.97\)/,
      'the long-lived tab is blocked once the verdict expires');
    assert.equal(await store.read('pages/page-tab-2.json'), null);
  } finally { Date.now = realNow; }
});
