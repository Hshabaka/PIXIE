// PIXIE tests: sync failure evidence and delete/restore budgets.
// Synthetic data only. A transient failure a retry later fixes
// must keep its safe phase/code in Recent syncs, explicit
// Delete/Restore must not pay redundant serial requests, and a
// Pull sibling failure must not abandon clean page reads.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createPage, parsePage, serializePage } from '../core/page.mjs';
import { createSyncEngine } from '../core/sync-engine.mjs';
import { createMemoryStore } from '../data/memory-store.mjs';
import { createSyncSession } from '../features/pages/sync-session.mjs';
import {
  appendSyncHistory, failureSummary, formatSyncHistoryEntry,
  normalizeSyncHistory,
} from '../features/pages/sync-history.mjs';

test('failed history keeps safe phase/code and never error text or content', () => {
  const error = new Error('unsupported page schema: 3 in Secret Title');
  error.code = 'unsupported-page-schema';
  error.syncDiagnostics = { failedPhase: 'pull', operation: 'sync' };
  const history = appendSyncHistory([], {
    at: '2026-12-26T14:14:49.000Z', trigger: 'auto', outcome: 'failed',
    totalMs: 2610, pushed: 0, fetched: 0, held: 0, conflicts: 0,
    ledger: '2 req: pages-index GET 1498ms/200, page-read-content GET 1106ms/200',
    failure: failureSummary(error),
    title: 'Secret Title',
  });
  assert.deepEqual(history[0].failure, { phase: 'pull', code: 'unsupported-page-schema' });
  assert.match(formatSyncHistoryEntry(history[0]),
    /failed at pull \(unsupported-page-schema\)/);
  assert.doesNotMatch(JSON.stringify(history), /Secret Title/);
  // Corrupt or free-text failure values are dropped on restore.
  const restored = normalizeSyncHistory([{
    at: '2026-12-26T14:14:49.000Z', trigger: 'auto', outcome: 'failed',
    totalMs: 1, ledger: '0 req',
    failure: { phase: 'pull; DROP', code: 'not a token!' },
  }]);
  assert.equal(restored[0].failure, null);
  // Graph-style errors keep their code; bare network is a class.
  assert.deepEqual(
    failureSummary(Object.assign(new Error('x'), { status: 503, code: 'service-not-available' })),
    { phase: 'sync', code: 'service-not-available' },
  );
  assert.deepEqual(
    failureSummary(Object.assign(new Error('x'), { status: 0 })),
    { phase: 'sync', code: 'network' },
  );
});

test('history shows date, age, and build; retained older records stay labelled', () => {
  const now = Date.parse('2026-12-26T14:36:26.000Z');
  const history = normalizeSyncHistory([
    {
      at: '2026-12-26T14:36:26.000Z', appVersion: '0.6.2',
      trigger: 'manual', outcome: 'synced', totalMs: 445,
      ledger: '1 req: pages-index GET 445ms/200',
    },
    {
      at: '2026-12-26T14:14:00.000Z',
      trigger: 'auto', outcome: 'synced', totalMs: 1024,
      ledger: '3 req: device-active-stat GET 344ms/200',
    },
    {
      at: '2026-12-26T14:13:00.000Z', appVersion: 'not a version!',
      trigger: 'auto', outcome: 'synced', totalMs: 1, ledger: '0 req',
    },
  ]);
  assert.match(formatSyncHistoryEntry(history[0], now),
    /2026-12-26 \d{2}:\d{2}:\d{2} · just now · v0\.6\.2 · manual/);
  assert.match(formatSyncHistoryEntry(history[1], now),
    /22m ago · earlier build \(version not recorded\) · auto/);
  assert.equal(history[2].appVersion, null);
  const app = readFileSync(new URL('../ui/app.mjs', import.meta.url), 'utf8');
  assert.match(app, /appVersion: APP_VERSION/);
});

test('tag refresh history is read-only, never a pushed page', () => {
  const history = normalizeSyncHistory([{
    at: '2026-12-26T14:38:00.000Z', appVersion: '0.6.2',
    operation: 'tag-refresh', writes: 0, reads: 0,
    trigger: 'tag', outcome: 'synced', totalMs: 522,
    pushed: 1, fetched: 0, ledger: '1 req: tags-index GET 522ms/200',
  }, {
    at: '2026-12-26T14:39:00.000Z', appVersion: '0.6.2',
    operation: 'tag-create', writes: 1, reads: 0,
    trigger: 'tag', outcome: 'synced', totalMs: 2122,
    ledger: '2 req: device-active-stat GET 1ms/200, tag-upload-session POST 1ms/200',
  }]);
  const refresh = formatSyncHistoryEntry(history[0], Date.parse('2026-12-26T14:38:30.000Z'));
  assert.match(refresh, /tag-refresh · tag · synced · 522 ms · tag writes 0, tag reads 0/);
  assert.doesNotMatch(refresh, /pushed/);
  assert.match(formatSyncHistoryEntry(history[1], Date.parse('2026-12-26T14:39:30.000Z')),
    /tag-create · tag · synced · 2122 ms · tag writes 1, tag reads 0/);
  const app = readFileSync(new URL('../ui/app.mjs', import.meta.url), 'utf8');
  assert.match(app, /label === 'refresh'[\s\S]*writes: 0/);
});

