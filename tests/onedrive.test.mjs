// PIXIE tests: OneDrive adapter, synthetic data only.
// The fake below encodes documented Microsoft behaviour, including
// extra granted scopes, 409/412 conflicts, Retry-After, and Graph
// error bodies with request ids, so green here means the code
// honours the provider contract, not its own assumptions.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createGraphClient, GraphError } from '../data/graph-client.mjs';
import { createOneDriveStore, ONEDRIVE_FOLDERS, quickXorHash } from '../data/onedrive-store.mjs';
import { createSyncSession } from '../app/registry.mjs';
import { createLifecycle } from '../core/lifecycle.mjs';
import { createGraphSimulator } from './simulator/graph-simulator.mjs';

import { connectedStore, jsonResponse, memoryStorage } from './helpers.mjs';

// Shared documented-behaviour Graph simulator (also used by browser E2E).
const fakeGraph = createGraphSimulator;


test('layout creates organized folders by parent id, once', async () => {
  const fake = fakeGraph();
  const store = connectedStore(fake);
  await store.ensureLayout();
  await store.ensureLayout();
  const names = [...fake.items.values()].filter((i) => i.parent === fake.root.id).map((i) => i.name).sort();
  assert.deepEqual(names, [...ONEDRIVE_FOLDERS].sort());
});

test('write is create-only, conditional, and read back', async () => {
  const fake = fakeGraph();
  const store = connectedStore(fake);
  await store.ensureLayout();
  const first = await store.write('pages/a.json', '{"v":1}\n', null);
  assert.deepEqual(await store.read('pages/a.json'), { text: '{"v":1}\n', rev: first.rev, id: first.id });
  await assert.rejects(store.write('pages/a.json', '{"v":2}\n', null),
    (error) => error.code === 'rev-mismatch');
  await assert.rejects(store.write('pages/a.json', '{"v":2}\n', 'stale-etag'),
    (error) => error.code === 'rev-mismatch');
  const second = await store.write('pages/a.json', '{"v":2}\n', first.rev);
  assert.notEqual(second.rev, first.rev);
  assert.deepEqual(await store.list('pages/'), ['pages/a.json']);
  await assert.rejects(store.write('outside/a.json', 'x\n', null),
    /outside organized PIXIE folders/);
  await assert.rejects(store.list('outside/'), /outside organized PIXIE folders/);
  const uploadCalls = fake.calls.filter((c) => c.url.includes('upload.sharepoint.com'));
  assert.equal(uploadCalls.length, 0, 'small create and edit both avoid upload sessions');
  const putCalls = fake.calls.filter((c) => c.method === 'PUT' && c.url.includes('/content'));
  assert.equal(putCalls.length, 3, 'create PUT, rejected duplicate create PUT, conditional edit PUT');
  assert.ok(putCalls[2].headers['If-Match']);
  const putIndex = fake.calls.indexOf(putCalls[2]);
  assert.equal(
    fake.calls.slice(putIndex + 1).filter((c) => c.method === 'GET' && c.url.endsWith('/content')).length,
    0, 'PUT response QuickXorHash verifies the write; no read-back request');
  assert.ok(uploadCalls.every((c) => !('Authorization' in c.headers)));
});

test('graph errors surface code, message, and request id', async () => {
  const graph = createGraphClient({
    auth: { getAccessToken: async () => 't' },
    fetchFn: async () => jsonResponse(403, {
      error: { code: 'accessDenied', message: 'Access denied.', innerError: { 'request-id': 'req-9' } },
    }),
  });
  await assert.rejects(graph.request('/me/drive/special/approot'), (error) => {
    assert.ok(error instanceof GraphError);
    assert.match(error.describe(), /accessDenied/);
    assert.match(error.describe(), /Access denied/);
    assert.match(error.describe(), /req-9/);
    return true;
  });
});

test('401 forces one refresh and 429 honours Retry-After', async () => {
  const sleeps = [];
  let calls = 0;
  let forced = 0;
  const graph = createGraphClient({
    auth: {
      getAccessToken: async (force) => { if (force) forced += 1; return 't'; },
    },
    sleep: async (ms) => sleeps.push(ms),
    fetchFn: async () => {
      calls += 1;
      if (calls === 1) return jsonResponse(401, { error: { code: 'InvalidAuthenticationToken', message: 'expired' } });
      if (calls === 2) return jsonResponse(429, { error: { code: 'activityLimitReached', message: 'slow down' } }, { 'retry-after': '2' });
      return jsonResponse(200, { id: 'approot-id' });
    },
  });
  assert.deepEqual(await graph.request('/me/drive/special/approot'), { id: 'approot-id' });
  assert.equal(forced, 1);
  assert.deepEqual(sleeps, [2000]);
});


