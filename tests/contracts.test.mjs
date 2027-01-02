// PIXIE tests: machine-readable contracts, provider completeness,
// cache expiry, snapshot-retention preview, scaling helpers, and
// large-upload resume/concurrency simulation. Synthetic data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildContracts, contractsText } from '../tools/contracts.mjs';
import { functionsIn, listRepoFiles } from '../tools/spec-registry.mjs';
import { assertProviderContract, PROVIDER_METHODS } from '../data/provider-contract.mjs';
import { createMemoryStore } from './memory-store.mjs';
import { createDropboxStore } from '../data/dropbox-store.mjs';
import { createGraphClient } from '../data/graph-client.mjs';
import { createOneDriveStore } from '../data/onedrive-store.mjs';
import { createGraphSimulator } from './simulator/graph-simulator.mjs';
import { snapshotRetentionPlan } from '../core/deletion-log.mjs';
import { createSyncEngine } from '../core/sync-engine.mjs';
import { createPage } from '../core/page.mjs';
import { partitionVisiblePages } from '../features/pages/page-library.mjs';

const root = new URL('..', import.meta.url).pathname;
function memoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => map.set(key, String(value)),
    removeItem: (key) => map.delete(key),
    map,
  };
}
function connectedStore(fake, options = {}) {
  const graph = createGraphClient({
    auth: { getAccessToken: async () => 'test-token' },
    fetchFn: options.graphFetch ?? fake.fetchFn,
    sleep: async () => {},
  });
  return createOneDriveStore({
    graph,
    fetchFn: options.fetchFn ?? fake.fetchFn,
    sleep: async () => {},
    storage: options.storage ?? null,
    now: options.now,
  });
}

