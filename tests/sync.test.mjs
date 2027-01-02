// PIXIE tests: sync foundation, synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPage, duplicatePage, parsePage, serializePage } from '../core/page.mjs';
import { analyzePageTree, deleteParentPlan, sortedSiblings } from '../core/page-tree.mjs';
import { mergeLines, mergePages } from '../core/merge.mjs';
import { createSyncSession } from '../app/registry.mjs';
import { cleanupEligible } from '../core/deletion-log.mjs';
import { RECORD_SCHEMAS, recordIdFromPath } from '../core/schema-registry.mjs';
import { createMemoryStore } from './memory-store.mjs';
import { createSyncEngine } from '../core/sync-engine.mjs';

test('one device creates a page, another pulls it', async () => {
  const store = createMemoryStore();
  const phone = createSyncEngine({ store, deviceId: 'phone' });
  const laptop = createSyncEngine({ store, deviceId: 'laptop' });
  const page = createPage({ id: 'p1', title: 'Synthetic', lines: ['one', 'two'] });
  assert.equal((await phone.push(page)).status, 'synced');
  assert.deepEqual((await laptop.pull()).pulled, ['p1']);
  assert.deepEqual(laptop.getLocal('p1').lines, ['one', 'two']);
});

test('offline edits in different places merge automatically', async () => {
  const store = createMemoryStore();
  const phone = createSyncEngine({ store, deviceId: 'phone' });
  const laptop = createSyncEngine({ store, deviceId: 'laptop' });
  const base = createPage({ id: 'p1', lines: ['a', 'b', 'c'] });
  await phone.push(base);
  await laptop.pull();
  await laptop.push({ ...base, lines: ['a', 'b', 'C-laptop'] });
  const result = await phone.push({ ...base, lines: ['A-phone', 'b', 'c'] });
  assert.equal(result.status, 'merged');
  assert.deepEqual(result.page.lines, ['A-phone', 'b', 'C-laptop']);
});

test('same-line edits conflict and preserve both versions', async () => {
  const store = createMemoryStore();
  const phone = createSyncEngine({ store, deviceId: 'phone' });
  const laptop = createSyncEngine({ store, deviceId: 'laptop' });
  const base = createPage({ id: 'p1', lines: ['a'] });
  await phone.push(base);
  await laptop.pull();
  await laptop.push({ ...base, lines: ['laptop version'] });
  const result = await phone.push({ ...base, lines: ['phone version'] });
  assert.equal(result.status, 'conflict');
  assert.equal(result.local.lines[0], 'phone version');
  assert.equal(result.remote.lines[0], 'laptop version');
});

test('delete versus edit is a conflict, never a silent delete', async () => {
  const store = createMemoryStore();
  const phone = createSyncEngine({ store, deviceId: 'phone' });
  const laptop = createSyncEngine({ store, deviceId: 'laptop' });
  const base = createPage({ id: 'p1', lines: ['a'] });
  await phone.push(base);
  await laptop.pull();
  await laptop.push({ ...base, lines: ['edited'] });
  const result = await phone.push({ ...base, deleted: true });
  assert.equal(result.status, 'conflict');
});

test('restore against a deleted base merges a concurrent edit, never loses both', () => {
  const base = { ...createPage({ id: 'p1', title: 'Old', lines: ['a', 'b'] }), deleted: true };
  const restored = { ...base, deleted: false };
  const editedWhileDeleted = { ...base, title: 'Renamed', lines: ['a', 'B-remote'] };

  for (const [local, remote] of [
    [restored, editedWhileDeleted],
    [editedWhileDeleted, restored],
  ]) {
    const merged = mergePages(base, local, remote);
    assert.equal(merged.ok, true);
    assert.equal(merged.page.deleted, false, 'the restore survives');
    assert.equal(merged.page.title, 'Renamed', 'the concurrent edit survives');
    assert.deepEqual(merged.page.lines, ['a', 'B-remote']);
  }

  // Restore against an idle deleted side simply restores, and a
  // restore that also edits merges against an idle deleted side.
  assert.equal(mergePages(base, restored, base).page.deleted, false);
  const restoreAndEdit = mergePages(
    base, { ...restored, lines: ['A-local', 'b'] }, base,
  );
  assert.equal(restoreAndEdit.ok, true);
  assert.deepEqual(restoreAndEdit.page.lines, ['A-local', 'b']);

  // Divergent edits on the restoring and deleted sides conflict
  // visibly with both versions preserved.
  const divergent = mergePages(
    base,
    { ...restored, lines: ['a', 'B-local'] },
    editedWhileDeleted,
  );
  assert.equal(divergent.ok, false);
  assert.equal(divergent.conflicts[0].reason, 'line-conflict');
  assert.deepEqual(divergent.local.lines, ['a', 'B-local']);
  assert.deepEqual(divergent.remote.lines, ['a', 'B-remote']);

  // Delete-plus-edit against an idle live side keeps the deleter's
  // edit in the tombstone instead of reverting to base content.
  const live = { ...base, deleted: false };
  const deletedAndEdited = mergePages(
    live, { ...live, deleted: true, title: 'Final' }, live,
  );
  assert.equal(deletedAndEdited.ok, true);
  assert.equal(deletedAndEdited.page.deleted, true);
  assert.equal(deletedAndEdited.page.title, 'Final');
});

