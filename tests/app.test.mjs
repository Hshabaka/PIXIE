// PIXIE tests: daily UI session, scoped delta sync, PWA shell, and
// Dropbox mirror preparation. Synthetic data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readdirSync } from 'node:fs';
// UI wiring now lives in ui/app.mjs (composition) plus one module
// per responsibility in ui/app/; text contracts read all of it.
function readUiApp() {
  const parts = [readFileSync(new URL('../ui/app.mjs', import.meta.url), 'utf8')];
  for (const name of readdirSync(new URL('../ui/app/', import.meta.url)).sort()) {
    parts.push(readFileSync(new URL(`../ui/app/${name}`, import.meta.url), 'utf8'));
  }
  return parts.join('\n').replaceAll('ctx.', '').replaceAll('S.', '');
}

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

function memoryStorage() {
  const map = new Map();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => map.set(key, String(value)),
    removeItem: (key) => map.delete(key),
  };
}
function jsonResponse(status, payload) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => null },
    json: async () => payload,
    text: async () => JSON.stringify(payload),
  };
}

test('normal delta pull lists the scoped index and fetches changed pages only', async () => {
  const store = createMemoryStore();
  let reads = 0;
  const counted = {
    ...store,
    read: async (path) => { reads += 1; return store.read(path); },
  };
  const writer = createSyncEngine({ store, deviceId: 'device-writer' });
  await writer.push(createPage({ id: 'page-a', title: 'A', lines: ['a'] }));
  await writer.push(createPage({ id: 'page-b', title: 'B', lines: ['b'] }));
  const reader = createSyncEngine({ store: counted, deviceId: 'device-reader' });
  const first = await reader.pull();
  assert.deepEqual(first.metrics, { listed: 2, fetched: 2, unchanged: 0, changed: 2 });
  reads = 0;
  const warm = await reader.pull();
  assert.deepEqual(warm.metrics, { listed: 2, fetched: 0, unchanged: 2, changed: 0 });
  assert.equal(reads, 0, 'unchanged pages must not be fetched on normal sync');
  await writer.push(createPage({ id: 'page-b', title: 'B', lines: ['b changed'] }));
  reads = 0;
  const delta = await reader.pull();
  assert.deepEqual(delta.metrics, { listed: 2, fetched: 1, unchanged: 1, changed: 1 });
  assert.equal(reads, 1);
  assert.equal(reader.getLocal('page-b').lines[0], 'b changed');
});

test('daily session creates, deletes, restores, and records operations', async () => {
  const store = createMemoryStore();
  store.ensureLayout = async () => ({ folders: [] });
  const phone = createSyncSession({
    store, deviceId: 'device-phone', deviceName: () => 'Phone',
  });
  const page = phone.createLocalPage({ id: 'page-one', title: 'One', lines: ['hello'] });
  assert.equal((await phone.pushPage(page)).status, 'synced');
  const deleted = { ...page, deleted: true };
  phone.setLocal(deleted);
  const deleteResult = await phone.pushPage(deleted);
  assert.equal(deleteResult.appended[0].type, 'delete');
  assert.equal(visiblePages(phone.listLocal(), { filter: 'active' }).length, 0);
  assert.equal(visiblePages(phone.listLocal(), { filter: 'deleted' }).length, 1);
  const restored = { ...deleted, deleted: false };
  phone.setLocal(restored);
  const restoreResult = await phone.pushPage(restored);
  assert.equal(restoreResult.appended[0].type, 'restore');
  assert.equal(phone.status().appliedOp, 2);
});

test('daily session surfaces conflict and resolves only by explicit choice', async () => {
  const store = createMemoryStore();
  store.ensureLayout = async () => ({ folders: [] });
  const phone = createSyncSession({ store, deviceId: 'device-phone', deviceName: () => 'Phone' });
  const laptop = createSyncSession({ store, deviceId: 'device-laptop', deviceName: () => 'Laptop' });
  const base = phone.createLocalPage({ id: 'page-shared', title: 'Shared', lines: ['base'] });
  await phone.pushPage(base);
  await laptop.pull();
  await laptop.pushPage({ ...base, lines: ['laptop'] });
  const conflict = await phone.pushPage({ ...base, lines: ['phone'] });
  assert.equal(conflict.status, 'conflict');
  assert.equal(phone.conflictFor(base.id).remote.lines[0], 'laptop');
  const resolved = await phone.resolvePage({ ...base, lines: ['phone final'] });
  assert.equal(resolved.status, 'synced');
  await laptop.pull();
  assert.equal(laptop.getLocal(base.id).lines[0], 'phone final');
});

