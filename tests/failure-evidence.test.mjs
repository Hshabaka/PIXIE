// PIXIE tests: sync failure evidence and delete/restore budgets.
// Synthetic data only. A transient failure a retry later fixes
// must keep its safe phase/code in Recent syncs, explicit
// Delete/Restore must not pay redundant serial requests, and a
// Pull sibling failure must not abandon clean page reads.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
// UI wiring now lives in ui/app.mjs (composition) plus one module
// per responsibility in ui/app/; text contracts read all of it.
function readUiApp() {
  const parts = [readFileSync(new URL('../ui/app.mjs', import.meta.url), 'utf8')];
  for (const name of readdirSync(new URL('../ui/app/', import.meta.url), { recursive: true }).filter((name) => name.endsWith('.mjs')).sort()) {
    parts.push(readFileSync(new URL(`../ui/app/${name}`, import.meta.url), 'utf8'));
  }
  return parts.join('\n').replaceAll('ctx.', '').replaceAll('S.', '');
}

import { createPage, parsePage, serializePage } from '../core/page.mjs';
import { createSyncEngine } from '../core/sync-engine.mjs';
import { createLifecycle } from '../core/lifecycle.mjs';
import { createMemoryStore } from '../data/memory-store.mjs';
import { createSyncSession } from '../app/registry.mjs';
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
      at: '2026-12-26T14:36:26.000Z', appVersion: '0.6.4',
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
    /2026-12-26 \d{2}:\d{2}:\d{2} · just now · v0\.6\.4 · manual/);
  assert.match(formatSyncHistoryEntry(history[1], now),
    /22m ago · earlier build \(version not recorded\) · auto/);
  assert.equal(history[2].appVersion, null);
  const app = readUiApp();
  assert.match(app, /appVersion: APP_VERSION/);
});

test('tag refresh history is read-only, never a pushed page', () => {
  const history = normalizeSyncHistory([{
    at: '2026-12-26T14:38:00.000Z', appVersion: '0.6.4',
    operation: 'tag-refresh', writes: 0, reads: 0,
    trigger: 'tag', outcome: 'synced', totalMs: 522,
    pushed: 1, fetched: 0, ledger: '1 req: tags-index GET 522ms/200',
  }, {
    at: '2026-12-26T14:39:00.000Z', appVersion: '0.6.4',
    operation: 'tag-create', writes: 1, reads: 0,
    trigger: 'tag', outcome: 'synced', totalMs: 2122,
    ledger: '2 req: device-active-stat GET 1ms/200, tag-upload-session POST 1ms/200',
  }]);
  const refresh = formatSyncHistoryEntry(history[0], Date.parse('2026-12-26T14:38:30.000Z'));
  assert.match(refresh, /tag-refresh · tag · synced · 522 ms · tag writes 0, tag reads 0/);
  assert.doesNotMatch(refresh, /pushed/);
  assert.match(formatSyncHistoryEntry(history[1], Date.parse('2026-12-26T14:39:30.000Z')),
    /tag-create · tag · synced · 2122 ms · tag writes 1, tag reads 0/);
  const app = readUiApp();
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
  assert.deepEqual([...calls].sort(), [
    'write pages/page-one.json',
    'write trash/op-000002.json',
    'write trash/sequence.json',
  ]);
  assert.equal(calls.at(-1), 'write trash/op-000002.json',
    'operation record is created only after allocation + page write');
  assert.equal(session.status().appliedOp, 2);

  // Deferred acknowledgement lands on devices refresh, before
  // any cleanup decision can rely on it.
  const devices = await session.refreshDevices();
  assert.equal(devices.cards.find((card) => card.deviceId === 'device-phone').appliedOp, 2);
});

