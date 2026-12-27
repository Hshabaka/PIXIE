// PIXIE tests: Dropbox auth, store, and mirror. Synthetic data only.
import test from 'node:test';
import assert from 'node:assert/strict';

import { createPage, serializePage } from '../core/page.mjs';
import { createSyncEngine } from '../core/sync-engine.mjs';
import { createMirror } from '../core/mirror.mjs';
import { createMemoryStore } from '../data/memory-store.mjs';
import { createDropboxAuth, DROPBOX_CONFIG } from '../data/dropbox-auth.mjs';
import { createDropboxStore } from '../data/dropbox-store.mjs';
import {
  createDropboxSimulator, dropboxSimError, dropboxSimResponse,
} from './simulator/dropbox-simulator.mjs';
import { visiblePages } from '../features/pages/page-library.mjs';
import { createSyncSession } from '../app/registry.mjs';
import { createLifecycle } from '../core/lifecycle.mjs';
import {
  autoSyncableDirtyIds, deriveSyncStatus, settleSyncActivity,
  shouldScheduleAutoSync,
} from '../features/pages/sync-status.mjs';
import { summarizePageConflict } from '../features/pages/conflict-summary.mjs';
import { createOperationLock } from '../features/pages/operation-lock.mjs';
import {
  appendSyncHistory, formatSyncHistoryEntry, normalizeSyncHistory, summarizeLedger,
} from '../features/pages/sync-history.mjs';


import { jsonResponse, memoryStorage, readUiApp } from './helpers.mjs';

test('mirror copies reference to target only and propagates scoped deletions', async () => {
  const source = createMemoryStore();
  const target = createMemoryStore();
  await source.write('pages/page-a.json', serializePage(createPage({ id: 'page-a', lines: ['a'] })), null);
  await target.write('pages/stale.json', 'stale\n', null);
  const first = await createMirror({ source, target, folders: ['pages'] }).run();
  assert.equal(first.metrics.copied, 1);
  assert.equal(first.metrics.removed, 1);
  assert.ok(await target.read('pages/page-a.json'));
  assert.equal(await target.read('pages/stale.json'), null);
  const second = await createMirror({ source, target, folders: ['pages'], state: first.state }).run();
  assert.equal(second.metrics.unchanged, 1);
  assert.equal(second.metrics.skipped, 1);
  assert.equal(second.metrics.fetched, 0, 'recorded revision pair skips both content reads');
  assert.equal(second.metrics.copied, 0);
  const app = readUiApp();
  assert.match(app, /mirrorInBackground\(\{ explicit: true \}\)/);
  assert.match(app, /!explicit && !settings\.mirrorAfterSync/);
});

test('dropbox auth uses configured public app key and PKCE without a secret', async () => {
  const auth = createDropboxAuth({ storage: memoryStorage(), pendingStorage: memoryStorage() });
  assert.equal(auth.configured, true);
  assert.equal(DROPBOX_CONFIG.clientId, 'cw5d8s8rmti3df0');
  const url = new URL(await auth.beginSignIn());
  assert.equal(url.origin + url.pathname, 'https://www.dropbox.com/oauth2/authorize');
  assert.equal(url.searchParams.get('client_id'), DROPBOX_CONFIG.clientId);
  assert.equal(url.searchParams.get('redirect_uri'), DROPBOX_CONFIG.redirectUri);
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
  assert.ok(url.searchParams.get('code_challenge'));
  assert.equal(url.searchParams.get('scope'), DROPBOX_CONFIG.scopes.join(' '));
  assert.equal(url.searchParams.has('client_secret'), false);
  const unconfigured = createDropboxAuth({
    config: { ...DROPBOX_CONFIG, clientId: '' },
    storage: memoryStorage(), pendingStorage: memoryStorage(),
  });
  assert.equal(unconfigured.configured, false);
  await assert.rejects(unconfigured.beginSignIn(), (error) => error.code === 'setup-required');
});

