// PIXIE tests: sign-in and OneDrive adapter, synthetic data only.
// The fake below encodes documented Microsoft behaviour, including
// extra granted scopes, 409/412 conflicts, Retry-After, and Graph
// error bodies with request ids, so green here means the code
// honours the provider contract, not its own assumptions.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createMicrosoftAuth, MICROSOFT_CONFIG } from '../data/microsoft-auth.mjs';
import { createGraphClient, GraphError } from '../data/graph-client.mjs';
import { createOneDriveStore, ONEDRIVE_FOLDERS, quickXorHash } from '../data/onedrive-store.mjs';
import { createSyncSession } from '../app/registry.mjs';
import { createLifecycle } from '../core/lifecycle.mjs';
import { createGraphSimulator } from './simulator/graph-simulator.mjs';

function memoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
}

// Raw lifecycle budgets are tested through Core directly, seeded
// with the session's caches; the session facade deliberately
// does not leak its lifecycle object.
const lifecycleBySession = new WeakMap();
function lifecycleFor(session, store) {
  if (lifecycleBySession.has(session)) return lifecycleBySession.get(session);
  const lifecycle = createLifecycle({ store });
  lifecycleBySession.set(session, lifecycle);
  const state = session.exportState();
  if (state.ownCard) lifecycle.seedPresence?.(state.ownCard);
  lifecycle.seedPresenceCards?.(state.presenceCards);
  lifecycle.seedSnapshotState?.(state.snapshotState);
  lifecycle.seedOperations?.(state.operations);
  lifecycle.seedSequence?.(state.sequence);
  return lifecycle;
}

function jsonResponse(status, payload, headers = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: '',
    headers: { get: (name) => headers[name.toLowerCase()] ?? null },
    json: async () => payload,
    text: async () => JSON.stringify(payload),
  };
}