test('every sync path records history with ledger in the UI wiring', () => {
  const app = readUiApp();
  // syncAll success/failure, explicit Push/Delete/Restore
  // success/failure, conflict resolution success/failure,
  // tag definition success/held/failure, and snapshot/cleanup
  // success/held/failure.
  assert.equal((app.match(/recordSyncHistory\(\{/g) ?? []).length, 10);
  assert.equal((app.match(/failure: failureSummary\(error\)/g) ?? []).length, 5);
  assert.match(app, /Last page Push:[\s\S]*Ledger: \$\{formatLedger/);
  assert.match(app, /Conflict resolution:[\s\S]*Ledger: \$\{formatLedger/);
});

test('page failure after allocation leaves only a sequence gap', async () => {
  const base = createMemoryStore();
  let failPageOnce = false;
  const store = {
    ...base,
    ensureLayout: async () => ({ folders: [] }),
    write: async (path, text, rev, options) => {
      if (failPageOnce && path === 'pages/page-gap.json') {
        failPageOnce = false;
        throw Object.assign(new Error('synthetic page PUT failure'), { status: 503 });
      }
      return base.write(path, text, rev, options);
    },
  };
  const session = createSyncSession({
    store, deviceId: 'device-phone', deviceName: () => 'Phone',
  });
  const page = session.createLocalPage({ id: 'page-gap', lines: ['one'] });
  await session.syncAll();
  failPageOnce = true;
  session.setLocal({ ...page, deleted: true });
  await assert.rejects(session.pushPage(session.getLocal(page.id)), /page PUT failure/);
  assert.equal(JSON.parse((await base.read('trash/sequence.json')).text).nextSeq, 2,
    'allocation landed and number 1 is burned, never reused');
  assert.deepEqual(await session.readOperations(), []);
  assert.equal(session.getLocal(page.id).deleted, true, 'local transition preserved');

  const retried = await session.pushPage(session.getLocal(page.id));
  assert.equal(retried.status, 'synced');
  assert.equal(retried.appended[0].seq, 2, 'retry uses the next number; gap at 1 is harmless');
});

test('sequence failure after page success stays pending-operation until retry lands', async () => {
  const base = createMemoryStore();
  let failSequenceOnce = false;
  const store = {
    ...base,
    ensureLayout: async () => ({ folders: [] }),
    write: async (path, text, rev, options) => {
      if (failSequenceOnce && path === 'trash/sequence.json') {
        failSequenceOnce = false;
        throw Object.assign(new Error('synthetic sequence PUT failure'), { status: 503 });
      }
      return base.write(path, text, rev, options);
    },
  };
  const session = createSyncSession({
    store, deviceId: 'device-phone', deviceName: () => 'Phone',
  });
  const page = session.createLocalPage({ id: 'page-pending-seq', lines: ['one'] });
  await session.syncAll();
  failSequenceOnce = true;
  session.setLocal({ ...page, deleted: true });
  const result = await session.pushPage(session.getLocal(page.id));
  assert.equal(result.status, 'pending-operation');
  assert.match(result.warning, /pending and will retry/);
  assert.deepEqual(session.status().pendingOps, [{ type: 'delete', pageId: page.id }]);
  assert.deepEqual(await session.readOperations(), []);

  const pulled = await session.pull();
  assert.deepEqual(pulled.pendingOps, []);
  assert.equal(pulled.appended[0].seq, 1);
  assert.deepEqual(session.status().pendingOps, []);
});

function ledgerStore() {
  const base = createMemoryStore();
  const calls = [];
  const reasonFor = (kind, path) => {
    const folder = String(path).split('/')[0];
    if (kind === 'list') return `${folder}-index`;
    if (kind === 'stat') return 'device-active-stat';
    if (kind === 'write') return folder === 'devices' ? 'presence-write-put'
      : folder === 'pages' ? 'page-write-put' : `${folder}-write-put`;
    if (path === 'trash/sequence.json') return 'operation-sequence-content';
    return folder === 'pages' ? 'page-read-content' : `${folder}-read-content`;
  };
  const wrap = (kind, fn) => async (path, ...rest) => {
    calls.push(reasonFor(kind, path));
    return fn(path, ...rest);
  };
  return {
    base,
    calls,
    ensureLayout: async () => ({ folders: [] }),
    read: wrap('read', base.read),
    readContent: wrap('read', base.readContent),
    stat: wrap('stat', base.stat),
    write: wrap('write', base.write),
    listEntries: wrap('list', base.listEntries),
    list: base.list,
    remove: base.remove,
    paths: base.paths,
    stats: () => ({
      graph: {
        requests: calls.length, durationMs: calls.length, authMs: 0,
        ledger: calls.map((reason) => ({
          reason, method: reason.endsWith('-put') ? 'PUT' : 'GET',
          status: 200, durationMs: 1,
        })),
      },
    }),
  };
}

async function netZeroSetup() {
  const store = ledgerStore();
  const laptop = createSyncSession({
    store, deviceId: 'device-laptop', deviceName: () => 'Home PC',
  });
  const phone = createSyncSession({
    store, deviceId: 'device-phone', deviceName: () => 'Phone',
  });
  const page = laptop.createLocalPage({ id: 'page-net', lines: ['one'] });
  await laptop.syncAll(); await laptop.whenAcknowledged();
  await phone.syncAll();
  // Phone acknowledges op 1 and op 2 from their own signals, so
  // its appliedOp is positive before the net-zero pair.
  laptop.setLocal({ ...page, deleted: true });
  await laptop.syncAll(); await laptop.whenAcknowledged();
  await phone.pull();
  laptop.setLocal({ ...page, deleted: false });
  await laptop.syncAll(); await laptop.whenAcknowledged();
  await phone.pull();
  assert.equal(phone.status().appliedOp, 2);
  // Delete + restore both land before phone pulls again.
  laptop.setLocal({ ...page, deleted: true });
  await laptop.syncAll(); await laptop.whenAcknowledged();
  laptop.setLocal({ ...page, deleted: false });
  await laptop.syncAll(); await laptop.whenAcknowledged();
  return { store, laptop, phone, page };
}

test('net-zero delete+restore advances on deferred check in later clean sync', async () => {
  const { store, phone } = await netZeroSetup();
  store.calls.length = 0;
  const fetched = await phone.syncAll();
  assert.equal(fetched.pull.metrics.fetched, 1);
  assert.equal(fetched.appliedOp, 2, 'net-zero pair has no delete/restore signal');
  assert.equal(fetched.pull.deferredWatermarkCheck, true);
  assert.deepEqual(store.calls, ['pages-index', 'page-read-content'],
    'fetched Pull itself stays at the ordinary 2-request budget');

  store.calls.length = 0;
  const checked = await phone.syncAll();
  assert.equal(checked.appliedOp, 4);
  assert.deepEqual(checked.pull.watermarkCheck, {
    deferred: true, checked: true, watermark: 4, advanced: true,
  });
  assert.deepEqual(store.calls, [
    'pages-index', 'trash-index', 'operation-sequence-content', 'presence-write-put',
  ], 'no-fetch deferred check starts after index proves no ordinary fetch');

  store.calls.length = 0;
  const warm = await phone.syncAll();
  assert.equal(warm.appliedOp, 4);
  assert.deepEqual(store.calls, ['pages-index'],
    'debt consumed: no-change syncs return to exactly 1 request');
});

test('ordinary fetched Pull with ack debt stays 2 requests, ack backgrounds', async () => {
  const { store, laptop, phone, page } = await netZeroSetup();
  await phone.syncAll(); // fetched net-zero page records ack debt
  laptop.setLocal({ ...laptop.getLocal(page.id), lines: ['one', 'ordinary'] });
  await laptop.syncAll();
  store.calls.length = 0;
  const fetched = await phone.syncAll();
  assert.deepEqual(store.calls, ['pages-index', 'page-read-content'],
    'pre-existing ack debt adds no device/trash tax to ordinary Pull');
  assert.equal(fetched.postPushWatermark.scheduled, true);
  assert.equal(fetched.appliedOp, 2, 'presence card unchanged until background ack');
  const ack = await phone.whenAcknowledged();
  assert.equal(ack.checked, true);
  assert.equal(phone.status().appliedOp, 4);
});

test('reloaded deferred ack reuses persisted sequence revision and presence id', async () => {
  const { store, phone } = await netZeroSetup();
  await phone.syncAll(); // record debt
  await phone.syncAll(); // ack to 4; sequence + presence id/rev persisted
  const state = phone.exportState();
  assert.ok(state.ownCard.id, 'presence item id persists with its revision');
  assert.ok(state.sequence.rev, 'sequence revision persists');
  state.deferredWatermarkCheck = true;
  const reloaded = createSyncSession({
    store, deviceId: 'device-phone', deviceName: () => 'Phone',
  });
  reloaded.importState(state);
  store.calls.length = 0;
  const checked = await reloaded.syncAll();
  assert.equal(checked.appliedOp, 4);
  assert.deepEqual([...store.calls].sort(), ['device-active-stat', 'pages-index', 'trash-index'],
    'first ack after reload verifies persisted card overlapped; sequence content skipped, no ack write');
});

test('devices refresh acknowledges from already-read operations, write only on advance', async () => {
  const { store, phone } = await netZeroSetup();
  await phone.syncAll(); // fetched net-zero page, debt recorded
  store.calls.length = 0;
  const devices = await phone.refreshDevices();
  assert.equal(devices.appliedOp, 4);
  assert.equal(devices.cards.find((card) => card.deviceId === 'device-phone').appliedOp, 4);
  assert.equal(store.calls.filter((call) => call === 'presence-write-put').length, 1);
  assert.equal(store.calls.filter((call) => call === 'operation-sequence-content').length, 1,
    'sequence was read once by refresh; acknowledgement adds no reads');
  assert.equal(store.calls.includes('trash-index'), true);

  store.calls.length = 0;
  const again = await phone.refreshDevices();
  assert.equal(again.watermarkCheck.advanced, false);
  assert.equal(store.calls.includes('presence-write-put'), false,
    'no presence write when appliedOp does not advance');
});

test('no acknowledgement with dirty, held, conflict, or pending operation', async () => {
  const { store, laptop, phone, page } = await netZeroSetup();
  await phone.syncAll(); // clean fetched pull records the debt

  phone.setLocal({ ...phone.getLocal(page.id), lines: ['one', 'phone'] });
  let devices = await phone.refreshDevices();
  assert.equal(devices.appliedOp, 2, 'dirty local edit blocks acknowledgement');
  assert.equal(devices.cards.find((card) => card.deviceId === 'device-phone').appliedOp, 2);
  store.calls.length = 0;
  const pushed = await phone.syncAll(); // pushes edit; debt ack goes to background
  assert.deepEqual(store.calls,
    ['device-active-stat', 'pages-index', 'records-read-content', 'page-write-put'],
    'ordinary edit with ack debt returns at the 4-request budget, no trash tax');
  assert.equal(pushed.postPushWatermark.scheduled, true);
  assert.equal(pushed.appliedOp, 2, 'ack has not landed inside the edit sync');
  const ack = await phone.whenAcknowledged();
  assert.equal(ack.checked, true);
  assert.equal(phone.status().appliedOp, 4,
    'background ack consumes pre-existing debt without starvation');
  assert.equal(store.calls.filter((call) => call === 'trash-index').length, 1,
    'exactly one trash-index for the whole debt, never duplicated');
  assert.equal(store.calls.filter((call) => call === 'presence-write-put').length, 1);

  // Held/conflict: phone edits while laptop delete+restores again.
  await laptop.syncAll(); // laptop base now includes phone's edit
  laptop.setLocal({ ...laptop.getLocal(page.id), deleted: true });
  await laptop.syncAll();
  laptop.setLocal({ ...laptop.getLocal(page.id), deleted: false });
  await laptop.syncAll();
  phone.setLocal({ ...phone.getLocal(page.id), lines: ['one', 'phone', 'held'] });
  const heldPull = await phone.pull();
  assert.deepEqual(heldPull.held, [page.id]);
  devices = await phone.refreshDevices();
  assert.equal(devices.appliedOp, 4, 'held edit blocks acknowledgement of ops 5-6');

  // Pending operation record blocks even a devices refresh.
  const state = phone.exportState();
  state.pendingOps = [{ type: 'delete', pageId: page.id }];
  state.deferredWatermarkCheck = true;
  const pending = createSyncSession({
    store, deviceId: 'device-phone', deviceName: () => 'Phone',
  });
  pending.importState(state);
  devices = await pending.refreshDevices();
  assert.equal(devices.appliedOp, 4, 'pending operation blocks acknowledgement');

  const conflictState = phone.exportState();
  conflictState.conflicts = [[page.id, {
    status: 'conflict', conflicts: [{ line: 0, reason: 'same-line' }],
    local: phone.getLocal(page.id), remote: phone.getLocal(page.id), remoteRev: null,
  }]];
  const conflicted = createSyncSession({
    store, deviceId: 'device-phone', deviceName: () => 'Phone',
  });
  conflicted.importState(conflictState);
  devices = await conflicted.refreshDevices();
  assert.equal(devices.appliedOp, 4, 'unresolved conflict blocks acknowledgement');
});

test('cleanup stays guarded until every active device acknowledges and snapshot covers', async () => {
  const { store, laptop, phone } = await netZeroSetup();
  await laptop.refreshDevices(); // laptop acknowledges its own ops
  const lifecycle = createLifecycle({ store });
  await lifecycle.createSnapshot({ deviceId: 'device-laptop' });
  let cleanup = await lifecycle.cleanup();
  assert.equal(cleanup.status, 'partial');
  assert.deepEqual(cleanup.cleanedSeqs, [1, 2]);
  assert.deepEqual(cleanup.remainingSeqs, [3, 4],
    'ops phone has not acknowledged stay in the log');
  assert.equal(cleanup.blockers.lagging.some((card) => card.deviceId === 'device-phone'), true,
    'phone at appliedOp 2 blocks cleanup of ops 3-4 despite snapshot');

  await phone.syncAll(); // fetched net-zero page
  await phone.refreshDevices(); // acknowledges op 4 from refresh reads
  cleanup = await lifecycle.cleanup();
  assert.equal(cleanup.status, 'cleaned');
  assert.deepEqual(cleanup.cleanedSeqs, [3, 4]);
});

test('background ack skips when a new edit lands first, debt kept', async () => {
  const { store, phone, page } = await netZeroSetup();
  await phone.syncAll(); // clean fetched pull records the debt
  phone.setLocal({ ...phone.getLocal(page.id), lines: ['one', 'phone'] });
  const pushed = await phone.syncAll();
  assert.equal(pushed.postPushWatermark.scheduled, true);
  // New edit before the background ack starts: it must not
  // acknowledge while dirty, and must not write presence.
  phone.setLocal({ ...phone.getLocal(page.id), lines: ['one', 'phone', 'again'] });
  store.calls.length = 0;
  const ack = await phone.whenAcknowledged();
  assert.equal(ack.skipped, true);
  assert.deepEqual(store.calls, [], 'skipped ack pays no requests');
  assert.equal(phone.status().appliedOp, 2);
  assert.equal(phone.status().deferredWatermarkCheck, true, 'debt kept for a clean sync');
  // The next sync pushes the edit and reschedules the ack.
  const checked = await phone.syncAll();
  assert.equal(checked.postPushWatermark.scheduled, true);
  await phone.whenAcknowledged();
  assert.equal(phone.status().appliedOp, 4);
});

test('own delete/restore appends record ack debt and background ack lands it', async () => {
  const store = ledgerStore();
  const phone = createSyncSession({
    store, deviceId: 'device-phone', deviceName: () => 'Phone',
  });
  const page = phone.createLocalPage({ id: 'page-own-ack', lines: ['one'] });
  await phone.syncAll();
  phone.setLocal({ ...page, deleted: true });
  const deleted = await phone.syncAll();
  assert.equal(deleted.appliedOp, 1);
  assert.equal(deleted.postPushWatermark.scheduled, true,
    'own append defers presence but schedules its acknowledgement');
  await phone.whenAcknowledged();
  let devices = await phone.refreshDevices();
  assert.equal(devices.cards.find((card) => card.deviceId === 'device-phone').appliedOp, 1);

  // Persisted gap with the flag lost (live local op 27, card 22):
  // reload derives the debt and a clean sync pays it instead of
  // returning one pages-index request forever.
  phone.setLocal({ ...page, deleted: false });
  await phone.syncAll();
  await phone.whenAcknowledged();
  const state = phone.exportState();
  state.appliedOp = 2;
  state.ownCard = { ...state.ownCard, appliedOp: 1 };
  state.deferredWatermarkCheck = false;
  const reloaded = createSyncSession({
    store, deviceId: 'device-phone', deviceName: () => 'Phone',
  });
  reloaded.importState(state);
  assert.equal(reloaded.status().deferredWatermarkCheck, true);
  store.calls.length = 0;
  const checked = await reloaded.syncAll();
  assert.equal(checked.pull.watermarkCheck.checked, true);
  assert.ok(store.calls.includes('trash-index'), 'clean sync pays the derived debt');
  devices = await reloaded.refreshDevices();
  assert.equal(devices.cards.find((card) => card.deviceId === 'device-phone').appliedOp, 2);
});

test('partial cleanup reads no operation bodies and keeps markers for full cleanup', async () => {
  const { store, laptop, phone, page } = await netZeroSetup();
  await laptop.refreshDevices();
  const lifecycle = createLifecycle({ store });
  await lifecycle.createSnapshot({ deviceId: 'device-laptop' });
  store.calls.length = 0;
  const partial = await lifecycle.cleanup();
  assert.equal(partial.status, 'partial');
  assert.deepEqual(partial.cleanedSeqs, [1, 2]);
  assert.deepEqual(partial.removedPageIds, []);
  assert.equal(store.calls.includes('operation-content'), false,
    'partial cleanup never reads operation bodies for early marker proof');

  await phone.syncAll();
  await phone.refreshDevices();
  const cleaned = await lifecycle.cleanup();
  assert.equal(cleaned.status, 'cleaned');
  assert.deepEqual(cleaned.cleanedSeqs, [3, 4]);
  assert.equal(store.calls.includes('operation-content'), false);
  assert.ok(page.id);
});
