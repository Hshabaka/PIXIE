// PIXIE tests: daily UI session, scoped delta sync, PWA shell, and
// Dropbox mirror preparation. Synthetic data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createPage, serializePage } from '../core/page.mjs';
import { createSyncEngine } from '../core/sync-engine.mjs';
import { createMirror } from '../core/mirror.mjs';
import { createMemoryStore } from '../data/memory-store.mjs';
import { createDropboxAuth, DROPBOX_CONFIG } from '../data/dropbox-auth.mjs';
import { createDropboxStore } from '../data/dropbox-store.mjs';
import { visiblePages } from '../features/pages/page-library.mjs';
import { createSyncSession } from '../features/pages/sync-session.mjs';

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
  const second = await createMirror({ source, target, folders: ['pages'] }).run();
  assert.equal(second.metrics.unchanged, 1);
  assert.equal(second.metrics.copied, 0);
});

test('dropbox auth reports setup-required without inventing credentials', async () => {
  const auth = createDropboxAuth({ storage: memoryStorage(), pendingStorage: memoryStorage() });
  assert.equal(auth.configured, false);
  await assert.rejects(auth.beginSignIn(), (error) => error.code === 'setup-required');
  assert.equal(DROPBOX_CONFIG.clientId, '');
});

test('dropbox store is conditional, scoped, and read-back verified', async () => {
  const files = new Map();
  let counter = 0;
  const auth = { getAccessToken: async () => 'synthetic-token' };
  const fetchFn = async (url, options = {}) => {
    const path = new URL(url).pathname;
    if (path.endsWith('/files/get_metadata')) {
      const body = JSON.parse(options.body);
      const entry = files.get(body.path);
      return entry
        ? jsonResponse(200, { '.tag': 'file', name: body.path.split('/').at(-1), rev: entry.rev })
        : jsonResponse(409, { error_summary: 'path/not_found' });
    }
    if (path.endsWith('/files/list_folder')) {
      const body = JSON.parse(options.body);
      const entries = [...files.entries()]
        .filter(([filePath]) => filePath.startsWith(`${body.path}/`))
        .map(([filePath, entry]) => ({
          '.tag': 'file', name: filePath.split('/').at(-1), rev: entry.rev,
        }));
      return jsonResponse(200, { entries, cursor: 'cursor', has_more: false });
    }
    if (path.endsWith('/files/upload')) {
      const arg = JSON.parse(options.headers['Dropbox-API-Arg']);
      const existing = files.get(arg.path);
      if (arg.mode === 'add' && existing) return jsonResponse(409, { error_summary: 'path/conflict/file' });
      if (arg.mode?.['.tag'] === 'update' && existing?.rev !== arg.mode.update) {
        return jsonResponse(409, { error_summary: 'path/conflict/file' });
      }
      const rev = `rev-${++counter}`;
      files.set(arg.path, { text: Buffer.from(options.body).toString('utf8'), rev });
      return jsonResponse(200, { name: arg.path.split('/').at(-1), rev });
    }
    if (path.endsWith('/files/download')) {
      const arg = JSON.parse(options.headers['Dropbox-API-Arg']);
      const entry = files.get(arg.path);
      return {
        ok: Boolean(entry), status: entry ? 200 : 409,
        headers: { get: () => null },
        json: async () => ({}),
        text: async () => entry?.text ?? '',
      };
    }
    if (path.endsWith('/files/delete_v2')) {
      const body = JSON.parse(options.body);
      if (files.get(body.path)?.rev !== body.parent_rev) {
        return jsonResponse(409, { error_summary: 'path_lookup/conflict' });
      }
      files.delete(body.path);
      return jsonResponse(200, { metadata: { '.tag': 'file' } });
    }
    throw new Error(`unexpected Dropbox fake path ${path}`);
  };
  const store = createDropboxStore({ auth, fetchFn });
  const created = await store.write('pages/page-a.json', 'one\n', null);
  assert.equal((await store.read('pages/page-a.json')).text, 'one\n');
  await assert.rejects(store.write('pages/page-a.json', 'stale\n', 'wrong-rev'),
    (error) => error.code === 'rev-mismatch');
  const updated = await store.write('pages/page-a.json', 'two\n', created.rev);
  assert.deepEqual(await store.listEntries('pages/'), [{ path: 'pages/page-a.json', rev: updated.rev }]);
  await store.remove('pages/page-a.json', updated.rev);
  assert.equal(await store.read('pages/page-a.json'), null);
});

test('PWA shell caches app files only, never provider data', () => {
  const manifest = JSON.parse(readFileSync(new URL('../manifest.webmanifest', import.meta.url), 'utf8'));
  assert.equal(manifest.display, 'standalone');
  assert.equal(manifest.start_url, './');
  const worker = readFileSync(new URL('../service-worker.js', import.meta.url), 'utf8');
  assert.match(worker, /pixie-shell-v0\.5\.0/);
  assert.match(worker, /url\.origin !== self\.location\.origin/);
  assert.doesNotMatch(worker, /graph\.microsoft|dropboxapi/);
  const index = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(index, /manifest\.webmanifest/);
  assert.match(index, /User \/ Login \/ Settings/);
});

test('settings foundation is one normalized persisted model', async () => {
  const { normalizeSettings, settingsSections } = await import('../features/settings/settings-model.mjs');
  assert.deepEqual(normalizeSettings({ deviceName: 'Phone', autoSync: false, syncDebounceSeconds: 99 }), {
    schema: 1, deviceName: 'Phone', autoSync: false, syncDebounceSeconds: 5, mirrorAfterSync: true,
  });
  assert.deepEqual(
    settingsSections({ microsoftSignedIn: true, deviceName: 'Phone', appliedOp: 2 }).map((section) => section.id),
    ['account', 'device', 'onedrive', 'dropbox', 'sync', 'diagnostics'],
  );
});