test('sign-in accepts extra granted scopes and renews silently', async () => {
  let tokenCalls = 0;
  const auth = createMicrosoftAuth({
    storage: memoryStorage(),
    pendingStorage: memoryStorage(),
    fetchFn: async (url, options) => {
      tokenCalls += 1;
      const body = new URLSearchParams(options.body);
      assert.equal(body.get('client_id'), MICROSOFT_CONFIG.clientId);
      return jsonResponse(200, {
        access_token: `access-${tokenCalls}`,
        refresh_token: `refresh-${tokenCalls}`,
        expires_in: 3600,
        // Microsoft returns previously granted scopes too.
        scope: 'openid profile User.Read Files.ReadWrite.AppFolder offline_access',
        id_token: `h.${Buffer.from(JSON.stringify({ oid: 'u1', tid: 't1' })).toString('base64url')}.s`,
      });
    },
  });
  const authorize = new URL(await auth.beginSignIn());
  assert.equal(authorize.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(authorize.searchParams.get('redirect_uri'), MICROSOFT_CONFIG.redirectUri);
  const state = authorize.searchParams.get('state');
  await auth.handleRedirect(`${MICROSOFT_CONFIG.redirectUri}?code=one-time&state=${state}`);
  assert.equal(await auth.getAccessToken(), 'access-1');
  assert.equal(await auth.getAccessToken(true), 'access-2');
  assert.equal(tokenCalls, 2);
});

test('sign-in rejects a state mismatch and a missing required scope', async () => {
  const auth = createMicrosoftAuth({
    storage: memoryStorage(),
    pendingStorage: memoryStorage(),
    fetchFn: async () => jsonResponse(200, {
      access_token: 'x', expires_in: 3600, scope: 'User.Read',
    }),
  });
  await auth.beginSignIn();
  await assert.rejects(
    auth.handleRedirect(`${MICROSOFT_CONFIG.redirectUri}?code=c&state=wrong`),
    (error) => error.code === 'state-mismatch',
  );
  const authorize = new URL(await auth.beginSignIn());
  await assert.rejects(
    auth.handleRedirect(`${MICROSOFT_CONFIG.redirectUri}?code=c&state=${authorize.searchParams.get('state')}`),
    (error) => error.code === 'missing-scope',
  );
});


function seededAuth({ expiresInMs, fetchFn, storage = memoryStorage(), now = () => 1_000_000, ...rest }) {
  storage.setItem('pixie.microsoft.tokens.v1', JSON.stringify({
    accessToken: 'access-old', refreshToken: 'refresh-old',
    expiresAt: now() + expiresInMs, scope: 'Files.ReadWrite.AppFolder offline_access',
  }));
  return createMicrosoftAuth({
    storage, pendingStorage: memoryStorage(), fetchFn, now, lockManager: null, ...rest,
  });
}

test('proactive renewal: lead window only, parallel callers share one token request', async () => {
  let calls = 0;
  const fetchFn = async () => {
    calls += 1;
    await new Promise((resolve) => setTimeout(resolve, 20));
    return jsonResponse(200, {
      access_token: 'access-new', refresh_token: 'refresh-new', expires_in: 3600,
      scope: 'Files.ReadWrite.AppFolder offline_access',
    });
  };
  const fresh = seededAuth({ expiresInMs: 10 * 60_000, fetchFn });
  assert.equal(await fresh.refreshIfNeeded(), true);
  assert.equal(calls, 0, 'outside the five-minute lead window no token request');
  assert.equal(fresh.msUntilRefresh(), 5 * 60_000);

  const due = seededAuth({ expiresInMs: 4 * 60_000, fetchFn });
  const [a, b] = await Promise.all([due.refreshIfNeeded(), due.getAccessToken()]);
  assert.equal(a, true);
  assert.equal(b, 'access-old', 'still-valid token is used immediately while warm-up renews behind it');
  assert.equal(calls, 1, 'exactly one background renewal');
});

test('cross-tab lock: two tabs renew once with the rotating refresh token', async () => {
  const storage = memoryStorage();
  let queue = Promise.resolve();
  const lockManager = {
    request: (name, fn) => {
      const run = queue.then(fn, fn);
      queue = run.then(() => {}, () => {});
      return run;
    },
  };
  let calls = 0;
  const fetchFn = async () => {
    calls += 1;
    await new Promise((resolve) => setTimeout(resolve, 10));
    return jsonResponse(200, {
      access_token: 'access-new', refresh_token: 'refresh-new', expires_in: 3600,
      scope: 'Files.ReadWrite.AppFolder offline_access',
    });
  };
  const tabA = seededAuth({ expiresInMs: -1, fetchFn, storage, lockManager });
  const tabB = seededAuth({ expiresInMs: -1, fetchFn, storage, lockManager });
  assert.deepEqual(await Promise.all([tabA.getAccessToken(), tabB.getAccessToken()]),
    ['access-new', 'access-new']);
  assert.equal(calls, 1, 'second tab re-reads inside the lock and reuses the renewal');
});

test('sign-out during renewal does not resurrect the session; token timeout is bounded', async () => {
  let release;
  const auth = seededAuth({
    expiresInMs: -1,
    fetchFn: () => new Promise((resolve) => { release = resolve; }),
  });
  const pending = auth.getAccessToken();
  await new Promise((resolve) => setTimeout(resolve, 0));
  auth.signOut();
  release(jsonResponse(200, {
    access_token: 'access-new', refresh_token: 'refresh-new', expires_in: 3600,
    scope: 'Files.ReadWrite.AppFolder offline_access',
  }));
  await assert.rejects(pending, (error) => error.code === 'sign-in-required');
  assert.equal(auth.isSignedIn(), false);

  let attempts = 0;
  const slow = seededAuth({
    expiresInMs: -1,
    tokenTimeoutMs: 10,
    fetchFn: async (url, options) => {
      attempts += 1;
      if (attempts === 1) {
        return new Promise((resolve, reject) => {
          options.signal.addEventListener('abort', () => {
            const error = new Error('aborted'); error.name = 'AbortError'; reject(error);
          });
        });
      }
      return jsonResponse(200, {
        access_token: 'access-new', refresh_token: 'refresh-new', expires_in: 3600,
        scope: 'Files.ReadWrite.AppFolder offline_access',
      });
    },
  });
  await assert.rejects(slow.getAccessToken(), (error) => error.code === 'timeout');
  assert.equal(await slow.getAccessToken(), 'access-new', 'a timed-out renewal does not wedge later sync');
});

test('parallel Graph reads count shared auth wait once in authMs', async () => {
  let authCalls = 0;
  let clock = 0;
  const graph = createGraphClient({
    now: () => clock,
    auth: {
      getAccessToken: async () => {
        authCalls += 1;
        clock += 762; // one renewal wait, as in the live 1524ms reading
        return 't';
      },
    },
    fetchFn: async () => jsonResponse(200, { id: 'ok' }),
  });
  await Promise.all([
    graph.request('/me/drive/special/approot', { reason: 'pages-index' }),
    graph.request('/me/drive/special/approot', { reason: 'device-active-stat' }),
  ]);
  assert.equal(authCalls, 1);
  assert.equal(graph.stats().ledger.length, 2, 'request budget unchanged');
  assert.equal(graph.stats().authMs, 762, 'shared wait counted once, not per waiting request');
});

// Shared documented-behaviour Graph simulator (also used by browser E2E).
const fakeGraph = createGraphSimulator;

function connectedStore(fake, storage = null) {
  const auth = { getAccessToken: async () => 'test-token' };
  const graph = createGraphClient({ auth, fetchFn: fake.fetchFn, sleep: async () => {} });
  return createOneDriveStore({ graph, fetchFn: fake.fetchFn, sleep: async () => {}, storage });
}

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
  const uploadCalls = fake.calls.filter((c) => c.url.includes('upload.example'));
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
    if (String(url).includes('upload.example') && range.startsWith('bytes 3276800-')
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
  assert.match(indexCalls[0].url, /\/children\?/);
  assert.doesNotMatch(indexCalls[0].url, /search|delta/);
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
    ['device-active-stat', 'page-write-put', 'pages-index'],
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
    'operation-write-put', 'page-write-put', 'trash-index',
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
  await phoneStore.remove(listed.path, listed.rev);

  const absent = await laptop.pull();
  assert.deepEqual(absent.newlyAbsent, [page.id]);
  assert.equal(absent.appliedOp, 1);
  assert.deepEqual(
    absent.requests.ledger.map((entry) => entry.reason),
    ['pages-index', 'trash-index', 'operation-sequence-content', 'presence-write-put'],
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
    ['device-active-stat', 'page-write-put', 'pages-index', 'presence-refresh-content'],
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


const ledgerReasons = (result) => result.requests.ledger.map((entry) => entry.reason);
const directUploads = (fake) => fake.calls.filter((call) => call.url.includes('upload.example')).length;

test('request audit: create, full-line, tag/date, delete, restore, deactivated budgets', async () => {
  const fake = fakeGraph();
  const storage = memoryStorage();
  const store = connectedStore(fake, storage);
  await store.ensureLayout();
  const session = createSyncSession({
    store, deviceId: 'device-laptop', deviceName: () => 'Home PC',
  });
  const page = session.createLocalPage({
    id: 'page-audit', title: 'Audit', lines: ['original full line'],
    tags: ['work'], date: '2026-12-27',
  });
  let uploadsBefore = directUploads(fake);
  const created = await session.syncAll();
  assert.deepEqual(ledgerReasons(created).sort(),
    ['page-write-put', 'pages-index', 'presence-resolve-index', 'presence-write-put'],
    'first sync also registers this device once, with no presence race');
  assert.equal(directUploads(fake) - uploadsBefore, 0,
    'first create: presence and page are small create-only PUTs');

  const warmPage = session.createLocalPage({ id: 'page-audit-warm', lines: ['warm'] });
  uploadsBefore = directUploads(fake);
  const warmCreated = await session.syncAll();
  assert.deepEqual(ledgerReasons(warmCreated).sort(),
    ['device-active-stat', 'page-write-put', 'pages-index']);
  assert.equal(directUploads(fake) - uploadsBefore, 0,
    'warm create-only page: 3 Graph requests, no direct upload');
  assert.equal(warmPage.deleted, false);

  session.setLocal({ ...page, lines: ['a completely replaced full line, not one word'] });
  const fullLine = await session.syncAll();
  assert.deepEqual(ledgerReasons(fullLine).sort(),
    ['device-active-stat', 'page-write-put', 'pages-index'],
    'full-line edit is the same one conditional page PUT as a word edit');

  session.setLocal({
    ...session.getLocal(page.id), tags: ['work', 'urgent'], date: '2026-12-28T09:00:00+03:00',
  });
  const metadata = await session.syncAll();
  assert.deepEqual(ledgerReasons(metadata).sort(),
    ['device-active-stat', 'page-write-put', 'pages-index'],
    'tag assignment + date ride the page file; no tags/records write');
  assert.deepEqual(session.getLocal(page.id).tags, ['work', 'urgent']);
  assert.equal(session.getLocal(page.id).date, '2026-12-28T09:00:00+03:00');

  session.setLocal({ ...session.getLocal(page.id), deleted: true });
  uploadsBefore = directUploads(fake);
  const deleted = await session.syncAll();
  assert.deepEqual(ledgerReasons(deleted).sort(), [
    'device-active-stat', 'operation-sequence-write-put', 'operation-write-put',
    'page-write-put', 'pages-index', 'trash-index',
  ], 'first delete: cold trash index, then page/sequence PUTs overlapped, then operation PUT');
  assert.equal(directUploads(fake) - uploadsBefore, 0,
    'operation and sequence creates use small PUTs, never upload sessions');
  assert.equal(deleted.appliedOp, 1);

  session.setLocal({ ...session.getLocal(page.id), deleted: false });
  uploadsBefore = directUploads(fake);
  const restored = await session.syncAll();
  assert.deepEqual(ledgerReasons(restored).sort(), [
    'device-active-stat', 'operation-sequence-write-put', 'operation-write-put',
    'page-write-put', 'pages-index',
  ], 'warm restore syncAll: index+stat, page/sequence overlapped, operation PUT');
  assert.equal(directUploads(fake) - uploadsBefore, 0);
  assert.equal(restored.appliedOp, 2);

  await session.setDeviceActive('device-laptop', false);
  session.setLocal({ ...session.getLocal(page.id), lines: ['blocked edit'] });
  await assert.rejects(session.syncAll(), (error) => {
    assert.deepEqual(
      error.syncDiagnostics.requests.ledger.map((entry) => entry.reason).sort(),
      ['device-active-stat', 'pages-index'],
    );
    return /deactivated/.test(error.message);
  });
  assert.equal(session.getLocal(page.id).lines[0], 'blocked edit');
});

test('request audit: merge, same-line conflict, delete-vs-metadata budgets', async () => {
  const fake = fakeGraph();
  const storage = memoryStorage();
  const phoneStore = connectedStore(fake, storage);
  await phoneStore.ensureLayout();
  const phone = createSyncSession({ store: phoneStore, deviceId: 'device-phone', deviceName: () => 'Phone' });
  const laptopStore = connectedStore(fake, storage);
  const laptop = createSyncSession({ store: laptopStore, deviceId: 'device-laptop', deviceName: () => 'Home PC' });
  const page = phone.createLocalPage({
    id: 'page-merge-audit', title: 'Merge', lines: ['head', 'tail'], tags: ['base'],
  });
  await phone.syncAll();
  await laptop.syncAll();

  // Offline/returning different-line merge: Pull content is reused.
  laptop.setLocal({ ...page, lines: ['head', 'laptop tail'] });
  phone.setLocal({ ...page, lines: ['phone head', 'tail'] });
  await phone.syncAll();
  const merged = await laptop.syncAll();
  assert.deepEqual(ledgerReasons(merged).sort(), [
    'device-active-stat', 'page-read-content', 'page-write-put', 'pages-index',
  ]);
  assert.deepEqual(laptop.getLocal(page.id).lines, ['phone head', 'laptop tail']);

  // Same-line conflict detection writes nothing.
  const base = laptop.getLocal(page.id);
  laptop.setLocal({ ...base, lines: ['laptop same', 'laptop tail'] });
  phone.setLocal({ ...base, lines: ['phone same', 'laptop tail'] });
  await phone.syncAll();
  const conflicted = await laptop.syncAll();
  assert.equal(conflicted.conflicts.length, 1);
  assert.deepEqual(ledgerReasons(conflicted).sort(), [
    'device-active-stat', 'page-read-content', 'pages-index',
  ]);
  let ledgerBefore = laptopStore.stats().graph.ledger.length;
  await laptop.resolvePage(laptop.getLocal(page.id));
  assert.deepEqual(
    laptopStore.stats().graph.ledger.slice(ledgerBefore).map((entry) => entry.reason),
    ['page-write-put'],
    'explicit resolution inside the fresh active window is one conditional PUT',
  );

  // Metadata-only edit versus delete is still delete-vs-edit.
  const current = laptop.getLocal(page.id);
  await phone.syncAll(); // phone accepts resolved version before deleting
  laptop.setLocal({ ...current, tags: ['base', 'metadata-edit'], date: '2026-12-29' });
  phone.setLocal({ ...phone.getLocal(page.id), deleted: true });
  await phone.syncAll();
  const deleteConflict = await laptop.syncAll();
  assert.equal(deleteConflict.conflicts.length, 1);
  assert.deepEqual(ledgerReasons(deleteConflict).sort(), [
    'device-active-stat', 'operation-sequence-content', 'page-read-content',
    'pages-index', 'trash-index',
  ], 'delete-vs-edit detection refreshes the sequence cache without acknowledging');
  ledgerBefore = laptopStore.stats().graph.ledger.length;
  uploadsBefore: {
    const uploads = directUploads(fake);
    await laptop.resolvePage({ ...laptop.getLocal(page.id), deleted: true });
    assert.equal(directUploads(fake) - uploads, 0, 'no duplicate delete operation');
  }
  assert.deepEqual(
    laptopStore.stats().graph.ledger.slice(ledgerBefore).map((entry) => entry.reason).sort(),
    ['page-write-put', 'presence-write-put', 'trash-index'],
    'accept-delete resolution: page PUT + cached-watermark acknowledgement',
  );

  // Restore resolution after a remote delete allocates warm from
  // the detection-time sequence refresh: page/sequence PUTs
  // overlapped, then the operation PUT. Inside the fresh active
  // window that is 3 Graph requests; with the device-active stat
  // outside it, 4. No stale-sequence 412, resolve listing, trash
  // re-list, or sequence re-read.
  await phone.syncAll();
  laptop.setLocal({
    ...laptop.getLocal(page.id), deleted: false, lines: ['restored edit'],
  });
  await laptop.syncAll();
  await phone.syncAll();
  laptop.setLocal({ ...laptop.getLocal(page.id), lines: ['local edit vs delete'] });
  phone.setLocal({ ...phone.getLocal(page.id), deleted: true });
  await phone.syncAll();
  const restoreConflict = await laptop.syncAll();
  assert.equal(restoreConflict.conflicts.length, 1);
  assert.deepEqual(ledgerReasons(restoreConflict).sort(), [
    'device-active-stat', 'operation-sequence-content', 'page-read-content',
    'pages-index', 'trash-index',
  ]);
  ledgerBefore = laptopStore.stats().graph.ledger.length;
  const restoreResolution = await laptop.resolvePage(laptop.getLocal(page.id));
  assert.equal(restoreResolution.status, 'synced');
  const resolutionLedger = laptopStore.stats().graph.ledger.slice(ledgerBefore);
  assert.deepEqual(resolutionLedger.map((entry) => entry.reason).sort(), [
    'operation-sequence-write-put', 'operation-write-put', 'page-write-put',
  ], 'warm restore resolution inside the active window; +stat outside it = 4');
  assert.ok(resolutionLedger.every((entry) => entry.status >= 200 && entry.status < 300),
    'no stale-sequence 412 recovery in restore resolution');
  assert.equal(laptop.getLocal(page.id).deleted, false);

  // Live v0.6.13 shape: resolving minutes later (outside the
  // active window, item-id cache expired) paid a fifth request,
  // page-resolve-index. The reviewed item id now travels with
  // the conflict (and persisted state), so a cold-cache restore
  // resolution is stat + page/sequence PUTs overlapped + op PUT.
  await phone.syncAll();
  laptop.setLocal({ ...laptop.getLocal(page.id), lines: ['cold-cache edit vs delete'] });
  phone.setLocal({ ...phone.getLocal(page.id), deleted: true });
  await phone.syncAll();
  const coldConflict = await laptop.syncAll();
  assert.equal(coldConflict.conflicts.length, 1);
  const coldStore = connectedStore(fake, storage);
  const coldLaptop = createSyncSession({
    store: coldStore, deviceId: 'device-laptop', deviceName: () => 'Home PC',
  });
  coldLaptop.importState(laptop.exportState());
  const coldResolution = await coldLaptop.resolvePage(coldLaptop.getLocal(page.id));
  assert.equal(coldResolution.status, 'synced');
  assert.deepEqual(
    coldStore.stats().graph.ledger.map((entry) => entry.reason).sort(),
    [
      'device-active-stat', 'operation-sequence-write-put',
      'operation-write-put', 'page-write-put',
    ],
    'cold-cache restore resolution has no page-resolve-index',
  );
});

test('request audit: snapshot and cleanup use parallel scoped reads and batch verify', async () => {
  const fake = fakeGraph();
  const storage = memoryStorage();
  const phoneStore = connectedStore(fake, storage);
  await phoneStore.ensureLayout();
  const phone = createSyncSession({ store: phoneStore, deviceId: 'device-phone', deviceName: () => 'Phone' });
  const laptop = createSyncSession({
    store: connectedStore(fake, storage), deviceId: 'device-laptop', deviceName: () => 'Home PC',
  });
  const page = phone.createLocalPage({ id: 'page-clean-audit', title: 'Clean', lines: ['one'] });
  await phone.syncAll();
  await laptop.syncAll();
  phone.setLocal({ ...page, deleted: true });
  await phone.syncAll();

  let ledgerBefore = phoneStore.stats().graph.ledger.length;
  const devices = await phone.refreshDevices();
  assert.deepEqual(
    phoneStore.stats().graph.ledger.slice(ledgerBefore).map((entry) => entry.reason).sort(),
    [
      'backups-index', 'devices-index',
      'presence-card-content', 'presence-write-put', 'trash-index',
    ],
    'device refresh: revision caches skip own card, sequence, and own appended operation contents',
  );

  ledgerBefore = phoneStore.stats().graph.ledger.length;
  const uploads = directUploads(fake);
  const snapshot = await lifecycleFor(phone, phoneStore).createSnapshot({
    deviceId: 'device-phone', operations: devices.operations, presenceCards: devices.cards,
  });
  assert.equal(snapshot.snapshot.throughSeq, 1);
  assert.equal(snapshot.verified, true, 'snapshot is read back from the cloud backups folder');
  assert.deepEqual(
    phoneStore.stats().graph.ledger.slice(ledgerBefore).map((entry) => entry.reason),
    ['snapshot-write-put', 'snapshot-content'],
    'snapshot create = small create-only PUT + content readback from cached item id',
  );
  assert.equal(directUploads(fake) - uploads, 0);

  ledgerBefore = phoneStore.stats().graph.ledger.length;
  const blocked = await lifecycleFor(phone, phoneStore).cleanup();
  assert.equal(blocked.status, 'blocked');
  assert.equal(phoneStore.stats().graph.ledger.length - ledgerBefore, 4,
    'blocked cleanup: scoped indexes only, incl. speculative pages index overlapped with presence');

  await phone.setDeviceActive('device-laptop', false);
  ledgerBefore = phoneStore.stats().graph.ledger.length;
  const cleaned = await lifecycleFor(phone, phoneStore).cleanup();
  assert.equal(cleaned.status, 'cleaned');
  assert.deepEqual(cleaned.removedPageIds, [page.id]);
  const cleanupLedger = phoneStore.stats().graph.ledger.slice(ledgerBefore);
  assert.equal(cleanupLedger.length, 10, JSON.stringify(cleanupLedger.map((e)=>e.reason)));
  assert.deepEqual(cleanupLedger.map((entry) => entry.reason).sort(), [
    'backups-index', 'devices-index', 'operation-delete', 'page-content',
    'page-delete', 'pages-index', 'pages-index', 'presence-card-content',
    'trash-index', 'trash-index',
  ], 'coverage revalidated by one backups index; sequenced marker/op deletes + batch verify');
});

test('request audit: cold session snapshot then cleanup index-only (live 21 + 12 shape)', async () => {
  const fake = fakeGraph();
  const storage = memoryStorage();
  const seedStore = connectedStore(fake, storage);
  await seedStore.ensureLayout();
  const phone = createSyncSession({ store: seedStore, deviceId: 'device-phone', deviceName: () => 'Phone' });
  const laptop = createSyncSession({
    store: connectedStore(fake, storage), deviceId: 'device-laptop', deviceName: () => 'Home PC',
  });
  let page = phone.createLocalPage({ id: 'page-snap-audit', title: 'Snap', lines: ['one'] });
  await phone.syncAll();
  await laptop.syncAll();
  // Eight delete/restore operations, both devices applied.
  for (let i = 0; i < 8; i += 1) {
    page = { ...page, deleted: i % 2 === 0 };
    phone.setLocal(page);
    await phone.syncAll();
    await laptop.syncAll();
  }
  for (const through of [2, 4, 6, 8]) {
    await seedStore.write(
      `backups/proof-snapshot-through-${through}-20261226120000-device01.json`,
      JSON.stringify({ schema: 1, kind: 'proof-snapshot', throughSeq: through }) + '\n', null,
    );
  }
  // Cold session: no presence/operation/snapshot content caches.
  const coldStore = connectedStore(fake, storage);
  const cold = createSyncSession({ store: coldStore, deviceId: 'device-phone', deviceName: () => 'Phone' });
  let ledgerBefore = coldStore.stats().graph.ledger.length;
  const snapshot = await cold.createSnapshot();
  const snapshotLedger = coldStore.stats().graph.ledger.slice(ledgerBefore);
  assert.equal(snapshot.snapshot.throughSeq, 8);
  assert.deepEqual(snapshotLedger.map((entry) => entry.reason).sort(), [
    'backups-index', 'devices-index',
    'operation-sequence-content', 'presence-card-content',
    'presence-read-content', 'presence-resolve-index',
    'presence-write-put', 'snapshot-content',
    'snapshot-write-put', 'trash-index',
  ], 'cold snapshot: indexes + sequence + cards + ack-advance write + write/readback, '
    + 'no op/prior-snapshot bodies (layout cached; live cold layout adds approot+index)');

  ledgerBefore = coldStore.stats().graph.ledger.length;
  const cleaned = await cold.cleanup();
  const cleanupLedger = coldStore.stats().graph.ledger.slice(ledgerBefore);
  assert.equal(cleaned.status, 'cleaned');
  assert.deepEqual(cleaned.cleanedSeqs, [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.deepEqual(cleanupLedger.map((entry) => entry.reason).sort(), [
    'backups-index', 'device-active-stat', 'devices-index',
    'operation-content', 'operation-content', 'operation-content',
    'operation-content', 'operation-content', 'operation-content',
    'operation-content', 'operation-content',
    'operation-delete', 'operation-delete',
    'operation-delete', 'operation-delete', 'operation-delete',
    'operation-delete', 'operation-delete', 'operation-delete',
    'page-content', 'pages-index', 'trash-index', 'trash-index',
  ], 'cleanup revalidates verified coverage with one backups index; marker proof reads eligible op bodies');
});

test('request audit: returning edit after permanent cleanup conflicts in 5, accepts in 2', async () => {
  const fake = fakeGraph();
  const storage = memoryStorage();
  const phoneStore = connectedStore(fake, storage);
  await phoneStore.ensureLayout();
  const phone = createSyncSession({ store: phoneStore, deviceId: 'device-phone', deviceName: () => 'Phone' });
  const laptopStore = connectedStore(fake, storage);
  const laptop = createSyncSession({ store: laptopStore, deviceId: 'device-laptop', deviceName: () => 'Home PC' });
  const page = phone.createLocalPage({ id: 'page-return-audit', lines: ['base'] });
  await phone.syncAll();
  await laptop.syncAll();
  laptop.setLocal({ ...page, lines: ['offline edit'] });
  phone.setLocal({ ...page, deleted: true });
  await phone.syncAll();
  const devices = await phone.refreshDevices();
  await lifecycleFor(phone, phoneStore).createSnapshot({
    deviceId: 'device-phone', operations: devices.operations, presenceCards: devices.cards,
  });
  await phone.setDeviceActive('device-laptop', false);
  assert.equal((await lifecycleFor(phone, phoneStore).cleanup()).status, 'cleaned');
  await phone.setDeviceActive('device-laptop', true);

  const conflicted = await laptop.syncAll();
  assert.equal(conflicted.conflicts.length, 1);
  assert.equal(laptop.getLocal(page.id).lines[0], 'offline edit');
  assert.deepEqual(ledgerReasons(conflicted).sort(),
    [
      'device-active-stat', 'operation-sequence-content', 'pages-index',
      'presence-refresh-content', 'trash-index',
    ],
    'absent page + card refresh + sequence-cache refresh, no acknowledgement while held');

  const ledgerBefore = laptopStore.stats().graph.ledger.length;
  await laptop.resolvePage({ ...laptop.getLocal(page.id), deleted: true });
  assert.deepEqual(
    laptopStore.stats().graph.ledger.slice(ledgerBefore).map((entry) => entry.reason).sort(),
    ['presence-write-put', 'trash-index'],
    'explicit acceptance writes no page; cached watermark fingerprint acknowledges',
  );
  assert.equal(laptop.status().appliedOp, 1);
});

test('relations: rename/icon/move budgets, remote pull, cycle guard, delete-parent reparent', async () => {
  const fake = fakeGraph();
  const storage = memoryStorage();
  const laptopStore = connectedStore(fake, storage);
  await laptopStore.ensureLayout();
  const laptop = createSyncSession({
    store: laptopStore, deviceId: 'device-laptop', deviceName: () => 'Home PC',
  });
  const phoneStore = connectedStore(fake, storage);
  const phone = createSyncSession({
    store: phoneStore, deviceId: 'device-phone', deviceName: () => 'Phone',
  });
  const parent = laptop.createLocalPage({ id: 'page-parent', title: 'Parent', lines: ['parent'] });
  const child = laptop.createLocalPage({ id: 'page-child', title: 'Child', lines: ['child'] });
  await laptop.syncAll();
  await phone.syncAll();

  for (const edit of [
    { title: 'Renamed child' },
    { icon: 'star', color: 'green' },
    { parentId: parent.id, order: 2 },
  ]) {
    laptop.setLocal({ ...laptop.getLocal(child.id), ...edit });
    const pushed = await laptop.syncAll();
    assert.deepEqual(ledgerReasons(pushed).sort(),
      ['device-active-stat', 'page-write-put', 'pages-index'],
      'rename/icon/move ride the same page file: 3 Graph requests');
    const pulled = await phone.syncAll();
    assert.deepEqual(ledgerReasons(pulled).sort(),
      ['page-read-content', 'pages-index'],
      'remote rename/icon/move pull: index + changed page only');
  }
  assert.equal(phone.getLocal(child.id).title, 'Renamed child');
  assert.equal(phone.getLocal(child.id).icon, 'star');
  assert.equal(phone.getLocal(child.id).parentId, parent.id);

  const a = laptop.createLocalPage({ id: 'page-cycle-a', title: 'A', lines: ['a'] });
  const b = laptop.createLocalPage({ id: 'page-cycle-b', title: 'B', lines: ['b'] });
  await laptop.syncAll();
  await phone.syncAll();
  laptop.setLocal({ ...laptop.getLocal(a.id), parentId: b.id });
  phone.setLocal({ ...phone.getLocal(b.id), parentId: a.id });
  await phone.syncAll();
  const cycle = await laptop.syncAll();
  assert.equal(cycle.conflicts.length, 1);
  assert.equal(cycle.conflicts[0].reason, 'parent-cycle');
  assert.deepEqual(ledgerReasons(cycle).sort(),
    ['device-active-stat', 'page-read-content', 'pages-index'],
    'cycle detection reuses Pull content and writes nothing');
  assert.equal(laptop.getLocal(a.id).parentId, b.id, 'local move preserved for explicit choice');
  laptop.setLocal({ ...laptop.getLocal(a.id), parentId: null });
  const fixed = await laptop.syncAll();
  assert.equal(fixed.conflicts.length, 0);

  // Owner rule: deleting a root parent moves its live child to
  // root (no grandparent), never cascade-deletes it, and the move
  // is a stored conditional child write after the delete succeeds.
  await phone.syncAll();
  laptop.deletePage(laptop.getLocal(parent.id));
  const deletedParent = await laptop.syncAll();
  assert.equal(laptop.getLocal(child.id).deleted, false);
  assert.equal(laptop.getLocal(child.id).parentId, null);
  assert.equal(deletedParent.pushed, 2, 'parent delete + child reparent both counted');
  assert.deepEqual(laptop.relationIssues().filter((issue) => issue.pageId === child.id), []);
  await phone.syncAll();
  assert.equal(phone.getLocal(child.id).parentId, null, 'other device pulls stored root move');
});

test('delete parent: child to grandparent, conflict holds move, cascade explicit only', async () => {
  const fake = fakeGraph();
  const storage = memoryStorage();
  const laptop = createSyncSession({
    store: connectedStore(fake, storage), deviceId: 'device-laptop', deviceName: () => 'Home PC',
  });
  const phone = createSyncSession({
    store: connectedStore(fake, storage), deviceId: 'device-phone', deviceName: () => 'Phone',
  });
  const grandparent = laptop.createLocalPage({ id: 'page-grandparent', title: 'Grandparent' });
  const parent = laptop.createLocalPage({ id: 'page-mid-parent', title: 'Parent', parentId: grandparent.id });
  const child = laptop.createLocalPage({ id: 'page-mid-child', title: 'Child', lines: ['child'], parentId: parent.id });
  await laptop.syncAll();
  await phone.syncAll();

  // Concurrent child text edit merges with the reparent write.
  phone.setLocal({ ...phone.getLocal(child.id), lines: ['child edited on phone'] });
  await phone.syncAll();
  laptop.deletePage(laptop.getLocal(parent.id));
  const moved = await laptop.syncAll();
  assert.equal(moved.conflicts.length, 0);
  assert.equal(laptop.getLocal(child.id).parentId, grandparent.id);
  assert.deepEqual(laptop.getLocal(child.id).lines, ['child edited on phone'],
    'reparent merges with concurrent child edit, nothing overwritten');
  await phone.syncAll();
  assert.equal(phone.getLocal(child.id).parentId, grandparent.id);

  // If the parent delete itself conflicts, children do not move
  // until the explicit resolution proves the delete.
  laptop.setLocal({ ...laptop.getLocal(parent.id), deleted: false });
  await laptop.syncAll();
  await phone.syncAll();
  laptop.setLocal({ ...laptop.getLocal(child.id), parentId: parent.id });
  await laptop.syncAll();
  await phone.syncAll();
  phone.setLocal({ ...phone.getLocal(parent.id), lines: ['parent edited on phone'] });
  await phone.syncAll();
  laptop.deletePage(laptop.getLocal(parent.id));
  const conflicted = await laptop.syncAll();
  assert.equal(conflicted.conflicts.length, 1);
  assert.equal(laptop.getLocal(child.id).parentId, parent.id,
    'child stays put while delete-vs-edit is unresolved');
  const resolved = await laptop.resolvePage({ ...laptop.getLocal(parent.id), deleted: true });
  assert.equal(resolved.reparented, 1);
  assert.equal(laptop.getLocal(child.id).parentId, grandparent.id,
    'explicit deleted resolution then moves child to grandparent');

  // Cascade is available only as the explicit deletePage choice.
  laptop.setLocal({ ...laptop.getLocal(parent.id), deleted: false });
  await laptop.syncAll();
  laptop.setLocal({ ...laptop.getLocal(child.id), parentId: parent.id });
  await laptop.syncAll();
  const plan = laptop.deletePage(laptop.getLocal(parent.id), { cascade: true });
  assert.deepEqual(plan.cascadeIds, [child.id]);
  await laptop.syncAll();
  assert.equal(laptop.getLocal(parent.id).deleted, true);
  assert.equal(laptop.getLocal(child.id).deleted, true,
    'explicit cascade deletes descendants; default never does');
});

test('explicit parent delete after reload: one index legacy, known ids then 5 Graph', async () => {
  const fake = fakeGraph();
  const storage = memoryStorage();
  const first = createSyncSession({
    store: connectedStore(fake, storage), deviceId: 'device-laptop', deviceName: () => 'Home PC',
  });
  const parent = first.createLocalPage({ id: 'page-explicit-parent', title: 'Parent' });
  const child = first.createLocalPage({
    id: 'page-explicit-child', title: 'Child', parentId: parent.id,
  });
  const warm = first.createLocalPage({ id: 'page-explicit-warm', title: 'Warm' });
  await first.syncAll();
  // Warm the delete/restore sequence so this measures the live
  // shape (sequence id/rev already persisted), not first delete.
  first.deletePage(first.getLocal(warm.id));
  await first.syncAll();
  first.setLocal({ ...first.getLocal(warm.id), deleted: false });
  await first.syncAll();

  // Legacy persisted state from before base item ids: explicit
  // Push pays one scoped pages-index overlapped with the active
  // stat, proving parent+child revisions and seeding both ids.
  // Live v0.6.21 paid resolve+content twice (5678ms/9 Graph).
  const legacy = structuredClone(first.exportState());
  legacy.engine.base = legacy.engine.base.map(([id, entry]) => [id, { ...entry, id: null }]);
  const reloaded = createSyncSession({
    store: connectedStore(fake, storage), deviceId: 'device-laptop', deviceName: () => 'Home PC',
  });
  reloaded.importState(legacy);
  reloaded.deletePage(reloaded.getLocal(parent.id));
  const deleted = await reloaded.pushPage(reloaded.getLocal(parent.id));
  assert.equal(deleted.status, 'synced');
  assert.equal(deleted.reviewReason, 'pages-index-reused');
  assert.equal(deleted.reparented, 1);
  assert.equal(reloaded.getLocal(child.id).parentId, null, 'child correctly at root');
  assert.equal(deleted.requests.graphRequests, 6);
  assert.deepEqual(ledgerReasons(deleted).sort(), [
    'device-active-stat', 'operation-sequence-write-put',
    'operation-write-put', 'page-write-put', 'page-write-put',
    'pages-index',
  ]);

  // Restore parent, put child back, reload with persisted ids:
  // no index/review at all, conditional PUTs are the guard.
  reloaded.setLocal({ ...reloaded.getLocal(parent.id), deleted: false });
  await reloaded.pushPage(reloaded.getLocal(parent.id));
  reloaded.setLocal({ ...reloaded.getLocal(child.id), parentId: parent.id });
  await reloaded.syncAll();
  const saved = reloaded.exportState();
  assert.ok(saved.engine.base.find(([id]) => id === parent.id)[1].id,
    'parent item id persisted with exact base revision');
  assert.ok(saved.engine.base.find(([id]) => id === child.id)[1].id,
    'child item id persisted with exact base revision');
  const again = createSyncSession({
    store: connectedStore(fake, storage), deviceId: 'device-laptop', deviceName: () => 'Home PC',
  });
  again.importState(saved);
  again.deletePage(again.getLocal(parent.id));
  const deletedAgain = await again.pushPage(again.getLocal(parent.id));
  assert.equal(deletedAgain.status, 'synced');
  assert.equal(deletedAgain.reviewReason, 'known-base-reused');
  assert.equal(deletedAgain.reparented, 1);
  assert.equal(again.getLocal(child.id).parentId, null);
  assert.equal(deletedAgain.requests.graphRequests, 5);
  assert.deepEqual(ledgerReasons(deletedAgain).sort(), [
    'device-active-stat', 'operation-sequence-write-put',
    'operation-write-put', 'page-write-put', 'page-write-put',
  ]);
});

test('tag definition ledger budgets: create, rename, assign, refresh, delete guard', async () => {
  const fake = fakeGraph();
  const storage = memoryStorage();
  const laptopStore = connectedStore(fake, storage);
  await laptopStore.ensureLayout();
  const laptop = createSyncSession({
    store: laptopStore, deviceId: 'device-laptop', deviceName: () => 'Home PC',
  });
  const page = laptop.createLocalPage({ id: 'page-tags', title: 'Tagged', lines: ['one'] });
  await laptop.syncAll();
  const warm = await laptop.syncAll();
  assert.deepEqual(ledgerReasons(warm), ['pages-index'],
    'warm no-change stays one request; tags/ is not listed');

  // Inside the fresh active window a create is one small
  // create-only PUT; outside it the fresh
  // device-active-stat returns (asserted on the second create).
  const directBefore = fake.calls.filter((call) => call.url.includes('upload.example')).length;
  const created = await laptop.tags.createTag({
    id: 'tag-work', name: 'Work', icon: 'briefcase', color: 'blue',
  });
  assert.equal(created.status, 'created');
  assert.deepEqual(ledgerReasons(created), ['tag-write-put']);
  assert.equal(
    fake.calls.filter((call) => call.url.includes('upload.example')).length,
    directBefore, 'small tag create pays no direct upload',
  );

  const renamed = await laptop.tags.updateTag('tag-work', { name: 'Job' });
  assert.deepEqual(ledgerReasons(renamed), ['tag-write-put'],
    'warm rename is one conditional definition PUT and no page write');

  laptop.setLocal({ ...laptop.getLocal(page.id), tags: ['tag-work'] });
  const assigned = await laptop.syncAll();
  assert.deepEqual(ledgerReasons(assigned).sort(),
    ['device-active-stat', 'page-write-put', 'pages-index'],
    'assigning an existing tag is the ordinary 3-request page Push');
  const warmAssigned = await laptop.syncAll();
  assert.deepEqual(ledgerReasons(warmAssigned), ['pages-index'],
    'known assigned definition does not tax warm sync');

  const blocked = await laptop.tags.deleteTag('tag-work');
  assert.equal(blocked.status, 'blocked');
  assert.equal(blocked.count, 1);
  assert.deepEqual(ledgerReasons(blocked), [], 'blocked delete makes no requests');

  // Outside the active window the fresh deactivation stat is
  // part of the explicit create budget again.
  const realNow = Date.now;
  Date.now = () => realNow() + 16_000;
  try {
    const second = await laptop.tags.createTag({ id: 'tag-home', name: 'Home' });
    assert.deepEqual(ledgerReasons(second).sort(),
      ['device-active-stat', 'tag-write-put']);
  } finally {
    Date.now = realNow;
  }

  const phone = createSyncSession({
    store: connectedStore(fake, storage), deviceId: 'device-phone', deviceName: () => 'Phone',
  });
  const firstSight = await phone.syncAll();
  assert.equal(ledgerReasons(firstSight).some((reason) => reason.startsWith('tag')), false,
    'definition refresh is background, never serial in the page Pull ledger');
  assert.equal(firstSight.tagRefreshScheduled, true);
  await phone.whenTagsRefreshed();
  assert.equal(phone.tags.get('tag-work').name, 'Job',
    'unknown referenced id triggered one scoped background tags refresh');
  const phoneWarm = await phone.syncAll();
  assert.deepEqual(ledgerReasons(phoneWarm), ['pages-index']);
  const phoneRefresh = await phone.tags.refresh();
  assert.deepEqual(ledgerReasons(phoneRefresh), ['tags-index'],
    'warm explicit refresh is one scoped tags-index request');

  const unassigned = await laptop.tags.deleteTag('tag-work', { unassignAll: true });
  assert.equal(unassigned.status, 'synced');
  assert.deepEqual(ledgerReasons(unassigned).sort(),
    ['page-write-put', 'pages-index', 'tag-write-put'],
    'unassign-all: Pull index + one page PUT + tombstone PUT inside the active window');
  assert.deepEqual(laptop.getLocal(page.id).tags, []);
});

test('operation create-only PUT contract: 409 reconcile, hash verify, lost response', async () => {
  const fake = fakeGraph();
  const store = connectedStore(fake);
  await store.ensureLayout();
  const before = store.stats().graph.ledger.length;
  const callsBefore = fake.calls.length;
  const written = await store.write(
    'trash/op-000001.json', '{"seq":1}\n', null, { reason: 'operation-write-put' },
  );
  assert.equal(written.verification, 'quickxorhash');
  assert.deepEqual(
    store.stats().graph.ledger.slice(before).map((entry) => entry.reason),
    ['operation-write-put'],
  );
  const createCall = fake.calls.slice(callsBefore).find((call) => call.method === 'PUT');
  assert.match(createCall.url, /@microsoft\.graph\.conflictBehavior=fail/);
  assert.equal(fake.calls.slice(callsBefore).some((call) => call.url.includes('upload.example')), false);

  // 409 with identical bytes adopts the existing record.
  const adopted = await store.write(
    'trash/op-000001.json', '{"seq":1}\n', null, { reason: 'operation-write-put' },
  );
  assert.equal(adopted.rev, written.rev);
  assert.equal(adopted.verification, 'reconcile-identical');
  // 409 with different bytes rejects and never overwrites.
  await assert.rejects(
    store.write('trash/op-000001.json', '{"seq":1,"other":true}\n', null,
      { reason: 'operation-write-put' }),
    (error) => error.code === 'rev-mismatch',
  );
  assert.equal((await store.read('trash/op-000001.json')).text, '{"seq":1}\n');

  // Hash-absent create pays exactly one named read-back.
  const noHashFake = fakeGraph({ omitHashes: true });
  const noHashStore = connectedStore(noHashFake);
  await noHashStore.ensureLayout();
  const noHashBefore = noHashStore.stats().graph.ledger.length;
  const noHashWritten = await noHashStore.write(
    'trash/op-000001.json', '{"seq":1}\n', null, { reason: 'operation-write-put' },
  );
  assert.equal(noHashWritten.verification, 'read-back-hash-absent');
  assert.deepEqual(
    noHashStore.stats().graph.ledger.slice(noHashBefore).map((entry) => entry.reason),
    ['operation-write-put', 'operation-write-put-readback-hash-absent'],
  );

  // Lost response: the PUT landed, the client saw a network
  // failure, and exact-byte reconciliation adopts it.
  const lostFake = fakeGraph();
  let loseOnce = true;
  const lostStore = connectedStore({
    ...lostFake,
    fetchFn: async (url, options = {}) => {
      const response = await lostFake.fetchFn(url, options);
      if (loseOnce && options.method === 'PUT'
          && String(url).includes('op-000001.json')) {
        loseOnce = false;
        throw new TypeError('Failed to fetch');
      }
      return response;
    },
  });
  await lostStore.ensureLayout();
  const lost = await lostStore.write(
    'trash/op-000001.json', '{"seq":1}\n', null, { reason: 'operation-write-put' },
  );
  assert.equal(lost.verification, 'reconcile-identical');
  assert.equal((await lostStore.read('trash/op-000001.json')).text, '{"seq":1}\n');
});

test('warm explicit delete/restore after reload is exactly 4 Graph, no direct upload', async () => {
  const fake = fakeGraph();
  const storage = memoryStorage();
  const firstStore = connectedStore(fake, storage);
  await firstStore.ensureLayout();
  const first = createSyncSession({
    store: firstStore, deviceId: 'device-laptop', deviceName: () => 'Home PC',
  });
  const page = first.createLocalPage({ id: 'page-warm-op', title: 'Warm', lines: ['one'] });
  await first.syncAll();
  first.setLocal({ ...page, deleted: true });
  await first.syncAll();
  first.setLocal({ ...page, deleted: false });
  await first.syncAll();
  await first.whenAcknowledged();
  const saved = first.exportState();
  assert.ok(saved.sequence.id, 'sequence item id is persisted with its revision');
  assert.ok(saved.sequence.rev);

  // Reload: persisted layout + sequence id/rev, fresh active guard.
  const reloaded = createSyncSession({
    store: connectedStore(fake, storage),
    deviceId: 'device-laptop', deviceName: () => 'Home PC',
  });
  reloaded.importState(saved);
  await reloaded.pull();
  reloaded.setLocal({ ...reloaded.getLocal(page.id), deleted: true });
  let uploadsBefore = directUploads(fake);
  const deleted = await reloaded.pushPage(reloaded.getLocal(page.id));
  assert.equal(deleted.status, 'synced');
  assert.equal(deleted.requests.graphRequests, 4);
  assert.deepEqual(ledgerReasons(deleted).sort(), [
    'device-active-stat', 'operation-sequence-write-put',
    'operation-write-put', 'page-write-put',
  ]);
  assert.equal(ledgerReasons(deleted)[0], 'device-active-stat');
  assert.equal(ledgerReasons(deleted).at(-1), 'operation-write-put');
  assert.equal(directUploads(fake) - uploadsBefore, 0);

  const savedAgain = reloaded.exportState();
  const reloadedAgain = createSyncSession({
    store: connectedStore(fake, storage),
    deviceId: 'device-laptop', deviceName: () => 'Home PC',
  });
  reloadedAgain.importState(savedAgain);
  await reloadedAgain.pull();
  reloadedAgain.setLocal({ ...reloadedAgain.getLocal(page.id), deleted: false });
  uploadsBefore = directUploads(fake);
  const restored = await reloadedAgain.pushPage(reloadedAgain.getLocal(page.id));
  assert.equal(restored.status, 'synced');
  // Pull paid the explicit delete's ack debt and its fresh
  // presence refresh covers the upload guard window: 3 Graph.
  assert.equal(restored.requests.graphRequests, 3);
  assert.deepEqual(ledgerReasons(restored).sort(), [
    'operation-sequence-write-put',
    'operation-write-put', 'page-write-put',
  ]);
  assert.equal(ledgerReasons(restored).at(-1), 'operation-write-put');
  assert.equal(directUploads(fake) - uploadsBefore, 0);
});

test('stale sequence id falls back to resolve; stale revision rewarms without reuse', async () => {
  const fake = fakeGraph();
  const storage = memoryStorage();
  const store = connectedStore(fake, storage);
  await store.ensureLayout();
  const session = createSyncSession({
    store, deviceId: 'device-laptop', deviceName: () => 'Home PC',
  });
  const page = session.createLocalPage({ id: 'page-stale-seq', lines: ['one'] });
  await session.syncAll();
  session.setLocal({ ...page, deleted: true });
  await session.syncAll();
  session.setLocal({ ...page, deleted: false });
  await session.syncAll();
  await session.whenAcknowledged();
  const saved = session.exportState();

  const staleIdState = structuredClone(saved);
  staleIdState.sequence.id = 'item-does-not-exist';
  const staleId = createSyncSession({
    store: connectedStore(fake, storage),
    deviceId: 'device-laptop', deviceName: () => 'Home PC',
  });
  staleId.importState(staleIdState);
  await staleId.pull();
  staleId.setLocal({ ...staleId.getLocal(page.id), deleted: true });
  const deleted = await staleId.pushPage(staleId.getLocal(page.id));
  assert.equal(deleted.status, 'synced');
  assert.ok(ledgerReasons(deleted).includes('operation-resolve-index'));
  assert.equal(deleted.appended[0].seq, 3);

  const staleRevState = structuredClone(staleId.exportState());
  staleRevState.sequence.rev = 'etag-stale';
  const staleRev = createSyncSession({
    store: connectedStore(fake, storage),
    deviceId: 'device-laptop', deviceName: () => 'Home PC',
  });
  staleRev.importState(staleRevState);
  await staleRev.pull();
  staleRev.setLocal({ ...staleRev.getLocal(page.id), deleted: false });
  const restored = await staleRev.pushPage(staleRev.getLocal(page.id));
  assert.equal(restored.status, 'synced');
  // Pull's ack-debt check rewarmed the stale sequence cache, so
  // allocation needs no resolve fallback and never reuses a seq.
  assert.equal(ledgerReasons(restored).includes('operation-resolve-index'), false);
  assert.equal(restored.appended[0].seq, 4, 'stale revision never reuses a sequence');
});

test('graph ledger is bounded with monotonic sequence', async () => {
  const graph = createGraphClient({
    auth: { getAccessToken: async () => 'token' },
    fetchFn: async () => jsonResponse(200, { id: 'ok' }),
    sleep: async () => {},
  });
  for (let index = 0; index < 1005; index += 1) {
    await graph.request('/me/drive/special/approot', { reason: 'pages-index' });
  }
  const stats = graph.stats();
  assert.equal(stats.requests, 1005);
  assert.equal(stats.ledger.length, 1000);
  assert.equal(stats.ledgerSeq, 1005);
  assert.equal(stats.ledgerDropped, 5);
  assert.equal(stats.ledger[0].seq, 6);
  assert.equal(stats.ledger.at(-1).seq, 1005);
});

test('ack Pull after reload refreshes stale own card overlapped, no 412 recovery', async () => {
  const fake = fakeGraph();
  const storage = memoryStorage();
  const phoneStore = connectedStore(fake, storage);
  await phoneStore.ensureLayout();
  const phone = createSyncSession({ store: phoneStore, deviceId: 'device-phone', deviceName: () => 'Phone' });
  const laptopStore = connectedStore(fake, storage);
  const laptop = createSyncSession({ store: laptopStore, deviceId: 'device-laptop', deviceName: () => 'Home PC' });
  const page = phone.createLocalPage({ id: 'page-ack-stale', title: 'Ack', lines: ['one'] });
  await phone.syncAll();
  await laptop.syncAll();
  const staleState = laptop.exportState();
  // Another tab/background ack moves the laptop card after persist.
  await createLifecycle({ store: laptopStore }).upsertPresence({
    deviceId: 'device-laptop', name: 'Home PC other tab', appliedOp: 0,
    lastSyncAt: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
  });
  phone.setLocal({ ...page, deleted: true });
  await phone.syncAll();

  const reloadedStore = connectedStore(fake, storage);
  const reloaded = createSyncSession({ store: reloadedStore, deviceId: 'device-laptop', deviceName: () => 'Home PC' });
  reloaded.importState(staleState);
  const pulled = await reloaded.pull();
  assert.equal(pulled.appliedOp, 1);
  const ledger = pulled.requests.ledger;
  assert.ok(ledger.every((entry) => entry.status < 300), 'no presence 412');
  assert.deepEqual(ledger.map((entry) => entry.reason).sort(), [
    'device-active-stat', 'operation-sequence-content', 'page-read-content',
    'pages-index', 'presence-refresh-content', 'presence-write-put', 'trash-index',
  ], 'one overlapped stat+content refresh replaces serial 412 recovery');
  // Verified now: ordinary edit stays at the 3-request budget.
  reloaded.setLocal({ ...reloaded.getLocal(page.id), deleted: false, lines: ['back'] });
  const edited = await reloaded.syncAll();
  assert.ok(edited.requests.ledger.every((entry) => entry.status < 300));
  assert.equal(edited.requests.ledger.some((entry) => entry.reason === 'presence-refresh-content'), false);
});

test('unassign-all after reload: guard overlaps Pull, persisted tag id skips resolve', async () => {
  const fake = fakeGraph();
  const storage = memoryStorage();
  const laptop = createSyncSession({
    store: connectedStore(fake, storage), deviceId: 'device-laptop',
    deviceName: () => 'Laptop',
  });
  const page = laptop.createLocalPage({ id: 'page-1', title: 'Plan', lines: ['one'] });
  await laptop.syncAll();
  await laptop.tags.createTag({ id: 'tag-work', name: 'Work' });
  laptop.setLocal({ ...laptop.getLocal(page.id), tags: ['tag-work'] });
  await laptop.syncAll();

  // Reload: fresh store/session, persisted state only. Outside the
  // active window, so the guard stat is paid -- overlapped with
  // Pull -- and the tombstone reuses the persisted tag item id.
  const reloaded = createSyncSession({
    store: connectedStore(fake, storage), deviceId: 'device-laptop',
    deviceName: () => 'Laptop',
  });
  reloaded.importState(JSON.parse(JSON.stringify(laptop.exportState())));
  const result = await reloaded.tags.deleteTag('tag-work', { unassignAll: true });
  assert.equal(result.status, 'synced');
  assert.deepEqual(ledgerReasons(result).sort(),
    ['device-active-stat', 'page-write-put', 'pages-index', 'tag-write-put'],
    'live 6-request shape drops tag-resolve-index; changed-page fetch only when cloud moved');
  assert.equal(ledgerReasons(result).some((r) => r.includes('resolve')), false);

  // Legacy state without the persisted item id resolves it once,
  // overlapped with Pull (before the page write), never serially
  // between page write and tombstone.
  await reloaded.tags.createTag({ id: 'tag-home', name: 'Home' });
  reloaded.setLocal({ ...reloaded.getLocal(page.id), tags: ['tag-home'] });
  await reloaded.syncAll();
  const legacyState = JSON.parse(JSON.stringify(reloaded.exportState()));
  for (const entry of legacyState.tags.entries) delete entry.id;
  const legacy = createSyncSession({
    store: connectedStore(fake, storage), deviceId: 'device-laptop',
    deviceName: () => 'Laptop',
  });
  legacy.importState(legacyState);
  const legacyResult = await legacy.tags.deleteTag('tag-home', { unassignAll: true });
  assert.equal(legacyResult.status, 'synced');
  const reasons = ledgerReasons(legacyResult);
  assert.ok(reasons.indexOf('tag-stat') >= 0
    && reasons.indexOf('tag-stat') < reasons.indexOf('page-write-put'),
  `legacy tag resolve overlaps Pull: ${reasons.join(', ')}`);
});