test('conflict summary names every differing field, never blank versions', () => {
  const local = createPage({
    id: 'page-conflict', title: 'Mobile', lines: [], icon: 'heart', color: 'rose',
    parentId: 'page-parent-a', order: 2, tabId: 'personal', tags: ['tag-task'],
    date: '2026-12-27', reminderAt: '2026-12-27T09:00:00.000Z', repeat: 'weekly',
    taskDone: true, links: ['page-link-a'],
  });
  const remote = {
    ...createPage({
      id: 'page-conflict', title: 'Laptop', lines: ['cloud line'], icon: 'star',
      color: 'blue', parentId: 'page-parent-b', order: 5, tabId: 'work',
      tags: ['tag-old'], date: '2026-12-28',
      reminderAt: '2026-12-28T10:30:00.000Z', repeat: 'daily',
      taskDone: false, links: ['page-link-b'],
    }),
    deleted: true,
  };
  const summary = summarizePageConflict(local, remote, {
    pages: [
      createPage({ id: 'page-parent-a', title: 'Parent A' }),
      createPage({ id: 'page-parent-b', title: 'Parent B' }),
      createPage({ id: 'page-link-a', title: 'Link A' }),
      createPage({ id: 'page-link-b', title: 'Link B' }),
    ],
    tags: [
      { id: 'tag-task', name: 'Task', deleted: false },
      { id: 'tag-old', name: 'Old', deleted: true },
    ],
  });
  assert.deepEqual(summary.fields, [
    'Title', 'Text', 'Icon', 'Color', 'Parent', 'Order', 'Tab', 'Tags',
    'Date', 'Reminder', 'Repeat', 'Task done', 'Deleted', 'Links',
  ]);
  assert.match(summary.local, /Title: Mobile; Text: \(empty\); Icon: heart/);
  assert.match(summary.local, /Parent: Parent A; Order: 2; Tab: personal; Tags: Task/);
  assert.match(summary.local, /Reminder: 2026-12-27 09:00 UTC; Repeat: weekly; Task done: Yes; Deleted: No; Links: Link A/);
  assert.match(summary.cloud, /Title: Laptop; Text: cloud line; Icon: star/);
  assert.match(summary.cloud, /Tags: Old \(deleted\)/);
  assert.match(summary.cloud, /Task done: No; Deleted: Yes; Links: Link B/);

  const titleOnly = summarizePageConflict(
    createPage({ id: 'page-title', title: 'Mobile', lines: [] }),
    createPage({ id: 'page-title', title: 'Laptop', lines: [] }),
  );
  assert.deepEqual(titleOnly, {
    fields: ['Title'], local: 'Title: Mobile', cloud: 'Title: Laptop',
  });
  const deleteVsEdit = summarizePageConflict(
    createPage({ id: 'page-delete-edit', title: 'Laptop 222', lines: ['Auto sync off'] }),
    {
      ...createPage({ id: 'page-delete-edit', title: 'Laptop 222', lines: [''] }),
      deleted: true,
    },
  );
  assert.deepEqual(deleteVsEdit, {
    fields: ['Text', 'Deleted'],
    local: 'Text: Auto sync off; Deleted: No',
    cloud: 'Text: (empty); Deleted: Yes',
  });
  const identical = summarizePageConflict(
    createPage({ id: 'page-same', title: 'Same', lines: [''] }),
    createPage({ id: 'page-same', title: 'Same', lines: [''] }),
  );
  assert.deepEqual(identical.fields, ['Title', 'Text', 'Deleted']);
  const removed = summarizePageConflict(local, null);
  assert.match(removed.local, /Title: Mobile/);
  assert.equal(removed.cloud, 'Permanently removed from OneDrive.');
  const app = readUiApp();
  assert.match(app, /summarizePageConflict\(page, conflict\.remote/);
  assert.match(app, /pages: localPages/);
  assert.doesNotMatch(app, /session\.listPages\(\)/,
    'session has no listPages; calling it threw into the Title-only fallback');
  assert.match(app, /Deleted: \$\{version\.deleted \? 'Yes' : 'No'\}/,
    'summary fallback must name Text and Deleted, never identical Title only');
  assert.doesNotMatch(app, /conflict-local.*lines\.join/);
});

test('proof page is hidden from the daily library', () => {
  const pages = [
    createPage({ id: 'proof-page', title: 'Synthetic proof page', lines: ['proof'] }),
    createPage({ id: 'page-real', title: 'Real', lines: ['daily'] }),
  ];
  assert.deepEqual(visiblePages(pages).map((page) => page.id), ['page-real']);
});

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

test('PWA shell caches app files only, never provider data', () => {
  const manifest = JSON.parse(readFileSync(new URL('../manifest.webmanifest', import.meta.url), 'utf8'));
  assert.equal(manifest.display, 'standalone');
  assert.equal(manifest.start_url, './');
  const worker = readFileSync(new URL('../service-worker.js', import.meta.url), 'utf8');
  const pkgForCache = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  assert.ok(worker.includes(`pixie-shell-v${pkgForCache.version}`));
  assert.match(worker, /app\/app-version\.mjs/);
  assert.match(worker, /features\/pages\/sync-history\.mjs/);
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  assert.equal(pkg.version, '0.6.41');
  assert.match(worker, /url\.origin !== self\.location\.origin/);
  assert.doesNotMatch(worker, /graph\.microsoft|dropboxapi/);
  const index = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(index, /manifest\.webmanifest/);
  assert.match(index, /id="user-menu-button"/);
  assert.match(index, /aria-label="User and connection status"/);
  assert.match(index, /id="menu-onedrive-status"/);
  assert.match(index, /id="menu-dropbox-status"/);
  assert.match(index, /id="open-settings"/);
  assert.ok(index.indexOf('id="home-view"') < index.indexOf('id="settings-view"'));
  assert.doesNotMatch(index.slice(index.indexOf('id="home-view"'), index.indexOf('id="settings-view"')), /settings-list|diagnostics/);
  const theme = readFileSync(new URL('../theme/pixie-theme.css', import.meta.url), 'utf8');
  assert.match(theme, /--pixie-page-max: 1180px/);
  assert.match(theme, /grid-template-columns: var\(--pixie-settings-rail\) minmax\(0, 1fr\)/);
  assert.match(theme, /@media \(max-width: 700px\)/);
  assert.match(theme, /--pixie-settings-rail: 104px/);
  assert.match(theme, /@media \(min-width: 1000px\)/);
});

test('settings foundation is one normalized persisted model', async () => {
  const { automationDue, normalizeSettings, settingsSections, weeklySnapshotSchedule } = await import('../features/settings/settings-model.mjs');
  assert.deepEqual(normalizeSettings({ deviceName: 'Phone', autoSync: false, syncDebounceSeconds: 99 }), {
    schema: 2, deviceName: 'Phone', autoSync: false, syncDebounceSeconds: 2,
    syncDebounceExplicit: false, mirrorAfterSync: true,
    weeklySnapshot: true, cleanupAfterSnapshot: true, snapshotRetention: true,
  });
  // Schema-1 persisted the old 30s default without a user choice:
  // migrate it to the fast default. An explicitly chosen 30s stays.
  assert.equal(normalizeSettings({ schema: 1, syncDebounceSeconds: 30 }).syncDebounceSeconds, 2);
  assert.equal(normalizeSettings({
    schema: 2, syncDebounceSeconds: 30, syncDebounceExplicit: true,
  }).syncDebounceSeconds, 30);
  assert.equal(normalizeSettings({ schema: 1, syncDebounceSeconds: 15 }).syncDebounceSeconds, 15);
  // Friday 09:00 local schedule with exact catch-up.
  const sunday = new Date(2026, 11, 27, 10, 0, 0); // Sunday local
  const schedule = weeklySnapshotSchedule(sunday);
  assert.equal(schedule.dueAt.getDay(), 5);
  assert.equal(schedule.dueAt.getHours(), 9);
  assert.equal(schedule.nextAt.getTime() - schedule.dueAt.getTime(), 7 * 86_400_000);
  assert.equal(automationDue({ now: sunday, handledFor: null }).due, true);
  assert.equal(automationDue({
    now: sunday, handledFor: schedule.dueAt.toISOString(),
  }).due, false);
  const fridayBefore = new Date(2027, 0, 1, 8, 59, 0);
  assert.equal(weeklySnapshotSchedule(fridayBefore).dueAt.getDate(), 25);
  assert.deepEqual(
    settingsSections({ microsoftSignedIn: true, deviceName: 'Phone', appliedOp: 2 }).map((section) => section.id),
    ['account', 'device', 'onedrive', 'dropbox', 'tags', 'deleted', 'sync', 'automation', 'diagnostics'],
  );
});


test('recent sync history keeps auto push evidence past a manual no-change sync', () => {
  const at = (second) => `2026-12-26T13:26:${String(second).padStart(2, '0')}.000Z`;
  let history = appendSyncHistory([], {
    at: at(1), trigger: 'auto', outcome: 'synced', totalMs: 2100,
    pushed: 1, fetched: 0, held: 0, conflicts: 0,
    ledger: summarizeLedger([
      { reason: 'pages-index', method: 'GET', durationMs: 482, status: 200 },
      { reason: 'device-active-stat', method: 'GET', durationMs: 300, status: 200 },
      { reason: 'page-write-put', method: 'PUT', durationMs: 900, status: 200 },
    ]),
    title: 'must not persist', pageId: 'page-secret',
  });
  history = appendSyncHistory(history, {
    at: at(2), trigger: 'manual', outcome: 'synced', totalMs: 482,
    pushed: 0, fetched: 0, held: 0, conflicts: 0,
    ledger: summarizeLedger([
      { reason: 'pages-index', method: 'GET', durationMs: 481, status: 200 },
    ]),
  });
  // The manual no-change result is newest, but the auto push
  // evidence survives directly under it.
  assert.equal(history.length, 2);
  assert.match(formatSyncHistoryEntry(history[0]), /manual · synced · 482 ms · pushed 0/);
  assert.match(formatSyncHistoryEntry(history[1]), /auto · synced · 2100 ms · pushed 1/);
  assert.match(history[1].ledger, /^3 req: pages-index GET 482ms\/200, device-active-stat/);
  assert.doesNotMatch(JSON.stringify(history), /must not persist|page-secret/);
  // Cap is five, newest first; corrupt persisted entries drop out.
  for (let second = 3; second <= 8; second += 1) {
    history = appendSyncHistory(history, {
      at: at(second), trigger: 'retry', outcome: 'failed', totalMs: 10,
      pushed: 0, fetched: 0, held: 1, conflicts: 0, ledger: '1 req: pages-index GET 10ms/0',
    });
  }
  assert.equal(history.length, 5);
  assert.equal(history[0].at, at(8));
  assert.deepEqual(normalizeSyncHistory([{ trigger: 'bogus' }, null, 'x']), []);
  assert.equal(normalizeSyncHistory('nope').length, 0);
  // Surface wiring: history list lives in Diagnostics, triggers
  // are labelled at every sync entry point.
  const index = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(index, /Recent syncs \(last 5\)/);
  assert.match(index, /id="sync-history"/);
  const app = readUiApp();
  for (const trigger of ['auto', 'manual', 'retry', 'online', 'startup']) {
    assert.match(app, new RegExp(`trigger: '${trigger}'|trigger = 'manual'`));
  }
  assert.match(app, /settings\.autoSync\) \{\s*void syncNow\(\{ trigger: 'startup' \}\);/s,
    'startup sync is named startup and suppressed when Auto sync is off');
  assert.match(app, /Auto sync off means manual only/);
  assert.doesNotMatch(app, /settings\.autoSync \|\| pending/,
    'returning online must not upload pending work when Auto sync is off');
  assert.match(app, /syncHistory,/);
  assert.match(app, /normalizeSyncHistory\(saved\.syncHistory\)/);
});

test('warm no-change session Pull touches only the scoped pages index', async () => {
  const base = createMemoryStore();
  base.ensureLayout = async () => ({ folders: [] });
  const phone = createSyncSession({ store: base, deviceId: 'device-phone', deviceName: () => 'Phone' });
  const page = phone.createLocalPage({ id: 'page-warm', title: 'Warm', lines: ['same'] });
  await phone.pushPage(page);

  const counts = { listEntries: [], list: [], read: [], write: [] };
  const counted = {
    ...base,
    ensureLayout: base.ensureLayout,
    listEntries: async (prefix) => { counts.listEntries.push(prefix); return base.listEntries(prefix); },
    list: async (prefix) => { counts.list.push(prefix); return base.list(prefix); },
    read: async (path) => { counts.read.push(path); return base.read(path); },
    write: async (...args) => { counts.write.push(args[0]); return base.write(...args); },
  };
  const laptop = createSyncSession({ store: counted, deviceId: 'device-laptop', deviceName: () => 'Laptop' });
  await laptop.pull();
  counts.listEntries.length = 0;
  counts.list.length = 0;
  counts.read.length = 0;
  counts.write.length = 0;

  const warm = await laptop.pull();
  assert.deepEqual(counts.listEntries, ['pages/']);
  assert.deepEqual(counts.list, []);
  assert.deepEqual(counts.read, []);
  assert.deepEqual(counts.write, []);
  assert.equal(warm.metrics.fetched, 0);
  assert.equal(typeof warm.timings.indexMs, 'number');
  assert.equal(typeof warm.timings.watermarkMs, 'number');
});

test('presence heartbeat preserves device name and skips redundant writes', async () => {
  const { createLifecycle } = await import('../core/lifecycle.mjs');
  const base = createMemoryStore();
  let writes = 0;
  const store = { ...base, write: async (...args) => { writes += 1; return base.write(...args); } };
  let clock = '2026-12-26T11:00:00.000Z';
  const lifecycle = createLifecycle({ store, now: () => clock, presenceHeartbeatMs: 300000 });
  const first = await lifecycle.upsertPresence({
    deviceId: 'device-mobile', name: 'Mobile', appliedOp: 2, lastSyncAt: clock,
  });
  clock = '2026-12-26T11:01:00.000Z';
  const heartbeat = await lifecycle.upsertPresence({
    deviceId: 'device-mobile', name: '', appliedOp: 2, lastSyncAt: clock,
  });
  assert.equal(heartbeat.name, 'Mobile');
  assert.equal(heartbeat.rev, first.rev);
  assert.equal(writes, 1);
  clock = '2026-12-26T11:06:00.000Z';
  const refreshed = await lifecycle.upsertPresence({
    deviceId: 'device-mobile', name: 'Unnamed device', appliedOp: 2, lastSyncAt: clock,
  });
  assert.equal(refreshed.name, 'Mobile');
  assert.equal(writes, 2);
});

test('operation watermark uses sequence and trash names without snapshot contents', async () => {
  const { createLifecycle } = await import('../core/lifecycle.mjs');
  const base = createMemoryStore();
  await base.write('trash/sequence.json', JSON.stringify({ schema: 1, nextSeq: 3 }) + '\n', null);
  await base.write('backups/proof-snapshot-through-2-test.json', JSON.stringify({
    schema: 1, kind: 'proof-snapshot', throughSeq: 2,
  }) + '\n', null);
  const listed = [];
  const store = {
    ...base,
    list: async (prefix) => { listed.push(prefix); return base.list(prefix); },
    listEntries: async (prefix) => { listed.push(prefix); return base.listEntries(prefix); },
  };
  assert.equal(await createLifecycle({ store }).readOperationWatermark(), 2);
  assert.deepEqual(listed, ['trash/']);
});


test('brand-new local page is pending upload, never held, and status clears after Push', async () => {
  const store = createMemoryStore();
  store.ensureLayout = async () => ({ folders: [] });
  const laptop = createSyncSession({ store, deviceId: 'device-laptop', deviceName: () => 'Home PC' });
  const page = laptop.createLocalPage({ id: 'page-pc', title: 'PC Page', lines: ['My First PC Line'] });
  const result = await laptop.syncAll();
  assert.deepEqual(result.pull.held, []);
  assert.deepEqual(result.held, []);
  assert.equal(result.pushed, 1);
  assert.equal(result.conflicts.length, 0);
  assert.deepEqual(laptop.reviewState(), {
    conflicts: [], held: [], dirty: [], relationIssues: [], pendingOps: [],
    deferredWatermarkCheck: false,
    tagHeld: [], tagUnknownIds: [], tagConflicts: [],
  });
  const status = deriveSyncStatus({ selectedId: page.id });
  assert.equal(status.pill, 'Synced');
  assert.equal(status.notice, 'Synced with OneDrive.');
  // Diagnostics account for the whole total.
  assert.equal(
    result.timings.pullMs + result.timings.activeWaitMs + (result.timings.tagRefreshMs ?? 0)
      + result.timings.pushMs + result.timings.otherMs,
    result.timings.totalMs,
  );
  assert.equal(typeof result.pushes[0].timings.writeMs, 'number');
});

test('genuinely held page is named with a review action, then clears on merge Push', async () => {
  const store = createMemoryStore();
  store.ensureLayout = async () => ({ folders: [] });
  const phone = createSyncSession({ store, deviceId: 'device-phone', deviceName: () => 'Phone' });
  const laptop = createSyncSession({ store, deviceId: 'device-laptop', deviceName: () => 'Laptop' });
  const base = phone.createLocalPage({ id: 'page-held', title: 'Held Page', lines: ['base', 'tail'] });
  await phone.pushPage(base);
  await laptop.pull();
  laptop.setLocal({ ...base, lines: ['base', 'laptop tail'] });
  await phone.pushPage({ ...base, lines: ['phone head', 'tail'] });
  const pulled = await laptop.pull();
  assert.deepEqual(pulled.held, ['page-held']);
  const heldStatus = deriveSyncStatus({
    held: [{ id: 'page-held', title: 'Held Page' }], selectedId: 'page-held',
  });
  assert.equal(heldStatus.pill, 'Cloud changed — review needed');
  assert.match(heldStatus.notice, /Held Page/);
  assert.match(heldStatus.notice, /Push page to review and merge/);
  const pushed = await laptop.pushPage(laptop.getLocal('page-held'));
  assert.equal(pushed.status, 'merged');
  assert.deepEqual(laptop.reviewState().held, []);
  assert.equal(deriveSyncStatus({ selectedId: 'page-held' }).pill, 'Synced');
});

test('status derivation never contradicts: conflict beats held beats dirty', () => {
  const conflict = deriveSyncStatus({
    conflicts: [{ id: 'a', title: 'A' }], held: [{ id: 'b', title: 'B' }],
    dirty: [{ id: 'c', title: 'C' }], selectedId: 'c',
  });
  assert.equal(conflict.kind, 'conflict');
  assert.match(conflict.notice, /“A”/);
  const dirty = deriveSyncStatus({ dirty: [{ id: 'c', title: 'C' }], selectedId: 'x' });
  assert.match(dirty.notice, /“C” saved on this device/);
});

test('warm no-change syncAll is one scoped index request and pushes nothing', async () => {
  const base = createMemoryStore();
  base.ensureLayout = async () => ({ folders: [] });
  const phone = createSyncSession({ store: base, deviceId: 'device-phone', deviceName: () => 'Phone' });
  await phone.pushPage(phone.createLocalPage({ id: 'page-warm2', title: 'Warm', lines: ['same'] }));
  const counts = { listEntries: [], read: [], write: [], stat: [] };
  const counted = {
    ...base,
    ensureLayout: base.ensureLayout,
    listEntries: async (prefix) => { counts.listEntries.push(prefix); return base.listEntries(prefix); },
    read: async (path) => { counts.read.push(path); return base.read(path); },
    write: async (...args) => { counts.write.push(args[0]); return base.write(...args); },
    stat: async (path) => { counts.stat.push(path); return base.stat(path); },
  };
  const laptop = createSyncSession({ store: counted, deviceId: 'device-laptop', deviceName: () => 'Laptop' });
  await laptop.syncAll();
  counts.listEntries.length = 0; counts.read.length = 0;
  counts.write.length = 0; counts.stat.length = 0;
  const warm = await laptop.syncAll();
  assert.deepEqual(counts.listEntries, ['pages/']);
  assert.deepEqual(counts.read, []);
  assert.deepEqual(counts.write, []);
  assert.deepEqual(counts.stat, []);
  assert.equal(warm.pushed, 0);
  assert.equal(warm.pull.metrics.fetched, 0);
});

test('small-edit syncAll request budget: index + active stat + one write, nothing else', async () => {
  const base = createMemoryStore();
  base.ensureLayout = async () => ({ folders: [] });
  const counts = { listEntries: [], read: [], write: [], stat: [] };
  const counted = {
    ...base,
    ensureLayout: base.ensureLayout,
    listEntries: async (prefix) => { counts.listEntries.push(prefix); return base.listEntries(prefix); },
    read: async (path) => { counts.read.push(path); return base.read(path); },
    write: async (...args) => { counts.write.push(args[0]); return base.write(...args); },
    stat: async (path) => { counts.stat.push(path); return base.stat(path); },
  };
  const laptop = createSyncSession({ store: counted, deviceId: 'device-laptop', deviceName: () => 'Laptop' });
  const page = laptop.createLocalPage({ id: 'page-small', title: 'Small', lines: ['one'] });
  await laptop.syncAll();
  counts.listEntries.length = 0; counts.read.length = 0;
  counts.write.length = 0; counts.stat.length = 0;
  laptop.setLocal({ ...page, lines: ['two'] });
  const result = await laptop.syncAll();
  assert.equal(result.pushed, 1);
  assert.equal(result.pushes[0].reviewReason, 'pull-index-reused');
  // Strict budget (Graph mapping: listEntries=1 children request,
  // stat=1 children request, write=1 conditional PUT): total 3.
  assert.deepEqual(counts.listEntries, ['pages/'], 'one scoped index request');
  assert.deepEqual(counts.stat, ['devices/device-laptop.json'], 'one fresh active stat, overlapped with Pull');
  assert.deepEqual(counts.write, ['pages/page-small.json'], 'one conditional write, no finish/heartbeat write');
  assert.deepEqual(counts.read, [], 'no review read, no presence read, no read-back');
});

test('writer landing after Pull index: conditional write mismatch re-reviews and merges or conflicts', async () => {
  const store = createMemoryStore();
  store.ensureLayout = async () => ({ folders: [] });
  const phone = createSyncSession({ store, deviceId: 'device-phone', deviceName: () => 'Phone' });
  const laptop = createSyncSession({ store, deviceId: 'device-laptop', deviceName: () => 'Laptop' });
  const base = phone.createLocalPage({ id: 'page-race', title: 'Race', lines: ['head', 'tail'] });
  await phone.pushPage(base);
  await laptop.pull();
  laptop.setLocal({ ...base, lines: ['head', 'laptop tail'] });
  // Phone lands after laptop's Pull index was taken.
  await phone.pushPage({ ...base, lines: ['phone head', 'tail'] });
  const merged = await laptop.pushPage(laptop.getLocal('page-race'));
  assert.equal(merged.status, 'merged');
  assert.deepEqual(merged.page.lines, ['phone head', 'laptop tail']);
  // Same-line race after index reuse surfaces a conflict, never overwrites.
  await laptop.pull();
  laptop.setLocal({ ...merged.page, lines: ['laptop head', 'laptop tail'] });
  await phone.pull();
  await phone.pushPage({ ...merged.page, lines: ['phone head 2', 'laptop tail'] });
  const conflict = await laptop.pushPage(laptop.getLocal('page-race'));
  assert.equal(conflict.status, 'conflict');
  assert.equal(conflict.remote.lines[0], 'phone head 2');
});

test('deactivated device is blocked by the fresh active stat before upload', async () => {
  const store = createMemoryStore();
  store.ensureLayout = async () => ({ folders: [] });
  const laptop = createSyncSession({ store, deviceId: 'device-laptop', deviceName: () => 'Laptop' });
  const page = laptop.createLocalPage({ id: 'page-deact', title: 'D', lines: ['one'] });
  await laptop.syncAll();
  await createLifecycle({ store }).setDeviceActive('device-laptop', false);
  laptop.setLocal({ ...page, lines: ['two'] });
  await assert.rejects(laptop.syncAll(), /deactivated/);
  const cloud = await store.read('pages/page-deact.json');
  assert.match(cloud.text, /one/, 'deactivated edit never uploaded');
  assert.equal(laptop.getLocal('page-deact').lines[0], 'two', 'local edit preserved');
  const pathsBefore = store.paths();
  laptop.setLocal({ ...laptop.getLocal('page-deact'), deleted: true });
  await assert.rejects(laptop.pushPage(laptop.getLocal('page-deact')), /deactivated/);
  assert.deepEqual(store.paths(), pathsBefore,
    'deactivated delete writes no page, sequence allocation, or operation record');
});


test('activity status distinguishes syncing, retrying, offline, and failed', () => {
  const dirty = [{ id: 'a', title: 'A' }];
  assert.equal(deriveSyncStatus({ dirty, activity: { kind: 'syncing', background: true } }).pill,
    'Syncing in background…');
  const retrying = deriveSyncStatus({ dirty, activity: { kind: 'retrying', retryInSeconds: 4.2 } });
  assert.equal(retrying.pill, 'Sync failed — retrying in 5s');
  assert.match(retrying.notice, /automatic retry in 5s/);
  assert.match(retrying.notice, /preserved on this device: A/);
  assert.equal(deriveSyncStatus({ dirty, activity: { kind: 'offline' } }).kind, 'offline');
  assert.equal(deriveSyncStatus({ dirty, activity: { kind: 'failed' } }).pill,
    'Sync failed — saved on this device');
});

test('conflict/held work never reschedules auto-sync or flickers status', () => {
  assert.deepEqual(autoSyncableDirtyIds({
    dirty: ['conflict-page', 'held-page', 'ordinary-page'],
    conflicts: ['conflict-page'], held: ['held-page'],
  }), ['ordinary-page']);
  assert.equal(shouldScheduleAutoSync({
    dirty: ['conflict-page'], conflicts: ['conflict-page'], held: [],
  }), false, 'live 18:59 auto syncs fetched/conflicted every few seconds');
  assert.equal(shouldScheduleAutoSync({
    dirty: ['held-page'], conflicts: [], held: ['held-page'],
  }), false);
  assert.equal(shouldScheduleAutoSync({
    dirty: [], conflicts: [], held: [], pendingOps: [{ pageId: 'x' }],
  }), false, 'pending operation must not spin at edit debounce');
  assert.equal(shouldScheduleAutoSync({
    dirty: ['ordinary-page'], conflicts: [], held: [],
  }), true);
});

test('every sync attempt settles; stale syncing cannot mask terminal state', () => {
  assert.equal(settleSyncActivity({ kind: 'syncing', background: true }), null);
  assert.deepEqual(settleSyncActivity({ kind: 'retrying', retryInSeconds: 5 }),
    { kind: 'retrying', retryInSeconds: 5 });
  assert.deepEqual(settleSyncActivity({ kind: 'failed' }), { kind: 'failed' });
  assert.equal(deriveSyncStatus({
    selectedId: 'page-a', activity: settleSyncActivity({ kind: 'syncing' }),
  }).pill, 'Synced');
  assert.equal(deriveSyncStatus({
    conflicts: [{ id: 'page-a', title: 'A' }],
    activity: settleSyncActivity({ kind: 'syncing' }),
  }).kind, 'conflict');
});

test('mobile render is signature-stable and operations are single-flight', () => {
  const ui = readUiApp();
  const theme = readFileSync(new URL('../theme/pixie-theme.css', import.meta.url), 'utf8');
  for (const signature of [
    'settingsTabsSignature', 'syncHistorySignature',
  ]) assert.match(ui, new RegExp(signature));
  assert.match(ui, /queuedResolvePage = page/);
  assert.match(ui, /queuedSyncTrigger = trigger/);
  assert.match(ui, /activeOperationGeneration/);
  assert.match(ui, /generation !== activeOperationGeneration/);
  assert.match(ui, /scheduleRetry\(error, \(\) => resolve\(page\)\)/);
  assert.match(ui, /const RETRY_DELAYS_SECONDS = \[5, 15, 30, 60\]/);
  assert.doesNotMatch(ui, /session\.reviewState\(\)\.pendingOps\?\.length\) \{/);
  assert.match(theme, /--pixie-font-size-input: 16px/);
  assert.match(theme, /text-size-adjust: 100%/);
  assert.match(theme, /min-height: 100svh/);
  assert.match(theme, /font-size: var\(--pixie-font-size-input\)/);
  assert.match(ui, /function renderViewChrome/);
  assert.match(ui, /el\['user-menu-button'\]\.disabled = false/);
  assert.match(ui, /el\['open-settings'\]\.disabled = false/);
  assert.match(ui, /userMenuOpen = !userMenuOpen;\s+renderViewChrome\(\);/);
  assert.match(ui, /activeView = 'settings';\s+userMenuOpen = false;[\s\S]*?renderSettings\(\);/);
  assert.match(theme, /--pixie-z-menu/);
});

test('resolution adopts identical landed choice instead of a second conflict', async () => {
  const store = createMemoryStore();
  store.ensureLayout = async () => ({ folders: [] });
  const phone = createSyncSession({ store, deviceId: 'device-phone', deviceName: () => 'Phone' });
  const laptop = createSyncSession({ store, deviceId: 'device-laptop', deviceName: () => 'Laptop' });
  const base = phone.createLocalPage({ id: 'page-resolve-lost', title: 'Base', lines: ['base'] });
  await phone.pushPage(base);
  await laptop.pull();
  await laptop.pushPage({ ...base, title: 'Laptop' });
  const conflict = await phone.pushPage({ ...base, title: 'Mobile' });
  assert.equal(conflict.status, 'conflict');
  const chosen = { ...base, title: 'Mobile' };
  const current = await store.read('pages/page-resolve-lost.json');
  await store.write('pages/page-resolve-lost.json', serializePage(chosen), current.rev);
  const resolved = await phone.resolvePage(chosen);
  assert.equal(resolved.status, 'synced');
  assert.equal(phone.conflictFor(base.id), null);
  assert.equal(phone.getLocal(base.id).title, 'Mobile');
});

test('both explicit conflict choices clear conflict and settle local state', async () => {
  for (const choice of ['mine', 'cloud']) {
    const store = createMemoryStore();
    store.ensureLayout = async () => ({ folders: [] });
    const laptop = createSyncSession({ store, deviceId: 'device-laptop', deviceName: () => 'Laptop' });
    const mobile = createSyncSession({ store, deviceId: 'device-mobile', deviceName: () => 'Mobile' });
    const base = laptop.createLocalPage({ id: `page-${choice}`, title: 'Title', lines: [''] });
    await laptop.pushPage(base);
    await mobile.pull();
    laptop.setLocal({ ...base, title: 'Laptop' });
    await mobile.pushPage({ ...base, title: 'Mobile' });
    const synced = await laptop.syncAll();
    assert.equal(synced.conflicts.length, 1, choice);
    const conflict = laptop.conflictFor(base.id);
    const chosen = choice === 'mine' ? laptop.getLocal(base.id) : conflict.remote;
    const resolved = await laptop.resolvePage(chosen);
    assert.equal(resolved.status, 'synced', choice);
    assert.equal(laptop.conflictFor(base.id), null, choice);
    assert.equal(laptop.getLocal(base.id).title, choice === 'mine' ? 'Laptop' : 'Mobile');
    assert.deepEqual(laptop.reviewState().conflicts, [], choice);
    assert.deepEqual(laptop.reviewState().dirty, [], choice);
    assert.equal(deriveSyncStatus({
      selectedId: base.id,
      activity: settleSyncActivity({ kind: 'syncing' }),
    }).pill, 'Synced', choice);
  }
});

test('cross-tab operation lock coalesces auto work and queues explicit work', async () => {
  let held = false;
  const waiters = [];
  const locks = {
    request: async (name, options, callback) => {
      assert.equal(name, 'pixie.sync-operation');
      if (held && options.ifAvailable) return callback(null);
      if (held) await new Promise((resolve) => waiters.push(resolve));
      held = true;
      try { return await callback({ name }); } finally {
        held = false;
        waiters.shift()?.();
      }
    },
  };
  const lock = createOperationLock(locks);
  let release;
  const first = lock.run(() => new Promise((resolve) => { release = resolve; }));
  await Promise.resolve();
  assert.deepEqual(await lock.run(async () => 'duplicate', { coalesce: true }),
    { status: 'coalesced', value: null });
  const explicit = lock.run(async () => 'resolution');
  release('auto');
  assert.deepEqual(await first, { status: 'ran', value: 'auto' });
  assert.deepEqual(await explicit, { status: 'ran', value: 'resolution' });
  assert.deepEqual(await createOperationLock(null).run(async () => 'fallback'),
    { status: 'ran', value: 'fallback' });
});

test('network failure at index, stat, or PUT keeps ledger, phase, and local edit', async () => {
  for (const failAt of ['pages-index', 'device-active-stat', 'page-write-put']) {
    const base = createMemoryStore();
    base.ensureLayout = async () => ({ folders: [] });
    let failing = false;
    const ledger = [];
    const networkError = (reason) => {
      ledger.push({
        seq: ledger.length + 1, method: reason === 'page-write-put' ? 'PUT' : 'GET',
        reason, phase: reason, status: 0, durationMs: 10,
        attempt: 3, outcome: 'network-error',
      });
      return Object.assign(
        new Error('Failed to fetch'), { status: 0, code: 'network', reason, retryable: true },
      );
    };
    const store = {
      ...base,
      ensureLayout: base.ensureLayout,
      listEntries: async (...args) => {
        if (failing && failAt === 'pages-index') throw networkError(failAt);
        return base.listEntries(...args);
      },
      stat: async (...args) => {
        if (failing && failAt === 'device-active-stat') throw networkError(failAt);
        return base.stat(...args);
      },
      write: async (...args) => {
        if (failing && failAt === 'page-write-put' && args[0].startsWith('pages/')) {
          throw networkError(failAt);
        }
        return base.write(...args);
      },
      stats: () => ({
        graph: {
          requests: ledger.length, durationMs: ledger.length * 10, authMs: 0,
          ledger: ledger.map((entry) => ({ ...entry })),
        },
      }),
    };
    const laptop = createSyncSession({
      store, deviceId: 'device-laptop', deviceName: () => 'Home PC',
    });
    const page = laptop.createLocalPage({ id: `page-${failAt}`, title: 'PC Page', lines: ['one'] });
    await laptop.syncAll();
    laptop.setLocal({ ...page, lines: ['two'] });
    failing = true;
    await assert.rejects(laptop.syncAll(), (error) => {
      assert.equal(error.syncDiagnostics.failedPhase, failAt);
      assert.equal(error.syncDiagnostics.failedRequest.reason, failAt);
      assert.equal(error.syncDiagnostics.failedRequest.status, 0);
      assert.deepEqual(error.syncDiagnostics.dirty, [page.id]);
      return true;
    });
    assert.equal(laptop.getLocal(page.id).lines[0], 'two', 'local edit preserved');
    failing = false;
    const resumed = await laptop.syncAll();
    assert.equal(resumed.pushed, 1, 'sync resumes after network returns');
    assert.deepEqual(laptop.reviewState().dirty, []);
  }
});


test('settings tabs, version, and explicit app update survive mixed shell', () => {
  const ui = readUiApp();
  const index = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const theme = readFileSync(new URL('../theme/pixie-theme.css', import.meta.url), 'utf8');
  const worker = readFileSync(new URL('../service-worker.js', import.meta.url), 'utf8');
  // Laptop rail and mobile rail both keep tabs left, content right.
  assert.match(theme, /--pixie-settings-rail: 248px/);
  assert.match(theme, /@media \(max-width: 700px\)[\s\S]*?--pixie-settings-rail: 104px/);
  assert.match(theme, /\.settings-shell \{[\s\S]*?grid-template-columns: var\(--pixie-settings-rail\) minmax\(0, 1fr\)/);
  // Opening Settings rebuilds tabs if the rail is empty/mismatched,
  // even during sync/conflict; navigation stays enabled.
  assert.match(ui, /childElementCount !== sections\.length/);
  assert.match(ui, /el\['open-settings'\]\.disabled = false/);
  assert.match(ui, /el\['update-app'\]\.disabled = false/);
  // Current version is visible in the user menu and Settings.
  assert.match(index, /id="menu-app-version"/);
  assert.match(index, /id="settings-app-version"/);
  assert.match(index, /id="update-app"[^>]*>Check for updates</);
  assert.match(index, /id="update-status"/);
  assert.match(ui, /Version \$\{APP_VERSION\}/);
  // Update flow: check, activate waiting worker, reload once,
  // persist local state first, never clear user data.
  assert.match(ui, /registration\.update\(\)|swRegistration\.update\(\)/);
  assert.match(ui, /SKIP_WAITING/);
  assert.match(ui, /controllerchange/);
  assert.match(ui, /updateViaCache: 'none'/);
  assert.match(ui, /pixie-update-check/);
  assert.match(ui, /Server still serves Version/);
  assert.doesNotMatch(ui, /is current\. Reloading/);
  assert.match(worker, /pixie-update-check/);
  assert.match(ui, /pixie\.update-reload/);
  assert.doesNotMatch(ui, /localStorage\.clear|caches\.delete/);
  // Shell installs atomically and never mixes newer modules into
  // an older version cache.
  assert.match(worker, /cache: 'reload'/);
  assert.doesNotMatch(worker, /cache\.put/);
  assert.match(worker, /SKIP_WAITING/);
  // Restore is fault-isolated with a one-time raw backup.
  assert.match(ui, /APP_KEY\}\.backup/);
  assert.match(ui, /restoreFailed = true/);
});

test('conflict summary tolerates null relations and never blanks', () => {
  const summary = summarizePageConflict(
    { title: 'Laptop', lines: [''], tags: null, links: null },
    { title: 'Mobile', lines: [''], tags: null, links: null },
    { pages: [null], tags: [null] },
  );
  assert.match(summary.local, /Title: Laptop/);
  assert.match(summary.cloud, /Title: Mobile/);
});

test('snapshot and cleanup report visibly in their own panel with ledger history', async () => {
  const { readFile } = await import('node:fs/promises');
  const [app, index] = await Promise.all([
    Promise.resolve(readUiApp()),
    readFile(new URL('../index.html', import.meta.url), 'utf8'),
  ]);
  assert.match(index, /id="snapshot-status"/, 'OneDrive panel owns a visible snapshot/cleanup status line');
  assert.match(app, /Snapshot queued|queued: it will run/);
  assert.match(app, /running…/, 'explicit running state');
  assert.match(app, /read back from OneDrive/, 'success names cloud readback and coverage');
  assert.match(app, /operation, writes, reads/, 'snapshot/cleanup record Recent history with counts');
  assert.match(app, /lifecycleAction\('Snapshot', 'snapshot'/);
  assert.match(app, /lifecycleAction\('Cleanup', 'cleanup'/);
  assert.doesNotMatch(app, /Snapshot created and hash-verified/,
    'no success text written only to the hidden Device panel');
});

test('dirty pushes run bounded-parallel, parents first, children held on parent conflict', async () => {
  const store = createMemoryStore();
  store.ensureLayout = async () => ({ folders: [] });
  const session = createSyncSession({ store, deviceId: 'device-parallel', deviceName: () => 'Parallel' });
  const parent = session.createLocalPage({ id: 'page-parent-parallel', lines: ['parent'] });
  const child = session.createLocalPage({ id: 'page-child-parallel', parentId: parent.id, lines: ['child'] });
  for (let index = 0; index < 6; index += 1) {
    session.createLocalPage({ id: `page-parallel-${index}`, lines: [`line ${index}`] });
  }
  const originalWrite = store.write.bind(store);
  let active = 0;
  let maxActive = 0;
  const started = [];
  store.write = async (path, text, rev, options) => {
    if (path.startsWith('pages/')) {
      active += 1; maxActive = Math.max(maxActive, active); started.push(path);
      await new Promise((resolve) => setTimeout(resolve, 15));
      active -= 1;
    }
    return originalWrite(path, text, rev, options);
  };
  const results = await session.pushDirty();
  assert.equal(results.every((result) => result.status === 'synced'), true);
  assert.ok(maxActive > 1 && maxActive <= 4, `bounded parallelism, saw ${maxActive}`);
  assert.ok(started.indexOf(`pages/${parent.id}.json`) < started.indexOf(`pages/${child.id}.json`));

  const conflictStore = createMemoryStore();
  conflictStore.ensureLayout = async () => ({ folders: [] });
  const writer = createSyncSession({ store: conflictStore, deviceId: 'device-writer', deviceName: () => 'Writer' });
  const reader = createSyncSession({ store: conflictStore, deviceId: 'device-reader', deviceName: () => 'Reader' });
  const base = writer.createLocalPage({ id: 'page-parent-conflict', lines: ['base'] });
  await writer.pushPage(base);
  await reader.pull();
  await writer.pushPage({ ...base, lines: ['cloud'] });
  reader.setLocal({ ...base, lines: ['local'] });
  reader.createLocalPage({ id: 'page-child-held', parentId: base.id, lines: ['child'] });
  const held = await reader.pushDirty();
  assert.equal(held.find((result) => result.page?.id === base.id || result.local?.id === base.id).status, 'conflict');
  assert.equal(held.find((result) => result.page?.id === 'page-child-held').status, 'held');
  assert.equal(await conflictStore.read('pages/page-child-held.json'), null);
});

test('automation future handled marker does not suppress this or later weeks', async () => {
  const { automationDue, automationTimerDelay } = await import(
    '../features/settings/settings-model.mjs');
  // Friday 2026-12-25 10:00 local; due that morning 09:00.
  const friday = new Date(2026, 11, 25, 10, 0, 0);
  const dueAt = automationDue({ now: friday }).dueAt;
  const nextFriday = new Date(2027, 0, 1, 10, 0, 0);
  const nextDueAt = automationDue({ now: nextFriday }).dueAt;
  // Marker pointing at next week, recorded this week (fast clock):
  // this week is still due, and next week is not suppressed.
  assert.equal(automationDue({
    now: friday, handledFor: nextDueAt, handledRecordedAt: friday.toISOString(),
  }).due, true);
  assert.equal(automationDue({
    now: nextFriday, handledFor: nextDueAt, handledRecordedAt: friday.toISOString(),
  }).due, true);
  // Legit marker for this week suppresses only this week.
  assert.equal(automationDue({
    now: friday, handledFor: dueAt, handledRecordedAt: friday.toISOString(),
  }).due, false);
  assert.equal(automationDue({
    now: nextFriday, handledFor: dueAt, handledRecordedAt: friday.toISOString(),
  }).due, true);
  // Idle retry delay: throttled due run wakes at throttle expiry.
  const now = friday.getTime();
  assert.equal(automationTimerDelay({
    now, handledFor: null, lastAttemptAt: now - 60_000,
  }), 4 * 60 * 1000);
  assert.equal(automationTimerDelay({ now, handledFor: null, lastAttemptAt: 0 }), 5_000);
  assert.equal(automationTimerDelay({ now, handledFor: null, queued: true }), null);
});

test('automation queued behind sync records handled marker on settle; blocked retries idle', async () => {
  const { createAutomationController } = await import(
    '../features/settings/automation-controller.mjs');
  let state = { handledFor: null, handledRecordedAt: null, lastRunAt: null, lastStatus: '' };
  const timers = [];
  let queuedSettle = null;
  let outcome = { status: 'completed' };
  const controller = createAutomationController({
    isEnabled: () => true,
    isSignedIn: () => true,
    isOnline: () => true,
    getState: () => state,
    setState: (next) => { state = next; },
    describeResult: (result) => `status ${result.status}`,
    execute: async () => outcome,
    // Simulates lifecycleAction queueing behind an in-flight sync:
    // returns null now, settles later through onSettled.
    runLifecycle: async (action, { onSettled }) => {
      queuedSettle = async () => onSettled(await action(), null);
      return null;
    },
    now: () => new Date(2026, 11, 25, 10, 0, 0).getTime(),
    setTimer: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
    clearTimer: () => {},
  });
  const running = controller.run();
  assert.equal(state.handledFor, null, 'not handled while queued');
  assert.ok(controller.queuedFor(), 'queued run is tracked');
  await running;
  await queuedSettle();
  assert.ok(state.handledFor, 'handled marker recorded when queued run settled');
  assert.ok(state.handledRecordedAt);
  assert.equal(controller.queuedFor(), null);

  // Blocked run stays due and schedules the idle retry timer.
  state = { handledFor: null, handledRecordedAt: null, lastRunAt: null, lastStatus: '' };
  outcome = { status: 'partial' };
  const blocked = createAutomationController({
    isEnabled: () => true,
    isSignedIn: () => true,
    isOnline: () => true,
    getState: () => state,
    setState: (next) => { state = next; },
    describeResult: (result) => `status ${result.status}`,
    execute: async () => outcome,
    runLifecycle: async (action, { onSettled }) => {
      const result = await action();
      onSettled(result, null);
      return result;
    },
    now: () => new Date(2026, 11, 25, 10, 0, 0).getTime(),
    setTimer: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
    clearTimer: () => {},
  });
  await blocked.run();
  assert.equal(state.handledFor, null, 'blocked cleanup is not handled');
  assert.equal(timers.at(-1).ms, 5 * 60 * 1000, 'idle retry wakes at throttle expiry');
});

test('background ack/tag cannot escape the injected guard', async () => {
  const store = createMemoryStore();
  store.ensureLayout = async () => ({ folders: [] });
  let guardCalls = 0;
  const blocked = createSyncSession({
    store, deviceId: 'device-guard', deviceName: () => 'Guard',
    backgroundGuard: async () => {
      guardCalls += 1;
      throw Object.assign(new Error('quarantined'), { code: 'account-quarantined' });
    },
    backgroundRetryMs: 1,
  });
  const page = blocked.createLocalPage({ id: 'page-guard', lines: ['one'] });
  await blocked.syncAll();
  blocked.setLocal({ ...page, deleted: true });
  const deleted = await blocked.syncAll();
  assert.equal(deleted.postPushWatermark.scheduled, true);
  const ack = await blocked.whenAcknowledged();
  assert.equal(ack.blocked, true, 'ack stopped at the account gate');
  assert.ok(guardCalls >= 1);
  assert.equal(blocked.status().deferredWatermarkCheck, true, 'debt kept, not acked');
  assert.equal(blocked.engine, undefined, 'raw engine does not leak');
  assert.equal(blocked.lifecycle, undefined, 'raw lifecycle does not leak');
});

test('layer rule: UI imports Features only, Pages does not import Tags', () => {
  const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
  for (const file of ['../ui/app.mjs', '../app/sign-in.mjs', '../app/redirect.mjs', '../app/dropbox-redirect.mjs']) {
    const source = read(file);
    assert.doesNotMatch(source, /from '\.\.\/(core|data)\//, `${file} must not import core/data`);
  }
  const pages = read('../features/pages/sync-session.mjs');
  assert.doesNotMatch(pages, /from '\.\.\/tags\//, 'Pages must not import Tags');
  assert.match(pages, /createTagSession/, 'tag factory is injected');
  const registry = read('../app/registry.mjs');
  assert.match(registry, /createUiDependencies/);
  assert.match(registry, /createAppComposition/);
});

test('background tag refresh stops at the guard and keeps pending unknown', async () => {
  const store = createMemoryStore();
  store.ensureLayout = async () => ({ folders: [] });
  const writer = createSyncSession({
    store, deviceId: 'device-tag-writer', deviceName: () => 'Writer',
  });
  const page = writer.createLocalPage({
    id: 'page-tag-guard', lines: ['one'], tags: ['tag-unknown-guard'],
  });
  await writer.syncAll();
  const reader = createSyncSession({
    store, deviceId: 'device-tag-reader', deviceName: () => 'Reader',
    backgroundGuard: async () => {
      throw Object.assign(new Error('quarantined'), { code: 'account-quarantined' });
    },
    backgroundRetryMs: 1,
  });
  const synced = await reader.syncAll();
  assert.equal(synced.tagRefreshScheduled, true);
  const refreshed = await reader.whenTagsRefreshed();
  assert.equal(refreshed.blocked, true);
  assert.deepEqual(reader.tags.pendingUnknownIds(), ['tag-unknown-guard'],
    'unknown definition stays pending for a later foreground sync');
  assert.deepEqual(reader.getLocal(page.id).tags, ['tag-unknown-guard'],
    'assignment preserved while refresh is paused');
});

test('deleted pages model lists deleted only and explains final-delete guards', async () => {
  const { deletedPageRows, describeFinalDelete } = await import('../features/pages/deleted-pages-model.mjs');
  const rows = deletedPageRows([
    { id: 'a', title: 'Alive', lines: [], deleted: false },
    { id: 'b', title: 'Gone', lines: [], deleted: true, date: '2027-01-07' },
    { id: 'proof-page', title: 'Proof', lines: [], deleted: true },
  ]);
  assert.deepEqual(rows, [{ id: 'b', title: 'Gone', date: '2027-01-07' }]);
  assert.deepEqual(deletedPageRows([{ id: 'b', title: 'Gone', lines: [], deleted: true }], ['b']), []);
  assert.match(describeFinalDelete(
    { status: 'blocked', removedPageIds: [], failures: [], blockers: { snapshotMissing: true, snapshotSeq: 1, latestSeq: 2, lagging: [{ name: 'Phone', appliedOp: 1, latestSeq: 2 }] } },
    { id: 'b', title: 'Gone' },
  ), /blocked safely.*no snapshot covers operation #2.*Phone has applied op 1 of 2.*stays restorable/);
  assert.match(describeFinalDelete(
    { status: 'cleaned', removedPageIds: ['b'], failures: [], blockers: {} },
    { id: 'b', title: 'Gone' },
  ), /deleted permanently/);
  assert.match(describeFinalDelete(
    { status: 'nothing', removedPageIds: [], failures: [], blockers: {} },
    { id: 'b', title: 'Gone' },
  ), /sync first/);
});