test('graph forced refresh cannot join a stale ordinary acquisition', async () => {
  const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
  let ordinaryCalls = 0;
  let forcedCalls = 0;
  let releaseOrdinary;
  const ordinaryGate = new Promise((resolve) => { releaseOrdinary = resolve; });
  let releaseFirstFetch;
  const firstFetchGate = new Promise((resolve) => { releaseFirstFetch = resolve; });
  const graph = createGraphClient({
    sleep: async () => {},
    auth: {
      getAccessToken: async (force, stale) => {
        if (force) {
          forcedCalls += 1;
          assert.equal(stale, 't1');
          return 't2';
        }
        ordinaryCalls += 1;
        if (ordinaryCalls === 2) {
          await ordinaryGate;
          return 't1'; // this ordinary acquisition resolves to the rejected token
        }
        return ordinaryCalls === 1 ? 't1' : 't2'; // later reads see the renewed token
      },
    },
    fetchFn: async (url, options) => {
      const token = options.headers.Authorization.replace('Bearer ', '');
      if (token === 't2') return jsonResponse(200, { id: 'ok' });
      if (!releaseFirstFetch.done) {
        releaseFirstFetch.done = true;
        await firstFetchGate;
      }
      return jsonResponse(401, { error: { code: 'InvalidAuthenticationToken', message: 'expired' } });
    },
  });
  const first = graph.request('/me/drive/special/approot', { reason: 'pages-index' });
  await tick(); // first request is in its fetch with t1
  const second = graph.request('/me/drive/special/approot', { reason: 'pages-index' });
  await tick(); // second request's ordinary acquisition is in flight
  releaseFirstFetch(); // first request now 401s and needs a forced refresh
  await tick();
  await tick();
  assert.equal(forcedCalls, 0, 'forced refresh chains behind the ordinary flight, never joins it');
  releaseOrdinary();
  assert.deepEqual(await first, { id: 'ok' }, 'retry uses the forced token, not stale t1 again');
  assert.deepEqual(await second, { id: 'ok' });
  assert.ok(forcedCalls >= 1);
});

test('clearing the layout cache drops resumable upload sessions', async () => {
  const fake = fakeGraph();
  let failSecondChunk = true;
  const fetchFn = async (url, options = {}) => {
    const range = options.headers?.['Content-Range'] ?? '';
    if (String(url).includes('upload.sharepoint.com') && range.startsWith('bytes 3276800-')
      && failSecondChunk) {
      throw new TypeError('Failed to fetch');
    }
    return fake.fetchFn(url, options);
  };
  const graph = createGraphClient({
    auth: { getAccessToken: async () => 'test-token' }, fetchFn, sleep: async () => {},
  });
  const store = createOneDriveStore({
    graph, fetchFn, sleep: async () => {}, storage: memoryStorage(),
  });
  await store.ensureLayout();
  const text = 'a'.repeat(4 * 1024 * 1024 + 10);
  await assert.rejects(store.write('media/large.txt', text, null),
    (error) => error.code === 'upload-network');
  store.clearCachedLayout();
  failSecondChunk = false;
  const saved = await store.write('media/large.txt', text, null);
  assert.ok(saved.rev);
  assert.equal(fake.readPath('media/large.txt'), text);
  assert.equal(fake.calls.filter((call) => call.url.includes('createUploadSession')).length, 2,
    'a cleared cache allocates a fresh upload session instead of resuming the old one');
});

test('remove is conditional and verified absent afterwards', async () => {
  const fake = fakeGraph();
  const store = connectedStore(fake);
  await store.ensureLayout();
  const written = await store.write('trash/op-000001.json', '{"seq":1}\n', null);
  await assert.rejects(store.remove('trash/op-000001.json', 'stale-etag'),
    (error) => error.code === 'rev-mismatch');
  assert.notEqual(await store.read('trash/op-000001.json'), null);
  assert.deepEqual(await store.remove('trash/op-000001.json', written.rev), { removed: true, verified: true });
  assert.equal(await store.read('trash/op-000001.json'), null);
});