test('dropbox refresh coalesces in-tab and across tabs under the lock', async () => {
  const storage = memoryStorage();
  storage.setItem('pixie.dropbox.tokens.v1', JSON.stringify({
    accessToken: 'access-old', refreshToken: 'refresh-old', expiresAt: 0,
    scope: DROPBOX_CONFIG.scopes.join(' '), accountId: 'dbid:1',
  }));
  let queue = Promise.resolve();
  const lockManager = {
    request: (name, fn) => {
      assert.equal(name, 'pixie.dropbox.refresh');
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
      access_token: `access-token-${calls}`, refresh_token: `refresh-token-${calls}`,
      expires_in: 14400, scope: DROPBOX_CONFIG.scopes.join(' '), account_id: 'dbid:1',
    });
  };
  const tabA = createDropboxAuth({
    storage, pendingStorage: memoryStorage(), lockManager, fetchFn,
  });
  const tabB = createDropboxAuth({
    storage, pendingStorage: memoryStorage(), lockManager, fetchFn,
  });
  assert.deepEqual(
    await Promise.all([tabA.getAccessToken(), tabB.getAccessToken(), tabA.getAccessToken(true, 'access-old')]),
    ['access-token-1', 'access-token-1', 'access-token-1']);
  assert.equal(calls, 1, 'parallel tabs redeem the refresh token once');
  // A 401 in both tabs against the same token also renews once:
  // the second tab re-reads inside the lock and reuses the result.
  assert.deepEqual(
    await Promise.all([
      tabA.getAccessToken(true, 'access-token-1'),
      tabB.getAccessToken(true, 'access-token-1'),
    ]),
    ['access-token-2', 'access-token-2']);
  assert.equal(calls, 2);
});

test('dropbox store requests time out bounded and unwedge the write queue', async () => {
  const simulator = createDropboxSimulator();
  const auth = { getAccessToken: async () => 'simulator-token' };
  let hangAll = true;
  let hangUpload = false;
  const hangUntilAbort = (options) => new Promise((resolve, reject) => {
    options.signal.addEventListener('abort', () => {
      const error = new Error('aborted');
      error.name = 'AbortError';
      reject(error);
    }, { once: true });
  });
  const store = createDropboxStore({
    auth,
    timeoutMs: 20,
    sleep: async () => {},
    fetchFn: (url, options = {}) => {
      if (hangAll || (hangUpload && String(url).includes('/files/upload'))) {
        return hangUntilAbort(options);
      }
      return simulator.fetchFn(url, options);
    },
  });
  await assert.rejects(store.ensureLayout(),
    (error) => error.code === 'timeout' && error.status === 0 && error.retryable === true);
  hangAll = false;
  await store.ensureLayout();
  hangUpload = true;
  await assert.rejects(store.write('pages/page-a.json', 'one\n', null),
    (error) => error.code === 'timeout');
  hangUpload = false;
  const written = await store.write('pages/page-a.json', 'one\n', null);
  assert.ok(written.rev, 'the serialized write queue is not wedged by the timed-out upload');
  // A body that stalls after headers is bounded too.
  const bodyStore = createDropboxStore({
    auth,
    timeoutMs: 20,
    fetchFn: async (url, options = {}) => ({
      ok: true,
      status: 200,
      headers: { get: () => null },
      json: () => hangUntilAbort(options),
      text: async () => '',
    }),
  });
  await assert.rejects(bodyStore.stat('pages/page-a.json'),
    (error) => error.code === 'timeout' && error.status === 0);
});

test('dropbox store is conditional, scoped, and read-back verified', async () => {
  const simulator = createDropboxSimulator();
  const auth = { getAccessToken: async () => 'simulator-token' };
  const store = createDropboxStore({ auth, fetchFn: simulator.fetchFn, sleep: async () => {} });
  await store.ensureLayout();
  assert.deepEqual(simulator.folders(),
    ['backups', 'cloud-files', 'devices', 'media', 'pages', 'records', 'tags', 'trash']);
  const callsAfterLayout = simulator.calls.length;
  await store.ensureLayout();
  assert.equal(simulator.calls.length - callsAfterLayout, 1,
    'warm layout is one root listing, not eight folder writes');
  const created = await store.write('pages/page-a.json', 'one\n', null);
  assert.equal((await store.read('pages/page-a.json')).text, 'one\n');
  await assert.rejects(store.write('pages/page-a.json', 'stale\n', 'wrong-rev'),
    (error) => error.code === 'rev-mismatch');
  await assert.rejects(store.write('pages/page-a.json', 'again\n', null),
    (error) => error.code === 'rev-mismatch');
  const updated = await store.write('pages/page-a.json', 'two\n', created.rev);
  assert.deepEqual(await store.listEntries('pages/'),
    [{ path: 'pages/page-a.json', rev: updated.rev, id: created.id, size: 4 }]);
  await store.remove('pages/page-a.json', updated.rev);
  assert.equal(await store.read('pages/page-a.json'), null);
  await assert.rejects(store.write('outside/page.json', 'x', null),
    (error) => error.code === 'bad-path');
});