test('mergeLines uses diff hunks, so insertions do not shift later edits', () => {
  assert.deepEqual(
    mergeLines(['a', 'b', 'c'], ['x', 'a', 'b', 'c'], ['a', 'B', 'c']).lines,
    ['x', 'a', 'B', 'c'],
  );
  assert.deepEqual(
    mergeLines(['a', 'b', 'c'], ['a', 'c'], ['a', 'b', 'C']).lines,
    ['a', 'C'],
  );
  assert.deepEqual(
    mergeLines(['a', 'b'], ['a', 'x', 'b'], ['a', 'y', 'b']).lines,
    ['a', 'x', 'y', 'b'],
  );
  const conflict = mergeLines(['a', 'b'], ['x', 'a', 'B-local'], ['a', 'B-remote']);
  assert.equal(conflict.ok, false);
  assert.equal(conflict.conflicts[0].reason, 'line-conflict');
  assert.deepEqual(mergeLines(['a'], ['a', 'phone'], ['A', 'b']).lines, ['A', 'b', 'phone']);
});

test('schema registry owns versions and stable-id filenames', async () => {
  assert.equal(RECORD_SCHEMAS.page.current, 5);
  assert.deepEqual(RECORD_SCHEMAS.page.readable, [1, 2, 3, 4, 5]);
  assert.equal(RECORD_SCHEMAS.tag.current, 2);
  assert.deepEqual(RECORD_SCHEMAS.tag.readable, [1, 2]);
  assert.equal(recordIdFromPath('page', 'pages/page-1.json'), 'page-1');
  assert.equal(recordIdFromPath('page', 'pages/bad/id.json'), null);
  assert.throws(() => createPage({ id: '../escape' }), /malformed page id/);
  assert.throws(() => createPage({ id: 'page-1', tags: ['bad/tag'] }), /malformed page tag id/);
  const store = createMemoryStore();
  await store.write('pages/page-a.json', serializePage(createPage({ id: 'page-b' })), null);
  const engine = createSyncEngine({ store, deviceId: 'phone' });
  await assert.rejects(engine.pull(), /filename does not match/);
});

test('deletion log cleanup waits for every active device and a snapshot', () => {
  const log = [
    { seq: 1, type: 'delete', pageId: 'p1', deviceId: 'phone' },
    { seq: 2, type: 'restore', pageId: 'p1', deviceId: 'laptop' },
  ];
  const cards = [
    { deviceId: 'phone', appliedOp: 2, active: true },
    { deviceId: 'laptop', appliedOp: 1, active: true },
  ];
  assert.deepEqual(cleanupEligible(log, cards, 2).map((op) => op.seq), [1]);
  const retired = cards.map((card) => card.deviceId === 'laptop' ? { ...card, active: false } : card);
  assert.deepEqual(cleanupEligible(log, retired, 2).map((op) => op.seq), [1, 2]);
  assert.deepEqual(cleanupEligible(log, retired, 0), []);
});

test('offline edit survives a reload through exported state, then merges', async () => {
  const store = createMemoryStore();
  const phone = createSyncEngine({ store, deviceId: 'phone' });
  const laptop = createSyncEngine({ store, deviceId: 'laptop' });
  const base = createPage({ id: 'p1', lines: ['a', 'b', 'c'] });
  await phone.push(base);
  await laptop.pull();
  // Phone edits offline and the app closes; state is restored later.
  phone.setLocal({ ...base, lines: ['A-phone', 'b', 'c'] });
  const saved = JSON.parse(JSON.stringify(phone.exportState()));
  await laptop.push({ ...base, lines: ['a', 'b', 'C-laptop'] });
  const restored = createSyncEngine({ store, deviceId: 'phone' });
  restored.importState(saved);
  const result = await restored.push(restored.getLocal('p1'));
  assert.equal(result.status, 'merged');
  assert.deepEqual(result.page.lines, ['A-phone', 'b', 'C-laptop']);
});

