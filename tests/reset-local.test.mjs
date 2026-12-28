// PIXIE tests/reset-local: the reset deletes this device's PIXIE data and
// nothing else. The origin is shared with other apps, so every rule is scoped
// by prefix or by the worker's own scope, and each is proven here with fakes.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clearPixieLocalData, isResetRequest, ownsCache, ownsKey, ownsScope,
} from '../app/reset-local.mjs';

function storageApi(entries) {
  const store = { ...entries };
  store.removeItem = (key) => { delete store[key]; };
  store.left = () => Object.keys(store).filter((key) => key !== 'removeItem' && key !== 'left').sort();
  return store;
}

test('only ?reset=pixie is a reset visit', () => {
  assert.equal(isResetRequest('?reset=pixie'), true);
  assert.equal(isResetRequest('?reset=other'), false);
  assert.equal(isResetRequest(''), false);
  assert.equal(isResetRequest(undefined), false);
});

test('a key or cache belongs to PIXIE only by its own prefix', () => {
  assert.equal(ownsKey('pixie.app.v1'), true);
  assert.equal(ownsKey('ultima.notes.v1'), false);
  assert.equal(ownsKey('otherapp.app.v1'), false);
  assert.equal(ownsCache('pixie-shell-v0.6.57'), true);
  assert.equal(ownsCache('ultima-shell-v1'), false);
  assert.equal(ownsCache('otherapp-shell-v1'), false);
});

test('a worker belongs to PIXIE only when its scope holds the page', () => {
  assert.equal(ownsScope('/PIXIE/', '/PIXIE/'), true);
  assert.equal(ownsScope('/PIXIE/', '/Ultima/'), false);
  assert.equal(ownsScope('/', '/'), true);
  assert.equal(ownsScope('', '/PIXIE/'), false);
});

test('clearing leaves every other app on the origin intact', async () => {
  const local = storageApi({
    'pixie.app.v1': 'library', 'pixie.device.v1': 'device', 'ultima.notes.v1': 'notes',
  });
  const session = storageApi({ 'pixie.update-reload.v1': '1', 'otherapp.session': 'j' });
  const caches = {
    store: ['pixie-shell-v0.6.57', 'ultima-shell-v1', 'otherapp-shell-v1'],
    keys() { return Promise.resolve([...this.store]); },
    delete(name) { this.store = this.store.filter((entry) => entry !== name); return Promise.resolve(true); },
  };
  const unregistered = [];
  const serviceWorker = {
    getRegistrations: () => Promise.resolve([
      { scope: 'http://127.0.0.1/PIXIE/', unregister: () => { unregistered.push('/PIXIE/'); return Promise.resolve(true); } },
      { scope: 'http://127.0.0.1/Ultima/', unregister: () => { unregistered.push('/Ultima/'); return Promise.resolve(true); } },
    ]),
  };
  const done = await clearPixieLocalData({
    localStorage: local, sessionStorage: session, caches, serviceWorker, pagePath: '/PIXIE/',
  });
  assert.deepEqual(done.keys.sort(), ['pixie.app.v1', 'pixie.device.v1']);
  assert.deepEqual(done.session, ['pixie.update-reload.v1']);
  assert.deepEqual(done.cachesGone, ['pixie-shell-v0.6.57']);
  assert.deepEqual(done.swGone, ['/PIXIE/']);
  assert.deepEqual(local.left(), ['ultima.notes.v1']);
  assert.deepEqual(session.left(), ['otherapp.session']);
  assert.deepEqual(caches.store.sort(), ['otherapp-shell-v1', 'ultima-shell-v1']);
  assert.deepEqual(unregistered, ['/PIXIE/']);
});

test('the fake storage behaves like the real one', () => {
  const storage = storageApi({ 'pixie.app.v1': 'x' });
  assert.deepEqual(Object.keys(storage).filter((key) => key.startsWith('pixie.')), ['pixie.app.v1']);
});
