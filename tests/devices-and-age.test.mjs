// PIXIE tests: a disconnected device can be deleted, and the self-sync
// interval he sets decides when the app syncs on its own.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shouldSyncOnAge } from '../features/pages/sync-status.mjs';

const base = { autoSync: true, value: 30, unit: 'minutes', lastSyncAt: 0, now: 31 * 60_000, signedIn: true, online: true };

test('the self-sync interval fires only when the last sync is older', () => {
  assert.equal(shouldSyncOnAge(base), true);
  assert.equal(shouldSyncOnAge({ ...base, now: 29 * 60_000 }), false);
  assert.equal(shouldSyncOnAge({ ...base, unit: 'seconds', value: 30, now: 29_000 }), false);
  assert.equal(shouldSyncOnAge({ ...base, unit: 'seconds', value: 30, now: 31_000 }), true);
  assert.equal(shouldSyncOnAge({ ...base, value: 0 }), false, '0 is off');
  assert.equal(shouldSyncOnAge({ ...base, autoSync: false }), false);
  assert.equal(shouldSyncOnAge({ ...base, signedIn: false }), false);
  assert.equal(shouldSyncOnAge({ ...base, online: false }), false);
  assert.equal(shouldSyncOnAge({ ...base, syncing: true }), false);
  assert.equal(shouldSyncOnAge({ ...base, quarantineResolving: true }), false);
  assert.equal(shouldSyncOnAge({ ...base, lastSyncAt: null }), false, 'never synced is not overdue');
});

test('a disconnected device is deleted, an active one is refused', async () => {
  const { installWatermark } = await import('../core/lifecycle/watermark.mjs');
  const removed = [];
  const cards = {
    'device-old': {
      deviceId: 'device-old', name: 'Old phone', path: 'devices/device-old.json',
      rev: 'rev-1', id: 'item-1', active: false,
    },
    'device-live': {
      deviceId: 'device-live', name: 'Work laptop', path: 'devices/device-live.json',
      rev: 'rev-2', id: 'item-2', active: true,
    },
  };
  const ctx = {
    state: { presenceCache: new Map(Object.entries(cards)) },
    readPresence: async (deviceId) => cards[deviceId] ?? null,
    store: { remove: async (path, rev, options) => { removed.push({ path, rev, options }); } },
  };
  installWatermark(ctx);
  assert.deepEqual(await ctx.deleteDevice('device-old'), { deviceId: 'device-old', name: 'Old phone' });
  assert.equal(removed.length, 1);
  assert.equal(removed[0].path, 'devices/device-old.json');
  assert.equal(removed[0].rev, 'rev-1');
  assert.equal(removed[0].options.reason, 'presence-delete');
  assert.equal(ctx.state.presenceCache.has('device-old'), false, 'the deleted card leaves the cache');
  await assert.rejects(() => ctx.deleteDevice('device-live'), /disconnect the device before deleting it/);
  await assert.rejects(() => ctx.deleteDevice('device-none'), /unknown device/);
  assert.equal(removed.length, 1, 'nothing else was removed');
});