test('known layout is cached across loads and normal index stays scoped', async () => {
  const fake = fakeGraph();
  const storage = memoryStorage();
  const first = connectedStore(fake, storage);
  await first.ensureLayout();
  const afterLayout = fake.calls.length;
  await first.ensureLayout();
  assert.equal(fake.calls.length, afterLayout, 'same-session layout check must make no Graph requests');

  const reloaded = connectedStore(fake, storage);
  await reloaded.ensureLayout();
  assert.equal(fake.calls.length, afterLayout, 'persisted folder IDs must skip layout rediscovery');

  await reloaded.listEntries('pages/');
  const indexCalls = fake.calls.slice(afterLayout);
  assert.equal(indexCalls.length, 1);
  assert.match(indexCalls[0].url, /\/items\/approot-id\/delta\?/,
    'pages index is the scoped app-folder delta feed, never a drive search');
  assert.doesNotMatch(indexCalls[0].url, /search/);
  await reloaded.listEntries('pages/');
  const warmCalls = fake.calls.slice(afterLayout + 1);
  assert.equal(warmCalls.length, 1, 'warm index is one delta-token request');
  assert.match(warmCalls[0].url, /delta\?token=/);
});


test('quickXorHash matches the documented 160-bit algorithm shape', () => {
  assert.equal(quickXorHash(new Uint8Array()), 'AAAAAAAAAAAAAAAAAAAAAAAAAAA=');
  assert.equal(quickXorHash(new TextEncoder().encode('hello')), 'aCgDG9jwBgAAAAAABQAAAAAAAAA=');
  assert.notEqual(
    quickXorHash(new TextEncoder().encode('hello')),
    quickXorHash(new TextEncoder().encode('hellp')),
  );
});

test('hash-absent PUT response pays exactly one named read-back', async () => {
  const fake = fakeGraph({ omitHashes: true });
  const store = connectedStore(fake);
  await store.ensureLayout();
  const first = await store.write('pages/a.json', '{"v":1}\n', null);
  await store.listEntries('pages/'); // Pull index caches the listing, as in syncAll
  const before = store.stats().graph.ledger.length;
  const second = await store.write('pages/a.json', '{"v":2}\n', first.rev);
  assert.equal(second.verification, 'read-back-hash-absent');
  assert.deepEqual(
    store.stats().graph.ledger.slice(before).map((entry) => entry.reason),
    ['page-write-put', 'page-write-readback-hash-absent'],
  );
});

test('live-shaped small edit after reload is exactly index + stat + PUT in the ledger', async () => {
  const fake = fakeGraph();
  const storage = memoryStorage();
  const firstStore = connectedStore(fake, storage);
  await firstStore.ensureLayout();
  const first = createSyncSession({
    store: firstStore, deviceId: 'device-laptop', deviceName: () => 'Home PC',
  });
  const page = first.createLocalPage({ id: 'page-ledger', title: 'PC Page', lines: ['one'] });
  await first.syncAll();
  const savedState = first.exportState();

  // Reload: new store/session, persisted layout IDs + session.
  const reloadedStore = connectedStore(fake, storage);
  const reloaded = createSyncSession({
    store: reloadedStore, deviceId: 'device-laptop', deviceName: () => 'Home PC',
  });
  reloaded.importState(savedState);
  const warm = await reloaded.syncAll();
  assert.deepEqual(warm.requests.ledger.map((entry) => entry.reason), ['pages-index'],
    'warm no-change stays one scoped index request');
  assert.ok(warm.timings.otherMs <= 2, 'no unexplained phase beyond rounding');

  reloaded.setLocal({ ...page, lines: ['two'] });
  const edited = await reloaded.syncAll();
  assert.equal(edited.pushed, 1);
  assert.ok(edited.requests.ledger.every((entry) => entry.status < 300));
  assert.equal(edited.requests.ledger.some((entry) => entry.reason === 'presence-refresh-content'), false);
  assert.deepEqual(
    edited.requests.ledger.map((entry) => entry.reason).sort(),
    ['device-active-stat', 'page-write-put', 'pages-index',
      'record-resolve-index', 'version-fence-read-content'],
  );
  assert.equal(edited.requests.ledger.at(-1).reason, 'page-write-put');
  assert.ok(edited.requests.ledger.every((entry) => entry.status >= 200 && entry.status < 300));
  assert.equal(typeof edited.timings.activeWaitMs, 'number');
  assert.equal(
    edited.timings.pullMs + edited.timings.activeWaitMs
      + edited.timings.pushMs + edited.timings.otherMs,
    edited.timings.totalMs,
  );
});