test('pull never overwrites an unsynced local edit', async () => {
  const store = createMemoryStore();
  const phone = createSyncEngine({ store, deviceId: 'phone' });
  const laptop = createSyncEngine({ store, deviceId: 'laptop' });
  const base = createPage({ id: 'p1', lines: ['a'] });
  await phone.push(base);
  await laptop.pull();
  phone.setLocal({ ...base, lines: ['phone offline'] });
  await laptop.push({ ...base, lines: ['laptop online'] });
  const result = await phone.pull();
  assert.deepEqual(result.pulled, []);
  assert.deepEqual(result.held, ['p1']);
  assert.equal(phone.getLocal('p1').lines[0], 'phone offline');
});


test('page metadata: schema 1 parses, tags merge as a set, date conflicts visibly', () => {
  const legacy = parsePage(JSON.stringify({
    schema: 1, id: 'p1', title: 'Old', lines: ['a'], deleted: false,
  }));
  assert.deepEqual(legacy.tags, []);
  assert.equal(legacy.date, null);
  assert.equal(JSON.parse(serializePage(legacy)).schema, 5);
  assert.equal(legacy.parentId, null);
  assert.equal(legacy.icon, null);

  const base = createPage({ id: 'p1', lines: ['a'], tags: ['keep', 'remove-me'], date: '2026-12-27' });
  const local = { ...base, tags: ['keep', 'local-tag'], date: '2026-12-28' };
  const remote = { ...base, tags: ['keep', 'remove-me', 'remote-tag'] };
  const merged = mergePages(base, local, remote);
  assert.equal(merged.ok, true);
  assert.deepEqual(merged.page.tags, ['keep', 'local-tag', 'remote-tag']);
  assert.equal(merged.page.date, '2026-12-28');

  const dateConflict = mergePages(base, local, { ...base, date: '2026-12-29' });
  assert.equal(dateConflict.ok, false);
  assert.equal(dateConflict.conflicts[0].reason, 'date-conflict');

  const deleteVsMetadata = mergePages(
    base,
    { ...base, tags: ['keep', 'remove-me', 'new-tag'] },
    { ...base, deleted: true },
  );
  assert.equal(deleteVsMetadata.ok, false);
  assert.equal(deleteVsMetadata.conflicts[0].reason, 'delete-vs-edit');
});

test('delete log append failure keeps pending op and retries without duplicate', async () => {
  const memory = createMemoryStore();
  let failOperationOnce = true;
  const store = {
    ...memory,
    ensureLayout: async () => ({ folders: [] }),
    write: async (path, text, expectedRev) => {
      if (failOperationOnce && /^trash\/op-/.test(path)) {
        failOperationOnce = false;
        throw new Error('synthetic operation append failure');
      }
      return memory.write(path, text, expectedRev);
    },
  };
  const session = createSyncSession({
    store, deviceId: 'device-laptop', deviceName: () => 'Home PC',
  });
  const page = session.createLocalPage({ id: 'page-pending-op', lines: ['one'] });
  await session.syncAll();
  session.setLocal({ ...page, deleted: true });
  const deleted = await session.syncAll();
  assert.equal(deleted.pushes[0].status, 'pending-operation',
    'never reported synced until the operation record lands');
  assert.equal(deleted.pushed, 0);
  assert.match(deleted.pushes[0].warning, /will retry/);
  assert.deepEqual(session.status().pendingOps, [{ type: 'delete', pageId: page.id }]);
  await session.pull();
  assert.deepEqual(session.status().pendingOps, []);
  assert.equal((await session.readOperations()).length, 1);
});


