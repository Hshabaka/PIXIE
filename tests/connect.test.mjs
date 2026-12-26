// PIXIE tests: sign-in and OneDrive adapter, synthetic data only.
// The fake below encodes documented Microsoft behaviour, including
// extra granted scopes, 409/412 conflicts, Retry-After, and Graph
// error bodies with request ids, so green here means the code
// honours the provider contract, not its own assumptions.
import test from 'node:test';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { createMicrosoftAuth, MICROSOFT_CONFIG } from '../data/microsoft-auth.mjs';
import { createGraphClient, GraphError } from '../data/graph-client.mjs';
import { createOneDriveStore, ONEDRIVE_FOLDERS } from '../data/onedrive-store.mjs';

function memoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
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

// Minimal documented-behaviour Graph fake: app root, children by
// parent id, content by item id, upload sessions with conflict
// rules. eTags change on every write.
function fakeGraph() {
  let counter = 0;
  const items = new Map();
  const sessions = new Map();
  const root = { id: 'approot-id', name: 'PIXIE', eTag: 'etag-root', folder: {}, parent: null };
  items.set(root.id, root);
  const calls = [];

  const view = (item) => ({
    id: item.id, name: item.name, eTag: item.eTag,
    ...(item.folder ? { folder: item.folder } : { file: { hashes: {
      sha256Hash: createHash('sha256').update(item.text ?? '').digest('hex'),
    } } }),
  });
  const childrenOf = (parentId) => [...items.values()].filter((i) => i.parent === parentId);
  const error = (status, code, message) => jsonResponse(status, {
    error: { code, message, innerError: { 'request-id': 'req-123' } },
  });

  const fetchFn = async (url, options = {}) => {
    const method = options.method ?? 'GET';
    calls.push({ url: String(url), method, headers: options.headers ?? {} });
    const u = new URL(url);

    if (u.hostname === 'upload.example') {
      const session = sessions.get(u.pathname);
      if (method === 'GET') return jsonResponse(200, { nextExpectedRanges: [`${session.received}-`] });
      const range = /bytes (\d+)-(\d+)\/(\d+)/.exec(options.headers['Content-Range']);
      const [start, end, total] = [Number(range[1]), Number(range[2]), Number(range[3])];
      session.data = Buffer.concat([session.data ?? Buffer.alloc(0), Buffer.from(options.body)]);
      session.received = end + 1;
      if (end + 1 < total) return jsonResponse(202, { nextExpectedRanges: [`${end + 1}-`] });
      let item = session.itemId ? items.get(session.itemId) : null;
      if (!item) {
        item = { id: `item-${++counter}`, name: session.name, parent: session.parentId };
        items.set(item.id, item);
      }
      item.text = session.data.toString('utf8');
      item.eTag = `etag-${++counter}`;
      delete item.folder;
      return jsonResponse(201, view(item));
    }

    const path = decodeURIComponent(u.pathname);
    if (path.endsWith('/me/drive/special/approot')) return jsonResponse(200, view(root));

    let match = /\/me\/drive\/items\/([^/]+)\/children$/.exec(path);
    if (match && method === 'GET') {
      return jsonResponse(200, { value: childrenOf(match[1]).map(view) });
    }
    if (match && method === 'POST') {
      const body = JSON.parse(options.body);
      if (childrenOf(match[1]).some((i) => i.name === body.name)) {
        return error(409, 'nameAlreadyExists', 'Name already exists.');
      }
      const item = { id: `item-${++counter}`, name: body.name, eTag: `etag-${counter}`, folder: {}, parent: match[1] };
      items.set(item.id, item);
      return jsonResponse(201, view(item));
    }

    match = /\/me\/drive\/items\/([^/]+):\/(.+):\/createUploadSession$/.exec(path);
    if (match && method === 'POST') {
      const body = JSON.parse(options.body);
      if (childrenOf(match[1]).some((i) => i.name === match[2])) {
        return error(409, 'nameAlreadyExists', 'Name already exists.');
      }
      const id = `/session-${++counter}`;
      sessions.set(id, { parentId: match[1], name: body.item.name, received: 0 });
      return jsonResponse(200, { uploadUrl: `https://upload.example${id}` });
    }

    match = /\/me\/drive\/items\/([^/]+)\/createUploadSession$/.exec(path);
    if (match && method === 'POST') {
      const item = items.get(match[1]);
      if (!item) return error(404, 'itemNotFound', 'Item not found.');
      if (options.headers['If-Match'] !== item.eTag) {
        return error(412, 'preconditionFailed', 'ETag does not match.');
      }
      const id = `/session-${++counter}`;
      sessions.set(id, { itemId: item.id, received: 0 });
      return jsonResponse(200, { uploadUrl: `https://upload.example${id}` });
    }

    match = /\/me\/drive\/items\/([^/]+)\/content$/.exec(path);
    if (match && method === 'PUT') {
      const item = items.get(match[1]);
      if (!item) return error(404, 'itemNotFound', 'Item not found.');
      if (options.headers['If-Match'] !== item.eTag) {
        return error(412, 'preconditionFailed', 'ETag does not match.');
      }
      item.text = Buffer.from(options.body).toString('utf8');
      item.eTag = `etag-${++counter}`;
      return jsonResponse(200, view(item));
    }
    if (match && method === 'GET') {
      const item = items.get(match[1]);
      if (!item) return error(404, 'itemNotFound', 'Item not found.');
      return {
        ok: true, status: 200, statusText: '',
        headers: { get: () => null },
        json: async () => { throw new Error('not json'); },
        text: async () => item.text ?? '',
      };
    }

    match = /\/me\/drive\/items\/([^/]+)$/.exec(path);
    if (match && method === 'GET') {
      const item = items.get(match[1]);
      return item ? jsonResponse(200, view(item)) : error(404, 'itemNotFound', 'Item not found.');
    }
    if (match && method === 'DELETE') {
      const item = items.get(match[1]);
      if (!item) return error(404, 'itemNotFound', 'Item not found.');
      if (options.headers['If-Match'] !== item.eTag) {
        return error(412, 'preconditionFailed', 'ETag does not match.');
      }
      items.delete(match[1]);
      return { ok: true, status: 204, statusText: '', headers: { get: () => null },
        json: async () => null, text: async () => '' };
    }
    return error(404, 'notFound', `No fake route for ${method} ${path}`);
  };
  return { fetchFn, calls, items, root };
}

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
  assert.deepEqual(await store.read('pages/a.json'), { text: '{"v":1}\n', rev: first.rev });
  await assert.rejects(store.write('pages/a.json', '{"v":2}\n', null),
    (error) => error.code === 'rev-mismatch');
  await assert.rejects(store.write('pages/a.json', '{"v":2}\n', 'stale-etag'),
    (error) => error.code === 'rev-mismatch');
  const second = await store.write('pages/a.json', '{"v":2}\n', first.rev);
  assert.notEqual(second.rev, first.rev);
  assert.deepEqual(await store.list('pages/'), ['pages/a.json']);
  const uploadCalls = fake.calls.filter((c) => c.url.includes('upload.example'));
  assert.ok(uploadCalls.length > 0);
  const putCalls = fake.calls.filter((c) => c.method === 'PUT' && c.url.endsWith('/content'));
  assert.equal(putCalls.length, 1, 'small existing-file edit uses one conditional PUT, no upload session');
  assert.ok(putCalls[0].headers['If-Match']);
  const putIndex = fake.calls.indexOf(putCalls[0]);
  assert.equal(
    fake.calls.slice(putIndex + 1).filter((c) => c.method === 'GET' && c.url.endsWith('/content')).length,
    0, 'PUT response SHA-256 hash verifies the write; no read-back request');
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


test('remove is conditional and verified absent afterwards', async () => {
  const fake = fakeGraph();
  const store = connectedStore(fake);
  await store.ensureLayout();
  const written = await store.write('trash/op-000001.json', '{"seq":1}\n', null);
  await assert.rejects(store.remove('trash/op-000001.json', 'stale-etag'),
    (error) => error.code === 'rev-mismatch');
  assert.notEqual(await store.read('trash/op-000001.json'), null);
  assert.deepEqual(await store.remove('trash/op-000001.json', written.rev), { removed: true });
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