test('ordinary remote edit Pull is exactly pages-index + page content', async () => {
  const fake = fakeGraph();
  const storage = memoryStorage();
  const phoneStore = connectedStore(fake, storage);
  await phoneStore.ensureLayout();
  const phone = createSyncSession({ store: phoneStore, deviceId: 'device-phone', deviceName: () => 'Phone' });
  const laptop = createSyncSession({
    store: connectedStore(fake, storage), deviceId: 'device-laptop', deviceName: () => 'Home PC',
  });
  const page = phone.createLocalPage({ id: 'page-remote', title: 'PC Page', lines: ['one'] });
  await phone.syncAll();
  await laptop.syncAll();
  phone.setLocal({ ...page, lines: ['one', 'mobile'] });
  await phone.syncAll();

  const pulled = await laptop.syncAll();
  assert.equal(pulled.pull.metrics.fetched, 1);
  assert.equal(laptop.getLocal(page.id).lines.at(-1), 'mobile');
  assert.deepEqual(
    pulled.requests.ledger.map((entry) => entry.reason),
    ['pages-index', 'page-read-content'],
    'no metadata, watermark, trash, or presence work for an ordinary edit',
  );
  assert.equal(pulled.timings.otherMs <= 2, true);
});

test('remote delete and restore Pull pay only named lifecycle requests', async () => {
  const fake = fakeGraph();
  const storage = memoryStorage();
  const phoneStore = connectedStore(fake, storage);
  await phoneStore.ensureLayout();
  const phone = createSyncSession({ store: phoneStore, deviceId: 'device-phone', deviceName: () => 'Phone' });
  const laptop = createSyncSession({
    store: connectedStore(fake, storage), deviceId: 'device-laptop', deviceName: () => 'Home PC',
  });
  const page = phone.createLocalPage({ id: 'page-life', title: 'Life', lines: ['one'] });
  await phone.syncAll();
  await laptop.syncAll();

  phone.setLocal({ ...page, deleted: true });
  await phone.syncAll();
  const deleted = await laptop.pull();
  assert.deepEqual(deleted.operationReview.signals, [{ type: 'delete', pageId: page.id }]);
  assert.equal(deleted.appliedOp, 1);
  assert.deepEqual(
    deleted.requests.ledger.map((entry) => entry.reason),
    ['pages-index', 'page-read-content', 'trash-index', 'operation-sequence-content', 'presence-write-put'],
  );

  phone.setLocal({ ...page, deleted: false });
  await phone.syncAll();
  const restored = await laptop.pull();
  assert.deepEqual(restored.operationReview.signals, [{ type: 'restore', pageId: page.id }]);
  assert.equal(restored.appliedOp, 2);
  assert.deepEqual(
    restored.requests.ledger.map((entry) => entry.reason),
    ['pages-index', 'trash-index', 'page-read-content', 'operation-sequence-content', 'presence-write-put'],
    'likely-restore signal from the index starts watermark before page content lands',
  );
});