test('relations: independent metadata merges, same-field conflicts, duplicate keeps stable new id', () => {
  const base = createPage({
    id: 'child', title: 'Old', lines: ['a'], icon: 'dot', color: 'blue',
    parentId: 'parent-a', order: 1, tabId: 'work', links: ['keep'],
  });
  const local = { ...base, title: 'Renamed', icon: 'star', order: 2, links: ['keep', 'local-link'], taskDone: true };
  const remote = { ...base, color: 'green', parentId: 'parent-b', tabId: 'personal', links: ['keep', 'remote-link'], reminderAt: '2026-12-27T09:00:00+03:00' };
  const merged = mergePages(base, local, remote);
  assert.equal(merged.ok, true);
  assert.equal(merged.page.title, 'Renamed');
  assert.equal(merged.page.icon, 'star');
  assert.equal(merged.page.color, 'green');
  assert.equal(merged.page.parentId, 'parent-b');
  assert.equal(merged.page.order, 2);
  assert.equal(merged.page.tabId, 'personal');
  assert.deepEqual(merged.page.links, ['keep', 'local-link', 'remote-link']);
  assert.equal(merged.page.taskDone, true);
  assert.equal(merged.page.reminderAt, '2026-12-27T09:00:00+03:00');

  for (const [field, localValue, remoteValue, reason] of [
    ['title', 'Local name', 'Remote name', 'title-conflict'],
    ['icon', 'star', 'moon', 'icon-conflict'],
    ['parentId', 'parent-b', 'parent-c', 'parent-conflict'],
    ['order', 2, 3, 'order-conflict'],
  ]) {
    const conflict = mergePages(base, { ...base, [field]: localValue }, { ...base, [field]: remoteValue });
    assert.equal(conflict.ok, false, field);
    assert.equal(conflict.conflicts[0].reason, reason);
  }

  const copy = duplicatePage({ ...base, deleted: true, taskDone: true }, 'child-copy');
  assert.equal(copy.id, 'child-copy');
  assert.equal(copy.parentId, 'parent-a');
  assert.equal(copy.deleted, false);
  assert.equal(copy.taskDone, false);
  assert.throws(() => createPage({ id: 'self', parentId: 'self' }), /own parent/);
});

test('page tree: cycle and orphan are explicit, children are not cascade-deleted', () => {
  const a = createPage({ id: 'a', parentId: 'b', order: 2 });
  const b = createPage({ id: 'b', parentId: 'a', order: 1 });
  const cycle = analyzePageTree([a, b]);
  assert.deepEqual(cycle.issues, [{ type: 'parent-cycle', pageIds: ['a', 'b'] }]);
  assert.equal(cycle.effectiveParentId(a), null, 'smallest cycle id is deterministic effective root');
  assert.equal(cycle.effectiveParentId(b), 'a');
  assert.equal(a.parentId, 'b', 'stored link is preserved, never silently rewritten');

  const parent = { ...createPage({ id: 'parent' }), deleted: true };
  const child = createPage({ id: 'child', parentId: 'parent', order: 1 });
  const missing = createPage({ id: 'missing-child', parentId: 'gone', order: 0 });
  const orphan = analyzePageTree([parent, child, missing]);
  assert.deepEqual(orphan.issues.map((issue) => issue.type), ['deleted-parent', 'missing-parent']);
  assert.equal(child.deleted, false);
  assert.deepEqual(sortedSiblings([parent, child, missing], null).map((page) => page.id),
    ['missing-child', 'child'], 'orphans stay visible at effective root in deterministic order');
});


test('delete-parent plan: grandparent, then root; cascade only explicit', () => {
  const grandparent = createPage({ id: 'grandparent' });
  const parent = createPage({ id: 'parent', parentId: 'grandparent' });
  const child = createPage({ id: 'child', parentId: 'parent' });
  const grandchild = createPage({ id: 'grandchild', parentId: 'child' });
  assert.deepEqual(deleteParentPlan([grandparent, parent, child, grandchild], 'parent'), {
    targetParentId: 'grandparent',
    reparent: [{ pageId: 'child', fromParentId: 'parent', toParentId: 'grandparent' }],
    cascadeIds: [],
  }, 'direct child moves to grandparent; grandchild stays under child');
  assert.equal(deleteParentPlan(
    [{ ...grandparent, deleted: true }, parent, child], 'parent',
  ).targetParentId, null, 'deleted grandparent with no live ancestor means root');
  assert.equal(deleteParentPlan([parent, child], 'parent').targetParentId, null,
    'missing grandparent chain ends at root');
  assert.deepEqual(deleteParentPlan(
    [grandparent, parent, child, grandchild], 'parent', { cascade: true },
  ).cascadeIds, ['child', 'grandchild'], 'cascade is an explicit plan, never default');
});