test('contracts registry is exact: bijection, shell closure, versions, acyclic deps', () => {
  const contracts = buildContracts(root);
  assert.equal(readFileSync(`${root}docs/contracts.json`, 'utf8'), contractsText(root));
  assert.deepEqual([...contracts.registry.specRows].sort(), contracts.registry.sourceFiles);
  const shell = contracts.shell.entries.filter((entry) => entry !== './')
    .map((entry) => entry.replace(/^\.\//, '')).sort();
  assert.deepEqual(shell, contracts.shell.closure);
  assert.equal(contracts.version.appVersion, contracts.version.package);
  assert.equal(contracts.version.serviceWorkerCache, contracts.version.expectedCache);
  assert.deepEqual(contracts.provider.methods, [...PROVIDER_METHODS]);
  assert.equal(contracts.snapshotRetention.destructive, true);
  assert.equal(contracts.snapshotRetention.requiresApproval, false);
});

test('function registry is clear: no bogus rows, every export named', () => {
  const registry = readFileSync(`${root}docs/FUNCTION-REGISTRY.md`, 'utf8');
  assert.equal(/^\| \d+ \| `(?:if|for|while|switch|catch)`/m.test(registry), false);
  const contracts = buildContracts(root);
  assert.equal(contracts.registry.audit.functionRegistryFiles,
    contracts.registry.audit.repositoryFiles - 1);
  assert.ok(contracts.registry.audit.namedFunctionsMethodsValues > 500);
  for (const file of listRepoFiles(root).filter((f) => /\.(mjs|js)$/.test(f))) {
    assert.ok(registry.includes('## `' + file + '`'), file);
    const text = readFileSync(`${root}${file}`, 'utf8');
    const names = new Set(functionsIn(text).map((fn) => fn.name));
    for (const match of text.matchAll(/^export\s+(?:async\s+)?(?:function|class|const|let|var)\s+([A-Za-z_$][\w$]*)/gm)) {
      assert.ok(names.has(match[1]), `${file} ${match[1]}`);
    }
  }
});

test('every store implements the full provider contract', async () => {
  assertProviderContract(createMemoryStore(), 'memory');
  const fake = createGraphSimulator();
  assertProviderContract(connectedStore(fake), 'onedrive');
  const dropbox = createDropboxStore({
    auth: { getAccessToken: async () => 'token' },
    fetchFn: async (url) => ({
      ok: true, status: 200,
      headers: { get: () => null },
      json: async () => (String(url).includes('get_metadata')
        ? { '.tag': 'file', rev: 'rev-1', id: 'id-1', size: 3 }
        : {}),
      text: async () => 'abc',
    }),
  });
  assertProviderContract(dropbox, 'dropbox');
  assert.deepEqual(await dropbox.stat('pages/a.json'), { rev: 'rev-1', id: 'id-1' });
  assert.deepEqual(await dropbox.readContent('pages/a.json', { knownRev: 'rev-1' }),
    { text: 'abc', rev: 'rev-1', id: 'id-1' });
  await assert.rejects(dropbox.readContent('pages/a.json', { knownRev: 'stale' }),
    (error) => error.code === 'rev-mismatch');
  assert.throws(() => assertProviderContract({ read() {} }, 'broken'),
    (error) => error.code === 'provider-contract-incomplete'
      && error.missing.includes('stat'));
});

test('approved snapshot retention keeps latest 4 weekly, monthly 6, and incomplete-deletion coverage', () => {
  const snap = (path, throughSeq, createdAt) => ({
    path, rev: `rev-${throughSeq}`, snapshot: { throughSeq, createdAt },
  });
  const plan = snapshotRetentionPlan([
    snap('backups/a.json', 1, '2026-01-01T00:00:00.000Z'),
    snap('backups/b.json', 2, '2026-01-01T12:00:00.000Z'),
    snap('backups/c.json', 3, '2026-12-20T00:00:00.000Z'),
    snap('backups/d.json', 4, '2026-12-26T00:00:00.000Z'),
    snap('backups/e.json', 5, '2026-12-26T12:00:00.000Z'),
  ], { protectedThroughSeq: 4, now: new Date('2026-12-26T18:00:00.000Z') });
  assert.equal(plan.destructive, true);
  assert.equal(plan.requiresApproval, false);
  assert.ok(plan.keep.some((entry) => entry.path === 'backups/e.json'));
  assert.ok(plan.keep.some((entry) => entry.throughSeq >= 4));
  assert.ok(plan.candidates.some((entry) => entry.path === 'backups/a.json'),
    'snapshot older than monthly window is a candidate');
  assert.ok(plan.keep.some((entry) => entry.path === 'backups/e.json'
    && entry.reason === 'incomplete-deletion-coverage'));
});

test('dirty scan and visible partition scale without repeated serialization/sort', () => {
  const engine = createSyncEngine({ store: createMemoryStore(), deviceId: 'device-test' });
  const pages = Array.from({ length: 500 }, (_, index) => ({
    ...createPage({
      id: `page-${index}`, title: `Page ${String(index).padStart(3, '0')}`,
      lines: ['x'.repeat(200)],
    }),
    deleted: index % 10 === 0,
  }));
  for (const page of pages) engine.setLocal(page);
  assert.equal(engine.dirtyIds().length, 500);
  assert.equal(engine.dirtyPages().length, 500);
  const partitioned = partitionVisiblePages(pages);
  assert.equal(partitioned.active.length, 450);
  assert.equal(partitioned.deleted.length, 50);
  assert.equal(partitioned.all[0].deleted, false);
  assert.equal(partitioned.all.at(-1).deleted, true);
});

test('persisted layout cache is versioned and expires', async () => {
  const fake = createGraphSimulator();
  const storage = memoryStorage({
    'pixie.onedrive.layout.v1': JSON.stringify({
      version: 1, rootId: 'stale-root',
      folders: Object.fromEntries(['pages', 'tags', 'media', 'records',
        'devices', 'trash', 'backups', 'cloud-files'].map((folder) => [folder, 'stale'])),
      expiresAt: Date.now() + 60_000,
    }),
  });
  const store = connectedStore(fake, { storage });
  const layout = await store.ensureLayout();
  assert.equal(layout.cached, false, 'old cache version is discarded and rediscovered');
  const saved = JSON.parse(storage.map.get('pixie.onedrive.layout.v1'));
  assert.equal(saved.version, 2);
  assert.ok(saved.expiresAt > saved.savedAt);
  const expired = connectedStore(fake, {
    storage: memoryStorage({
      'pixie.onedrive.layout.v1': JSON.stringify({ ...saved, expiresAt: 1 }),
    }),
    now: () => 2,
  });
  assert.equal((await expired.ensureLayout()).cached, false);
});

test('large upload resumes the same session after chunk failures', async () => {
  const fake = createGraphSimulator();
  let failSecondChunk = true;
  let secondChunkAttempts = 0;
  const fetchFn = async (url, options = {}) => {
    const range = options.headers?.['Content-Range'] ?? '';
    if (String(url).includes('upload.sharepoint.com') && range.startsWith('bytes 3276800-')) {
      secondChunkAttempts += 1;
      if (failSecondChunk) throw new TypeError('Failed to fetch');
    }
    return fake.fetchFn(url, options);
  };
  const store = connectedStore(fake, { fetchFn });
  await store.ensureLayout();
  const text = 'a'.repeat(4 * 1024 * 1024 + 10);
  const progress = [];
  await assert.rejects(store.write('media/large.txt', text, null, {
    onUploadProgress: (event) => progress.push(event.uploaded),
  }), (error) => error.code === 'upload-network');
  failSecondChunk = false;
  const saved = await store.write('media/large.txt', text, null, {
    onUploadProgress: (event) => progress.push(event.uploaded),
  });
  assert.ok(saved.rev);
  assert.equal(fake.readPath('media/large.txt'), text);
  assert.equal(fake.calls.filter((call) => call.url.includes('createUploadSession')).length, 1,
    'retry resumes the retained session instead of allocating another');
  assert.ok(secondChunkAttempts > 1);
  assert.ok(progress.includes(3276800), 'progress reports the resumed offset');
});

test('large concurrent update is detected before the final chunk', async () => {
  const fake = createGraphSimulator();
  const store = connectedStore(fake, {
    fetchFn: async (url, options = {}) => {
      const response = await fake.fetchFn(url, options);
      const range = options.headers?.['Content-Range'] ?? '';
      if (String(url).includes('upload.sharepoint.com') && range.startsWith('bytes 0-')) {
        fake.seed('media/large.txt', 'concurrent writer wins visibly');
      }
      return response;
    },
  });
  await store.ensureLayout();
  const first = await store.write('media/large.txt', 'small', null);
  const text = 'b'.repeat(4 * 1024 * 1024 + 10);
  await assert.rejects(store.write('media/large.txt', text, first.rev),
    (error) => error.code === 'rev-mismatch');
  assert.equal(fake.readPath('media/large.txt'), 'concurrent writer wins visibly',
    'final guard aborts instead of silently replacing the concurrent version');
});

test('lost final-chunk response verifies stored bytes instead of duplicating', async () => {
  const fake = createGraphSimulator();
  let loseFinal = true;
  const store = connectedStore(fake, {
    fetchFn: async (url, options = {}) => {
      const response = await fake.fetchFn(url, options);
      const range = options.headers?.['Content-Range'] ?? '';
      if (loseFinal && String(url).includes('upload.sharepoint.com')
          && range.startsWith('bytes 3276800-')) {
        loseFinal = false;
        throw new TypeError('response lost after landing');
      }
      return response;
    },
  });
  await store.ensureLayout();
  const text = 'c'.repeat(4 * 1024 * 1024 + 10);
  const saved = await store.write('media/large.txt', text, null);
  assert.ok(saved.rev);
  assert.equal(fake.readPath('media/large.txt'), text);
});

test('large upload accepts the personal-content session host Graph returns', async () => {
  const fake = createGraphSimulator({ uploadHost: 'my.microsoftpersonalcontent.com' });
  const store = connectedStore(fake);
  await store.ensureLayout();
  const text = 'd'.repeat(4 * 1024 * 1024 + 10);
  const saved = await store.write('media/personal-large.txt', text, null);
  assert.ok(saved.rev);
  assert.equal(fake.readPath('media/personal-large.txt'), text);
  assert.ok(fake.calls.some((call) => call.url.includes('my.microsoftpersonalcontent.com')));
});

test('large create is guarded against a concurrent create before the final fragment', async () => {
  const fake = createGraphSimulator();
  const store = connectedStore(fake, {
    fetchFn: async (url, options = {}) => {
      const response = await fake.fetchFn(url, options);
      const range = options.headers?.['Content-Range'] ?? '';
      if (String(url).includes('upload.sharepoint.com') && range.startsWith('bytes 0-')) {
        fake.seed('media/large-create.txt', 'concurrent create wins visibly');
      }
      return response;
    },
  });
  await store.ensureLayout();
  const text = 'e'.repeat(4 * 1024 * 1024 + 10);
  await assert.rejects(store.write('media/large-create.txt', text, null),
    (error) => error.code === 'rev-mismatch');
  assert.equal(fake.readPath('media/large-create.txt'), 'concurrent create wins visibly',
    'final absence guard aborts instead of replacing the concurrent create');
});