test('fetched Pull hiding net-zero ops refreshes sequence before explicit delete', async () => {
  const fake = fakeGraph();
  const storage = memoryStorage();
  const phoneStore = connectedStore(fake, storage);
  await phoneStore.ensureLayout();
  const phone = createSyncSession({ store: phoneStore, deviceId: 'device-phone', deviceName: () => 'Phone' });
  const laptopStore = connectedStore(fake, storage);
  const laptop = createSyncSession({ store: laptopStore, deviceId: 'device-laptop', deviceName: () => 'Home PC' });
  const page = phone.createLocalPage({ id: 'page-netzero', title: 'Net', lines: ['one'] });
  const other = phone.createLocalPage({ id: 'page-other', title: 'Other', lines: ['x'] });
  await phone.syncAll();
  await laptop.syncAll();
  phone.setLocal({ ...other, deleted: true }); await phone.syncAll();
  await laptop.pull(); // appliedOp 1, sequence cache warm
  phone.setLocal({ ...page, deleted: true }); await phone.syncAll();
  phone.setLocal({ ...page, deleted: false, lines: ['one', 'back'] }); await phone.syncAll();
  const pulled = await laptop.syncAll();
  assert.equal(pulled.pull.metrics.fetched, 1);
  assert.deepEqual(pulled.requests.ledger.map((e) => e.reason),
    ['pages-index', 'page-read-content'], 'ordinary fetched Pull stays lean');
  const before = laptopStore.stats().graph.ledger.length;
  laptop.setLocal({ ...laptop.getLocal(page.id), deleted: true });
  const deleted = await laptop.pushPage(laptop.getLocal(page.id));
  assert.equal(deleted.status, 'synced');
  const ledger = laptopStore.stats().graph.ledger.slice(before);
  assert.ok(ledger.every((e) => e.status < 300), 'no stale-sequence 412 recovery');
  assert.deepEqual(ledger.map((e) => e.reason).sort(), [
    'device-active-stat', 'operation-sequence-content', 'operation-sequence-write-put',
    'operation-write-put', 'page-write-put', 'record-resolve-index', 'trash-index',
    'version-fence-read-content',
  ]);
});

test('newly absent page acknowledges once; next Pull is one index request', async () => {
  const fake = fakeGraph();
  const storage = memoryStorage();
  const phoneStore = connectedStore(fake, storage);
  await phoneStore.ensureLayout();
  const phone = createSyncSession({ store: phoneStore, deviceId: 'device-phone', deviceName: () => 'Phone' });
  const laptop = createSyncSession({
    store: connectedStore(fake, storage), deviceId: 'device-laptop', deviceName: () => 'Home PC',
  });
  const page = phone.createLocalPage({ id: 'page-gone', title: 'Gone', lines: ['one'] });
  await phone.syncAll();
  await laptop.syncAll();
  const [listed] = await phoneStore.listEntries('pages/');
  await phoneStore.write('trash/sequence.json', JSON.stringify({ schema: 1, nextSeq: 2 }) + '\n', null);
  await phoneStore.write(
    'backups/proof-snapshot-through-1-20261227000000-device.json',
    JSON.stringify({
      schema: 1, kind: 'proof-snapshot', createdAt: '2026-12-27T00:00:00.000Z',
      createdBy: 'device-phone', throughSeq: 1,
      operations: [{ seq: 1, type: 'delete', pageId: page.id, deviceId: 'device-phone' }],
      presenceCards: [],
    }) + '\n', null);
  await phoneStore.remove(listed.path, listed.rev);

  const absent = await laptop.pull();
  assert.deepEqual(absent.newlyAbsent, [page.id]);
  assert.equal(absent.appliedOp, 1);
  assert.deepEqual(
    absent.requests.ledger.map((entry) => entry.reason),
    ['pages-index', 'trash-index', 'operation-sequence-content', 'backups-index', 'snapshot-content', 'presence-write-put'],
  );
  const warm = await laptop.pull();
  assert.deepEqual(warm.newlyAbsent, []);
  assert.deepEqual(warm.requests.ledger.map((entry) => entry.reason), ['pages-index']);
});

test('stale held Pull is index + content and never acknowledges watermark', async () => {
  const fake = fakeGraph();
  const storage = memoryStorage();
  const phoneStore = connectedStore(fake, storage);
  await phoneStore.ensureLayout();
  const phone = createSyncSession({ store: phoneStore, deviceId: 'device-phone', deviceName: () => 'Phone' });
  const laptop = createSyncSession({
    store: connectedStore(fake, storage), deviceId: 'device-laptop', deviceName: () => 'Home PC',
  });
  const page = phone.createLocalPage({ id: 'page-stale-pull', title: 'Stale', lines: ['base', 'tail'] });
  await phone.syncAll();
  await laptop.syncAll();
  laptop.setLocal({ ...page, lines: ['base', 'laptop tail'] });
  phone.setLocal({ ...page, lines: ['phone head', 'tail'] });
  await phone.syncAll();

  const pulled = await laptop.pull();
  assert.deepEqual(pulled.held, [page.id]);
  assert.deepEqual(
    pulled.requests.ledger.map((entry) => entry.reason),
    ['pages-index', 'page-read-content'],
  );
  assert.equal(laptop.getLocal(page.id).lines[1], 'laptop tail');
});