test('edit saved during push is preserved dirty, never overwritten', async () => {
  const inner = createMemoryStore();
  let releaseWrite;
  let writeStarted;
  const started = new Promise((resolve) => { writeStarted = resolve; });
  const gate = new Promise((resolve) => { releaseWrite = resolve; });
  let gated = false;
  const store = {
    ...inner,
    write: async (...args) => {
      if (!gated && args[0].startsWith('pages/')) {
        gated = true;
        writeStarted();
        await gate;
      }
      return inner.write(...args);
    },
  };
  const phone = createSyncEngine({ store, deviceId: 'phone' });
  const base = createPage({ id: 'p1', lines: ['a'] });
  const pushing = phone.push(base);
  await started;
  phone.setLocal({ ...base, lines: ['typed during push'] });
  releaseWrite();
  const result = await pushing;
  assert.equal(result.localChangedDuringPush, true);
  assert.equal(phone.getLocal('p1').lines[0], 'typed during push');
  assert.equal(phone.isDirty('p1'), true);
  const second = await phone.push(phone.getLocal('p1'));
  assert.equal(second.status, 'merged');
  assert.equal(phone.isDirty('p1'), false);
});

test('export dedupes clean pages and import is atomic on malformed state', async () => {
  const store = createMemoryStore();
  const phone = createSyncEngine({ store, deviceId: 'phone' });
  const page = createPage({ id: 'p1', lines: ['one'] });
  await phone.push(page);
  const exported = phone.exportState();
  assert.deepEqual(exported.local, [['p1', { sameAsBase: true }]]);
  const restored = createSyncEngine({ store, deviceId: 'phone' });
  restored.importState(JSON.parse(JSON.stringify(exported)));
  assert.equal(restored.getLocal('p1').lines[0], 'one');
  assert.throws(() => restored.importState({
    base: [['p2', { page: { id: 'p2' }, rev: 'r', id: null }]],
    local: [['p2', { sameAsBase: true }], ['bad', { id: 'bad', lines: [1] }]],
    absent: [],
  }));
  assert.equal(restored.getLocal('p1').lines[0], 'one');
});


test('folder flag is schema-registered and merges three-way', () => {
  const legacy = parsePage(JSON.stringify({
    schema: 3, id: 'p1', title: 'Folder', lines: ['Folder'], isFolder: true,
  }));
  assert.equal(legacy.isFolder, true);
  assert.equal(JSON.parse(serializePage(legacy)).schema, 5);
  assert.equal(JSON.parse(serializePage(legacy)).isFolder, true);
  const base = createPage({ id: 'p1', title: 'Folder', lines: ['Folder'] });
  const marked = { ...base, isFolder: true };
  const edited = { ...base, lines: ['Folder', 'remote body'] };
  const merged = mergePages(base, marked, edited);
  assert.equal(merged.ok, true);
  assert.equal(merged.page.isFolder, true);
  assert.deepEqual(merged.page.lines, ['Folder', 'remote body']);
  assert.equal(mergePages(base, marked, { ...base, deleted: true }).ok, false);
});

test('merge preserves unknown/future fields and conflicts delete-vs-future-edit', () => {
  const base = { id: 'page-future', title: 'Base', lines: ['x'], future: { n: 1 }, gone: 'yes' };
  const merged = mergePages(base,
    { ...base, title: 'Local' },
    { ...base, future: { n: 2 }, brandNew: 'remote', gone: undefined });
  // remote deleting a future key by omitting it is also a change:
  const remoteDeleted = { ...base, future: { n: 2 }, brandNew: 'remote' };
  delete remoteDeleted.gone;
  const merged2 = mergePages(base, { ...base, title: 'Local' }, remoteDeleted);
  assert.equal(merged.ok, true);
  assert.equal(merged2.ok, true);
  assert.deepEqual(merged2.page.future, { n: 2 }, 'remote future edit survives');
  assert.equal(merged2.page.brandNew, 'remote', 'remote-only future field survives');
  assert.equal('gone' in merged2.page, false, 'remote future-key deletion survives');
  assert.equal(merged2.page.title, 'Local');
  const divergent = mergePages(base,
    { ...base, future: { n: 3 } }, { ...base, future: { n: 2 } });
  assert.equal(divergent.ok, false, 'both sides editing a future field conflicts visibly');
  assert.equal(divergent.conflicts[0].reason, 'page-future-field-conflict');
  const deleteVsFuture = mergePages(base,
    { ...base, deleted: true }, { ...base, future: { n: 2 } });
  assert.equal(deleteVsFuture.ok, false, 'delete vs future-field edit conflicts visibly');
  assert.equal(deleteVsFuture.conflicts[0].reason, 'delete-vs-edit');
});