test('page parse failures carry safe machine codes', () => {
  assert.throws(
    () => parsePage(JSON.stringify({ schema: 99, id: 'p1', lines: [] })),
    (error) => error.code === 'unsupported-page-schema',
  );
  assert.throws(
    () => parsePage('not json'),
    (error) => error.code === 'malformed-page-json',
  );
  assert.throws(
    () => parsePage(JSON.stringify({ schema: 3, lines: [] })),
    (error) => error.code === 'malformed-page',
  );
});

test('Pull settles sibling reads and applies clean pages before throwing', async () => {
  const store = createMemoryStore();
  const good = createPage({ id: 'page-good', title: 'Good', lines: ['ok'] });
  await store.write('pages/page-good.json', serializePage(good), null);
  await store.write('pages/page-future.json',
    JSON.stringify({ schema: 99, id: 'page-future', lines: ['later'] }), null);
  const engine = createSyncEngine({ store, deviceId: 'device-test' });
  await assert.rejects(engine.pull(),
    (error) => error.code === 'unsupported-page-schema');
  // The clean sibling was applied despite the failure, so the
  // retry after a shell update only needs the failed page.
  assert.equal(engine.getLocal('page-good')?.title, 'Good');
  const future = createPage({ id: 'page-future', title: 'Future', lines: ['later'] });
  const entry = await store.read('pages/page-future.json');
  await store.write('pages/page-future.json', serializePage(future), entry.rev);
  const result = await engine.pull();
  assert.deepEqual(result.pulled, ['page-future']);
  assert.equal(result.metrics.fetched, 1);
  assert.equal(result.metrics.unchanged, 1);
});

test('explicit delete/restore budgets: no review re-read, no presence write', async () => {
  const base = createMemoryStore();
  base.ensureLayout = async () => ({ folders: [] });
  const calls = [];
  const store = {
    ...base,
    ensureLayout: base.ensureLayout,
    read: async (path, options) => { calls.push(`read ${path}`); return base.read(path, options); },
    readContent: async (path, options) => { calls.push(`readContent ${path}`); return base.readContent(path, options); },
    stat: async (path, options) => { calls.push(`stat ${path}`); return base.stat(path, options); },
    write: async (path, text, rev) => { calls.push(`write ${path}`); return base.write(path, text, rev); },
    list: async (prefix) => { calls.push(`list ${prefix}`); return base.list(prefix); },
    listEntries: async (prefix) => { calls.push(`listEntries ${prefix}`); return base.listEntries(prefix); },
    remove: async (path, rev) => { calls.push(`remove ${path}`); return base.remove(path, rev); },
    paths: () => base.paths(),
    stats: () => ({ graph: { requests: calls.length, durationMs: 0, authMs: 0, ledger: [] } }),
  };
  const session = createSyncSession({
    store, deviceId: 'device-phone', deviceName: () => 'Phone',
  });
  const page = session.createLocalPage({ id: 'page-one', title: 'One', lines: ['hello'] });
  await session.pushPage(page);
  await session.pull();

  calls.length = 0;
  const deleted = { ...page, deleted: true };
  session.setLocal(deleted);
  const deleteResult = await session.pushPage(deleted);
  assert.equal(deleteResult.appended[0].type, 'delete');
  assert.equal(deleteResult.reviewReason, 'pull-index-reused');
  // Cold sequence: page write + trash index + sequence write +
  // operation write (the fresh active check is still inside its
  // validity window from the create Push, so no stat is paid).
  // No presence write: acknowledgement is deferred accounting,
  // not safety.
  assert.deepEqual([...calls].sort(), [
    'listEntries trash/',
    'write pages/page-one.json',
    'write trash/op-000001.json',
    'write trash/sequence.json',
  ]);
  assert.equal(session.status().appliedOp, 1);

  calls.length = 0;
  const restored = { ...deleted, deleted: false };
  session.setLocal(restored);
  const restoreResult = await session.pushPage(restored);
  assert.equal(restoreResult.appended[0].type, 'restore');
  // Warm sequence and the written delete revision recorded in
  // the Pull index: no fresh review read, no trash/sequence
  // reads, no presence write.
  assert.equal(restoreResult.reviewReason, 'pull-index-reused');
  assert.deepEqual(calls, [
    'write pages/page-one.json',
    'write trash/sequence.json',
    'write trash/op-000002.json',
  ]);
  assert.equal(session.status().appliedOp, 2);

  // Deferred acknowledgement lands on devices refresh, before
  // any cleanup decision can rely on it.
  const devices = await session.refreshDevices();
  assert.equal(devices.cards.find((card) => card.deviceId === 'device-phone').appliedOp, 2);
});

test('every sync path records history with ledger in the UI wiring', () => {
  const app = readFileSync(new URL('../ui/app.mjs', import.meta.url), 'utf8');
  // syncAll success/failure, explicit Push/Delete/Restore
  // success/failure, conflict resolution success/failure, and
  // tag definition success/held/failure.
  assert.equal((app.match(/recordSyncHistory\(\{/g) ?? []).length, 8);
  assert.equal((app.match(/failure: failureSummary\(error\)/g) ?? []).length, 4);
  assert.match(app, /Last page Push:[\s\S]*Ledger: \$\{formatLedger/);
  assert.match(app, /Conflict resolution:[\s\S]*Ledger: \$\{formatLedger/);
});