test('stale persisted presence card refreshes content-only once, then budget is 3', async () => {
  const fake = fakeGraph();
  const storage = memoryStorage();
  const firstStore = connectedStore(fake, storage);
  await firstStore.ensureLayout();
  const first = createSyncSession({
    store: firstStore, deviceId: 'device-laptop', deviceName: () => 'Home PC',
  });
  const page = first.createLocalPage({ id: 'page-stale', title: 'PC Page', lines: ['one'] });
  await first.syncAll();
  const staleState = first.exportState();
  // Simulate the old deferred heartbeat landing after persist:
  // the cloud card revision moves, the persisted card is stale.
  await createLifecycle({ store: firstStore }).upsertPresence({
    deviceId: 'device-laptop', name: 'Home PC', appliedOp: 1,
    lastSyncAt: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
  });

  const reloadedStore = connectedStore(fake, storage);
  const reloaded = createSyncSession({
    store: reloadedStore, deviceId: 'device-laptop', deviceName: () => 'Home PC',
  });
  reloaded.importState(staleState);
  reloaded.setLocal({ ...page, lines: ['two'] });
  const refreshed = await reloaded.syncAll();
  assert.deepEqual(
    refreshed.requests.ledger.map((entry) => entry.reason).sort(),
    ['device-active-stat', 'page-write-put', 'pages-index', 'presence-refresh-content',
      'record-resolve-index', 'version-fence-read-content'],
    'stale card costs one content-only refresh, never content+metadata',
  );
  reloaded.setLocal({ ...page, lines: ['three'] });
  const next = await reloaded.syncAll();
  assert.equal(next.requests.graphRequests, 3);
  assert.deepEqual(
    next.requests.ledger.map((entry) => entry.reason).sort(),
    ['device-active-stat', 'page-write-put', 'pages-index'],
  );
});


test('graph timeout is bounded and safe reads retry with backoff', async () => {
  const sleeps = [];
  let calls = 0;
  const graph = createGraphClient({
    auth: { getAccessToken: async () => 't' },
    timeoutMs: 20,
    random: () => 0,
    sleep: async (ms) => sleeps.push(ms),
    fetchFn: async (url, options) => {
      calls += 1;
      if (calls === 1) {
        return new Promise((_, reject) => {
          options.signal.addEventListener('abort', () => {
            const error = new Error('aborted');
            error.name = 'AbortError';
            reject(error);
          }, { once: true });
        });
      }
      return jsonResponse(200, { value: [] });
    },
  });
  assert.deepEqual(
    await graph.request('/me/drive/items/pages-id/children', { reason: 'pages-index' }),
    { value: [] },
  );
  assert.equal(calls, 2, 'one replay bounds a stalled safe read');
  assert.deepEqual(sleeps, [400]);
  assert.deepEqual(
    graph.stats().ledger.map((entry) => [entry.reason, entry.status, entry.attempt, entry.outcome]),
    [
      ['pages-index', 0, 1, 'timeout'],
      ['pages-index', 200, 2, 'ok'],
    ],
  );
});

test('conditional PUT retries identically; POST and DELETE never replay', async () => {
  const seen = [];
  let putCalls = 0;
  const graph = createGraphClient({
    auth: { getAccessToken: async () => 't' },
    random: () => 0,
    sleep: async () => {},
    fetchFn: async (url, options) => {
      seen.push({ method: options.method, headers: options.headers, body: options.body });
      if (options.method === 'PUT') {
        putCalls += 1;
        if (putCalls === 1) throw new Error('Failed to fetch');
        return jsonResponse(200, { id: 'item-1', eTag: 'etag-2' });
      }
      throw new Error('Failed to fetch');
    },
  });
  await graph.request('/me/drive/items/item-1/content', {
    method: 'PUT', reason: 'page-write-put',
    headers: { 'If-Match': 'etag-1' }, body: new TextEncoder().encode('same body'),
  });
  assert.equal(putCalls, 2);
  assert.equal(seen[0].headers['If-Match'], 'etag-1');
  assert.equal(seen[1].headers['If-Match'], 'etag-1');
  assert.deepEqual(seen[1].body, seen[0].body);
  await assert.rejects(graph.request('/me/drive/items/parent/children', {
    method: 'POST', reason: 'layout-create-folder', body: { name: 'pages', folder: {} },
  }), (error) => error.code === 'network' && error.attempts === 1);
  await assert.rejects(graph.request('/me/drive/items/item-1', {
    method: 'DELETE', reason: 'operation-delete', headers: { 'If-Match': 'etag-2' },
  }), (error) => error.code === 'network' && error.attempts === 1);
  assert.equal(seen.filter((call) => call.method === 'POST').length, 1);
  assert.equal(seen.filter((call) => call.method === 'DELETE').length, 1);
});