test('dropbox writes serialize and 429 lock contention retries idempotently', async () => {
  const simulator = createDropboxSimulator({ writeDelayMs: 20 });
  const auth = { getAccessToken: async () => 'simulator-token' };
  const store = createDropboxStore({ auth, fetchFn: simulator.fetchFn, sleep: async () => {} });
  await store.ensureLayout();
  // Parallel mirror writes used to contend on the namespace lock;
  // the store queue must land every one of them.
  const written = await Promise.all([
    store.write('devices/device-a.json', 'a\n', null),
    store.write('pages/page-a.json', 'p\n', null),
    store.write('tags/tag-a.json', 't\n', null),
    store.write('backups/snap.json', 's\n', null),
  ]);
  assert.equal(written.length, 4);
  assert.deepEqual(simulator.listPaths(),
    ['backups/snap.json', 'devices/device-a.json', 'pages/page-a.json', 'tags/tag-a.json']);
  // A 429 whose attempt actually committed is adopted by exact
  // bytes on retry instead of conflicting with itself.
  simulator.failNextUploadWith(dropboxSimError(429, 'too_many_write_operations/...',
    { reason: { '.tag': 'too_many_write_operations' }, retry_after: 0 }), { commit: true });
  const adopted = await store.write('devices/device-b.json', 'b\n', null);
  assert.ok(adopted.rev);
  assert.equal(simulator.readPath('devices/device-b.json'), 'b\n');
});

test('dropbox error reasons are never blank', async () => {
  const auth = { getAccessToken: async () => 'simulator-token' };
  const cases = [
    // The live failure shape: empty error_summary.
    dropboxSimResponse(409, { error_summary: '', error: { '.tag': 'path', reason: { '.tag': 'insufficient_space' } } }),
    dropboxSimResponse(400, 'Error in call to API function "files/upload": malformed', { json: false }),
    dropboxSimResponse(500, '<html><body>Something went wrong</body></html>', { json: false }),
    dropboxSimResponse(403, { error_summary: '', error: {}, user_message: { text: 'No space left.', locale: 'en' } }),
  ];
  for (const failure of cases) {
    const simulator = createDropboxSimulator();
    const store = createDropboxStore({ auth, fetchFn: simulator.fetchFn, sleep: async () => {} });
    await store.ensureLayout();
    simulator.failNextUploadWith(failure);
    await assert.rejects(store.write('devices/device-x.json', 'x\n', null), (error) => {
      assert.ok(error.code, 'code never blank');
      assert.match(error.message, /Dropbox upload failed for devices\/device-x\.json: \S/);
      assert.match(error.message, /HTTP \d{3}/);
      return true;
    });
  }
});

test('mirror resumes partial progress and adopts existing target bytes', async () => {
  const source = createMemoryStore();
  await source.write('pages/page-a.json', 'a\n', null);
  await source.write('devices/device-a.json', 'd\n', null);
  await source.write('tags/tag-a.json', 't\n', null);
  const simulator = createDropboxSimulator();
  // Partial earlier run: folders exist, two files already landed,
  // the device file holds older bytes under a moved revision.
  simulator.seed('pages/page-a.json', 'a\n');
  simulator.seed('devices/device-a.json', 'old\n');
  const auth = { getAccessToken: async () => 'simulator-token' };
  const target = createDropboxStore({ auth, fetchFn: simulator.fetchFn, sleep: async () => {} });
  await target.ensureLayout();
  let failTags = true;
  const flaky = {
    ...target,
    write: async (path, text, rev) => {
      if (failTags && path.startsWith('tags/')) {
        const error = new Error('Dropbox upload failed for tags/tag-a.json: too_many_requests (HTTP 429)');
        error.code = 'too_many_requests';
        throw error;
      }
      return target.write(path, text, rev);
    },
  };
  const failure = await createMirror({ source, target: flaky }).run().catch((error) => error);
  assert.equal(failure.code, 'mirror-incomplete');
  assert.equal(failure.metrics.failed, 1);
  assert.ok(failure.metrics.copied >= 1, 'other files still copied');
  assert.ok(failure.state.entries['pages/page-a.json'], 'partial state kept for resume');
  assert.equal(simulator.readPath('devices/device-a.json'), 'd\n',
    'existing target updated conditionally on its fresh revision');
  failTags = false;
  const resumed = await createMirror({ source, target: flaky, state: failure.state }).run();
  assert.equal(resumed.metrics.copied, 1, 'only the failed file recopies');
  assert.ok(resumed.metrics.skipped >= 1, 'recorded pairs skip content reads');
  assert.equal(simulator.readPath('tags/tag-a.json'), 't\n');
  const warm = await createMirror({ source, target: flaky, state: resumed.state }).run();
  assert.equal(warm.metrics.copied, 0);
  assert.equal(warm.metrics.fetched, 0);
});