test('retry exhaustion retains the failed ledger entry and phase', async () => {
  const graph = createGraphClient({
    auth: { getAccessToken: async () => 't' },
    random: () => 0,
    sleep: async () => {},
    fetchFn: async () => { throw new Error('Failed to fetch'); },
  });
  await assert.rejects(
    graph.request('/me/drive/items/devices-id/children', { reason: 'device-active-stat' }),
    (error) => {
      assert.equal(error.code, 'network');
      assert.equal(error.reason, 'device-active-stat');
      assert.equal(error.attempts, 2);
      assert.equal(error.retryable, true);
      return true;
    },
  );
  assert.equal(graph.stats().ledger.length, 2);
  assert.equal(graph.stats().ledger.at(-1).outcome, 'network-error');
});




test('mirror index is one scoped delta listing', async () => {
  const fake = fakeGraph();
  const store = connectedStore(fake);
  await store.ensureLayout();
  await store.write('pages/a.json', 'a\n', null);
  await store.write('tags/t.json', 't\n', null);
  const before = fake.calls.length;
  const entries = await store.listMirrorEntries(ONEDRIVE_FOLDERS);
  assert.deepEqual(entries.map((e) => e.path), ['pages/a.json', 'tags/t.json']);
  assert.equal(fake.calls.length - before, 1, 'one delta request, not eight folder listings');
});

test('stale cached listing absence is re-proved before trusting it', async () => {
  const fake = fakeGraph();
  const store = connectedStore(fake);
  await store.ensureLayout();
  // Cache the trash listing while it is still empty of operations.
  assert.deepEqual(await store.listEntries('trash/'), []);
  await store.read('trash/op-000001.json'); // caches absence path resolve
  // Another device appends the operation inside the cache TTL.
  fake.seed('trash/op-000001.json', '{"seq":1}\n');
  const entry = await store.read('trash/op-000001.json');
  assert.equal(entry?.text, '{"seq":1}\n',
    'absence from a cached listing never hides a concurrent record');
});

test('delta pages index: 5000 pages warm in one request, changes and deletes apply', async () => {
  const fake = fakeGraph();
  const store = connectedStore(fake);
  await store.ensureLayout();
  for (let i = 0; i < 5000; i += 1) {
    fake.seed(`pages/page-${i}.json`, `{"i":${i}}\n`);
  }
  const coldBefore = fake.calls.length;
  const cold = await store.listEntries('pages/');
  const coldRequests = fake.calls.length - coldBefore;
  assert.equal(cold.length, 5000);
  assert.ok(coldRequests <= 26, `cold enumeration ${coldRequests} requests (was 25 children pages)`);
  const warmBefore = fake.calls.length;
  const warm = await store.listEntries('pages/');
  assert.equal(warm.length, 5000);
  assert.equal(fake.calls.length - warmBefore, 1,
    'warm 5000-page index is one delta-token request, not 25 children pages');
  fake.seed('pages/page-7.json', '{"i":7,"edited":true}\n');
  fake.seed('pages/page-new.json', '{"new":true}\n');
  const changed = await store.listEntries('pages/');
  assert.equal(changed.length, 5001);
  assert.notEqual(
    changed.find((entry) => entry.path === 'pages/page-7.json').rev,
    cold.find((entry) => entry.path === 'pages/page-7.json').rev,
    'delta delivers the changed revision');
  const doomed = changed.find((entry) => entry.path === 'pages/page-new.json');
  await store.remove('pages/page-new.json', doomed.rev);
  const afterDelete = await store.listEntries('pages/');
  assert.equal(afterDelete.some((entry) => entry.path === 'pages/page-new.json'), false,
    'deleted item leaves the delta index by id');
  assert.equal(afterDelete.length, 5000);
});
