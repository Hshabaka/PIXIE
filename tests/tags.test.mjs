// PIXIE tests: tag definition core and session, synthetic data.
// Definitions live in tags/<stable-id>.json; pages store ids
// only. Delete is guarded, concurrent assign-versus-delete is
// held with the assignment preserved, and normal sync never
// lists tags/ unless a page references an unknown id.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzeTagAssignments, createTag, mergeTagDefinitions, parseTag,
  planTagDelete, serializeTag, tagPath,
} from '../core/tag.mjs';
import { mergePages } from '../core/merge.mjs';
import { createPage } from '../core/page.mjs';
import { createMemoryStore } from './memory-store.mjs';
import { createSyncSession } from '../app/registry.mjs';
import { createTagSession } from '../features/tags/tag-session.mjs';
import {
  appendSyncHistory, formatSyncHistoryEntry,
} from '../features/pages/sync-history.mjs';

// Counting store with a Graph-shaped ledger: listEntries is one
// scoped index request, a conditional write is one PUT, a stat
// is one scoped listing. Direct upload PUTs are not modelled
// here; the live-shaped ledger budgets live in connect tests.
function countingStore() {
  const base = createMemoryStore();
  const ledger = [];
  const reasonFor = (kind, path) => {
    const folder = String(path).split('/')[0];
    if (kind === 'list') return `${folder}-index`;
    if (kind === 'stat') return folder === 'devices' ? 'device-active-stat' : `${folder.slice(0, -1)}-stat`;
    if (kind === 'write') return folder === 'pages' ? 'page-write-put'
      : folder === 'tags' ? 'tag-write-put' : `${folder}-write-put`;
    return folder === 'pages' ? 'page-read-content' : `${folder.slice(0, -1)}-read-content`;
  };
  const wrap = (kind, fn) => async (path, ...rest) => {
    ledger.push({ reason: reasonFor(kind, path), method: kind === 'write' ? 'PUT' : 'GET', status: 200, durationMs: 1 });
    return fn(path, ...rest);
  };
  return {
    base,
    ledger,
    ensureLayout: async () => ({ folders: [], cached: true }),
    read: wrap('read', base.read),
    readContent: wrap('read', base.readContent),
    stat: wrap('stat', base.stat),
    write: wrap('write', base.write),
    listEntries: wrap('list', base.listEntries),
    list: base.list,
    remove: base.remove,
    paths: base.paths,
    stats: () => ({
      graph: { requests: ledger.length, durationMs: ledger.length, authMs: 0, ledger: [...ledger] },
    }),
  };
}

function device(store, id) {
  return createSyncSession({ store, deviceId: id, deviceName: () => id });
}

test('tag core: stable id file, coded parse, merge rules, delete plan', () => {
  const tag = createTag({ id: 'tag-work', name: 'Work', icon: 'briefcase', color: 'blue' });
  assert.equal(tagPath(tag.id), 'tags/tag-work.json');
  assert.deepEqual(parseTag(serializeTag(tag)), tag);
  assert.throws(() => parseTag('{"schema":9}'),
    (error) => error.code === 'unsupported-tag-schema');
  assert.throws(() => createTag({ id: 'a/b', name: 'x' }),
    (error) => error.code === 'malformed-tag');

  const renamed = { ...tag, name: 'Job' };
  const recolored = { ...tag, color: 'green', icon: 'star' };
  const merged = mergeTagDefinitions(tag, renamed, recolored);
  assert.equal(merged.ok, true);
  assert.deepEqual(
    [merged.tag.name, merged.tag.icon, merged.tag.color],
    ['Job', 'star', 'green'],
    'independent definition fields merge',
  );
  const divergent = mergeTagDefinitions(tag, renamed, { ...tag, name: 'Office' });
  assert.equal(divergent.ok, false);
  assert.equal(divergent.conflicts[0].reason, 'tag-name-conflict');
  const deleteVsEdit = mergeTagDefinitions(tag, { ...tag, deleted: true }, renamed);
  assert.equal(deleteVsEdit.ok, false);
  assert.equal(deleteVsEdit.conflicts[0].reason, 'tag-delete-vs-edit');
  const deleteVsIdle = mergeTagDefinitions(tag, { ...tag, deleted: true }, tag);
  assert.equal(deleteVsIdle.ok, true);
  assert.equal(deleteVsIdle.tag.deleted, true);

  // Restore against a deleted base merges a concurrent definition
  // edit instead of silently losing both the restore and the edit.
  const deletedBase = { ...tag, deleted: true };
  const restored = { ...deletedBase, deleted: false };
  const editedWhileDeleted = { ...deletedBase, name: 'Job', color: 'green' };
  for (const [local, remote] of [
    [restored, editedWhileDeleted],
    [editedWhileDeleted, restored],
  ]) {
    const mergedRestore = mergeTagDefinitions(deletedBase, local, remote);
    assert.equal(mergedRestore.ok, true);
    assert.equal(mergedRestore.tag.deleted, false, 'the restore survives');
    assert.equal(mergedRestore.tag.name, 'Job', 'the concurrent edit survives');
    assert.equal(mergedRestore.tag.color, 'green');
  }
  assert.equal(
    mergeTagDefinitions(deletedBase, restored, deletedBase).tag.deleted, false,
    'restore against an idle deleted side simply restores',
  );
  const divergentRestore = mergeTagDefinitions(
    deletedBase, { ...restored, name: 'Work local' }, editedWhileDeleted,
  );
  assert.equal(divergentRestore.ok, false);
  assert.equal(divergentRestore.conflicts[0].reason, 'tag-name-conflict');
  assert.equal(divergentRestore.local.name, 'Work local');
  assert.equal(divergentRestore.remote.name, 'Job');

  const pages = [
    createPage({ id: 'p1', tags: ['tag-work', 'tag-ghost'] }),
    createPage({ id: 'p2', tags: ['tag-work'] }),
    { ...createPage({ id: 'p3', tags: ['tag-work'] }), deleted: true },
  ];
  assert.deepEqual(planTagDelete(tag, pages), {
    action: 'blocked', pageIds: ['p1', 'p2'], count: 2,
  });
  assert.equal(planTagDelete(tag, pages, { unassignAll: true }).action,
    'unassign-all-then-delete');
  const analysis = analyzeTagAssignments(pages, [{ ...tag, deleted: true }]);
  assert.deepEqual(analysis.unknownIds, ['tag-ghost']);
  assert.deepEqual(analysis.held, [{
    type: 'tag-deleted-assigned', tagId: 'tag-work', pageIds: ['p1', 'p2'],
  }]);
});

test('date and reminder: independent merge, divergent conflict', () => {
  const base = createPage({
    id: 'p1', lines: ['a'], date: '2026-12-27', reminderAt: '2026-12-27T09:00:00.000Z',
  });
  const independent = mergePages(
    base,
    { ...base, date: '2026-12-28' },
    { ...base, reminderAt: '2026-12-28T10:00:00.000Z' },
  );
  assert.equal(independent.ok, true);
  assert.equal(independent.page.date, '2026-12-28');
  assert.equal(independent.page.reminderAt, '2026-12-28T10:00:00.000Z');
  const divergentDate = mergePages(
    base, { ...base, date: '2026-12-28' }, { ...base, date: '2026-12-29' },
  );
  assert.equal(divergentDate.ok, false);
  assert.equal(divergentDate.conflicts[0].reason, 'date-conflict');
  const divergentReminder = mergePages(
    base,
    { ...base, reminderAt: '2026-12-27T10:00:00.000Z' },
    { ...base, reminderAt: '2026-12-27T11:00:00.000Z' },
  );
  assert.equal(divergentReminder.ok, false);
  assert.equal(divergentReminder.conflicts[0].reason, 'reminder-conflict');
});

test('tag CRUD: rename propagates by id without rewriting pages', async () => {
  const store = countingStore();
  const laptop = device(store, 'device-laptop');
  const phone = device(store, 'device-phone');
  const created = await laptop.tags.createTag({
    id: 'tag-work', name: 'Work', icon: 'briefcase', color: 'blue',
  });
  assert.equal(created.status, 'created');
  assert.ok(store.paths().includes('tags/tag-work.json'));

  const page = laptop.createLocalPage({ id: 'page-1', title: 'Plan', lines: ['one'], tags: ['tag-work'] });
  await laptop.syncAll();
  const pageBefore = await store.base.read('pages/page-1.json');

  const renamed = await laptop.tags.updateTag('tag-work', { name: 'Job' });
  assert.equal(renamed.status, 'synced');
  const pageAfter = await store.base.read('pages/page-1.json');
  assert.deepEqual(pageAfter, pageBefore, 'rename writes no page file');
  assert.equal(parseTag((await store.base.read('tags/tag-work.json')).text).name, 'Job');

  // The other device learns the definition only on explicit
  // refresh or unknown-id sync; the assignment resolves by id.
  await phone.syncAll();
  assert.equal(phone.getLocal(page.id).tags[0], 'tag-work');
  await phone.whenTagsRefreshed();
  assert.equal(phone.tags.get('tag-work').name, 'Job');
});

test('delete guard blocks with count and zero writes; unassign-all is explicit', async () => {
  const store = countingStore();
  const laptop = device(store, 'device-laptop');
  await laptop.tags.createTag({ id: 'tag-home', name: 'Home' });
  laptop.createLocalPage({ id: 'page-1', lines: ['a'], tags: ['tag-home'] });
  laptop.createLocalPage({ id: 'page-2', lines: ['b'], tags: ['tag-home'] });
  await laptop.syncAll();

  const ledgerBefore = store.ledger.length;
  const blocked = await laptop.tags.deleteTag('tag-home');
  assert.equal(blocked.status, 'blocked');
  assert.equal(blocked.count, 2);
  assert.equal(store.ledger.length, ledgerBefore, 'blocked delete makes no requests');
  assert.equal(parseTag((await store.base.read('tags/tag-home.json')).text).deleted, false);
  assert.deepEqual(laptop.getLocal('page-1').tags, ['tag-home'],
    'assignments preserved until the explicit choice');

  const done = await laptop.tags.deleteTag('tag-home', { unassignAll: true });
  assert.equal(done.status, 'synced');
  assert.deepEqual(done.unassigned.sort(), ['page-1', 'page-2']);
  assert.equal(parseTag((await store.base.read('tags/tag-home.json')).text).deleted, true);
  assert.deepEqual(laptop.getLocal('page-1').tags, []);
  assert.deepEqual(laptop.tagHeldIssues(), []);
});

test('concurrent assign versus delete is held, preserved, then restored', async () => {
  const store = countingStore();
  const laptop = device(store, 'device-laptop');
  const phone = device(store, 'device-phone');
  await laptop.tags.createTag({ id: 'tag-urgent', name: 'Urgent' });
  const page = laptop.createLocalPage({ id: 'page-1', lines: ['a'] });
  await laptop.syncAll();
  await phone.syncAll();
  await phone.tags.refresh();

  // Laptop deletes (unassigned in its view) while the phone,
  // which has not refreshed definitions, assigns concurrently.
  assert.equal((await laptop.tags.deleteTag('tag-urgent')).status, 'synced');
  phone.setLocal({ ...phone.getLocal(page.id), tags: ['tag-urgent'] });
  await phone.syncAll();

  const synced = await laptop.syncAll();
  assert.deepEqual(synced.tagHeld, [{
    type: 'tag-deleted-assigned', tagId: 'tag-urgent', pageIds: ['page-1'],
  }]);
  assert.deepEqual(laptop.getLocal(page.id).tags, ['tag-urgent'],
    'assignment preserved, never orphaned or cascade-removed');

  // Explicit refresh on the phone surfaces the same held state.
  const refreshed = await phone.tags.refresh();
  assert.equal(refreshed.held.length, 1);

  const restored = await laptop.tags.restoreTag('tag-urgent');
  assert.equal(restored.status, 'synced');
  assert.deepEqual(laptop.tagHeldIssues(), []);
  assert.deepEqual(laptop.getLocal(page.id).tags, ['tag-urgent']);
});

test('held resolution by explicit unassign keeps the tombstone', async () => {
  const store = countingStore();
  const laptop = device(store, 'device-laptop');
  const phone = device(store, 'device-phone');
  await laptop.tags.createTag({ id: 'tag-old', name: 'Old' });
  const page = laptop.createLocalPage({ id: 'page-1', lines: ['a'] });
  await laptop.syncAll();
  await phone.syncAll();
  await phone.tags.refresh();
  await laptop.tags.deleteTag('tag-old');
  phone.setLocal({ ...phone.getLocal(page.id), tags: ['tag-old'] });
  await phone.syncAll();
  await laptop.syncAll();
  assert.equal(laptop.tagHeldIssues().length, 1);

  const result = await laptop.tags.unassignHeld('tag-old');
  assert.equal(result.status, 'unassigned');
  assert.deepEqual(laptop.getLocal(page.id).tags, []);
  assert.equal(parseTag((await store.base.read('tags/tag-old.json')).text).deleted, true);
  assert.deepEqual(laptop.tagHeldIssues(), []);
});

test('newly assigning a known deleted tag is held before upload', async () => {
  const store = countingStore();
  const laptop = device(store, 'device-laptop');
  await laptop.tags.createTag({ id: 'tag-gone', name: 'Gone' });
  const page = laptop.createLocalPage({ id: 'page-1', lines: ['a'] });
  await laptop.syncAll();
  await laptop.tags.deleteTag('tag-gone');
  const cloudBefore = await store.base.read('pages/page-1.json');

  laptop.setLocal({ ...laptop.getLocal(page.id), tags: ['tag-gone'] });
  const result = await laptop.pushPage(laptop.getLocal(page.id));
  assert.equal(result.status, 'conflict');
  assert.equal(result.reason, 'tag-deleted');
  assert.deepEqual(await store.base.read('pages/page-1.json'), cloudBefore,
    'nothing uploaded; local assignment preserved for the choice');
  assert.deepEqual(laptop.getLocal(page.id).tags, ['tag-gone']);
});

test('definition merge: independent fields merge, same field conflicts visibly', async () => {
  const store = countingStore();
  const laptop = device(store, 'device-laptop');
  const phone = device(store, 'device-phone');
  await laptop.tags.createTag({ id: 'tag-work', name: 'Work', color: 'blue' });
  await laptop.syncAll();
  await phone.tags.refresh();

  await laptop.tags.updateTag('tag-work', { name: 'Job' });
  const merged = await phone.tags.updateTag('tag-work', { icon: 'star' });
  assert.equal(merged.status, 'merged');
  assert.deepEqual([merged.tag.name, merged.tag.icon], ['Job', 'star']);

  await laptop.tags.refresh();
  await laptop.tags.updateTag('tag-work', { color: 'green' });
  const conflict = await phone.tags.updateTag('tag-work', { color: 'red' });
  assert.equal(conflict.status, 'conflict');
  assert.equal(conflict.conflicts[0].reason, 'tag-color-conflict');
  assert.equal(parseTag((await store.base.read('tags/tag-work.json')).text).color, 'green',
    'conflicting edit overwrites nothing');

  const resolved = await phone.tags.resolveConflict('tag-work', 'mine');
  assert.equal(resolved.status, 'synced');
  assert.equal(parseTag((await store.base.read('tags/tag-work.json')).text).color, 'red');
});

test('budgets: warm no-change 1, assign Push 3, remote assign Pull 2', async () => {
  const store = countingStore();
  const laptop = device(store, 'device-laptop');
  const phone = device(store, 'device-phone');
  await laptop.tags.createTag({ id: 'tag-a', name: 'A' });
  const page = laptop.createLocalPage({ id: 'page-1', lines: ['a'] });
  await laptop.syncAll();

  const warm = await laptop.syncAll();
  assert.deepEqual(warm.requests.ledger.map((entry) => entry.reason), ['pages-index'],
    'known definitions cost nothing; tags/ is never listed on normal sync');
  await phone.syncAll(); // registered device + unassigned page, like the live phone

  laptop.setLocal({ ...laptop.getLocal(page.id), tags: ['tag-a'] });
  const assigned = await laptop.syncAll();
  assert.deepEqual(assigned.requests.ledger.map((entry) => entry.reason).sort(),
    ['device-active-stat', 'page-write-put', 'pages-index'],
    'assigning an existing tag is an ordinary 3-request page Push');

  const firstSight = await phone.syncAll();
  assert.deepEqual(firstSight.requests.ledger.map((entry) => entry.reason),
    ['pages-index', 'page-read-content'],
    'remote tag/date Pull returns at 2 requests; definition label refreshes in background');
  assert.equal(firstSight.tagRefreshScheduled, true);
  assert.deepEqual(phone.getLocal(page.id).tags, ['tag-a'],
    'assignment is preserved before the definition label lands');
  await phone.whenTagsRefreshed();
  assert.equal(phone.tags.get('tag-a').name, 'A');
  laptop.setLocal({ ...laptop.getLocal(page.id), tags: [] });
  await laptop.syncAll();
  const pulled = await phone.syncAll();
  assert.deepEqual(pulled.requests.ledger.map((entry) => entry.reason),
    ['pages-index', 'page-read-content'],
    'remote unassign Pull is exactly 2 once the definition is known');
});

test('unknown tag id refreshes once, then warm sync returns to 1 request', async () => {
  const store = countingStore();
  const laptop = device(store, 'device-laptop');
  laptop.createLocalPage({ id: 'page-1', lines: ['a'], tags: ['tag-ghost'] });
  await laptop.syncAll(); // pushes the page; its own unknown id does not tax the Push
  const first = await laptop.syncAll();
  assert.deepEqual(first.requests.ledger.map((entry) => entry.reason), ['pages-index'],
    'a locally authored unknown id never taxes a later unrelated sync');
  assert.deepEqual(first.tagUnknownIds, ['tag-ghost'],
    'unknown id stays visible and preserved on the page');
  assert.deepEqual(laptop.getLocal('page-1').tags, ['tag-ghost']);

  const explicit = await laptop.tags.refresh();
  assert.deepEqual(explicit.unknownIds, ['tag-ghost'],
    'explicit refresh proves the definition absent; assignment still preserved');
  const warm = await laptop.syncAll();
  assert.deepEqual(warm.requests.ledger.map((entry) => entry.reason), ['pages-index'],
    'proved-absent ids do not tax every later sync');
});

test('explicit refresh budget: index plus changed definitions only', async () => {
  const store = countingStore();
  const laptop = device(store, 'device-laptop');
  const phone = device(store, 'device-phone');
  await laptop.tags.createTag({ id: 'tag-a', name: 'A' });
  await laptop.tags.createTag({ id: 'tag-b', name: 'B' });
  await laptop.syncAll();

  const first = await phone.tags.refresh();
  assert.deepEqual(first.requests.ledger.map((entry) => entry.reason).sort(),
    ['tag-read-content', 'tag-read-content', 'tags-index']);
  const warm = await phone.tags.refresh();
  assert.deepEqual(warm.requests.ledger.map((entry) => entry.reason), ['tags-index'],
    'warm explicit refresh with no change is one scoped index request');

  await laptop.tags.updateTag('tag-a', { name: 'A2' });
  const changed = await phone.tags.refresh();
  assert.deepEqual(changed.requests.ledger.map((entry) => entry.reason).sort(),
    ['tag-read-content', 'tags-index'],
    'only the changed definition is fetched');
  assert.equal(phone.tags.get('tag-a').name, 'A2');
});

test('tag operations record in recent-sync history as held/synced with ledger', () => {
  const history = appendSyncHistory([], {
    at: new Date().toISOString(), trigger: 'tag', outcome: 'held',
    totalMs: 3, pushed: 0, fetched: 0, held: 1, conflicts: 0,
    ledger: '0 req',
  });
  assert.equal(history[0].trigger, 'tag');
  assert.equal(history[0].outcome, 'held');
  assert.match(formatSyncHistoryEntry(history[0]), /tag · held/);
});

test('synced base unknown tag retries after refresh failure, then warm is 1', async () => {
  const store = countingStore();
  const laptop = device(store, 'device-laptop');
  let failTagsOnce = false;
  const phoneStore = {
    ...store,
    listEntries: async (prefix) => {
      if (prefix === 'tags/' && failTagsOnce) {
        failTagsOnce = false;
        store.ledger.push({
          reason: 'tags-index', method: 'GET', status: 0, durationMs: 1,
        });
        throw new Error('tag index unavailable');
      }
      return store.listEntries(prefix);
    },
  };
  const phone = device(phoneStore, 'device-phone');
  await phone.syncAll(); // presence only, before the page exists
  await laptop.tags.createTag({ id: 'tag-remote', name: 'Remote' });
  laptop.createLocalPage({ id: 'page-1', lines: ['a'], tags: ['tag-remote'] });
  await laptop.syncAll();
  failTagsOnce = true;
  const failed = await phone.syncAll();
  assert.deepEqual(failed.requests.ledger.map((entry) => entry.reason),
    ['pages-index', 'page-read-content'],
    'background tag failure never taxes or fails the page Pull');
  assert.equal(failed.tagRefreshScheduled, true);
  const backgroundFailure = await phone.whenTagsRefreshed();
  assert.match(backgroundFailure.warning, /could not refresh/);
  assert.match(phone.status().tagRefreshWarning, /could not refresh/);
  assert.equal(phone.tags.get('tag-remote'), null);
  assert.deepEqual(phone.getLocal('page-1').tags, ['tag-remote'],
    'assignment survives a failed definition refresh');

  // The page is now an unchanged synced base page. Its unknown
  // definition still earns the pending background refresh.
  const retried = await phone.syncAll();
  assert.deepEqual(retried.requests.ledger.map((entry) => entry.reason),
    ['pages-index'], 'retry is background; clean page sync stays 1 request');
  assert.equal(retried.tagRefreshScheduled, true);
  await phone.whenTagsRefreshed();
  assert.equal(phone.tags.get('tag-remote').name, 'Remote');
  assert.equal(phone.status().tagRefreshWarning, '');
  const warm = await phone.syncAll();
  assert.deepEqual(warm.requests.ledger.map((entry) => entry.reason), ['pages-index'],
    'known definition: warm no-change stays exactly 1 request');
});

test('proved-absent synced base tag is remembered; local unsynced tag is excluded', async () => {
  const store = countingStore();
  const laptop = device(store, 'device-laptop');
  const phone = device(store, 'device-phone');
  await phone.syncAll(); // presence only, before the page exists
  laptop.createLocalPage({ id: 'page-1', lines: ['a'], tags: ['tag-ghost'] });
  await laptop.syncAll();

  const first = await phone.syncAll();
  assert.deepEqual(first.requests.ledger.map((entry) => entry.reason),
    ['pages-index', 'page-read-content']);
  assert.equal(first.tagRefreshScheduled, true);
  const background = await phone.whenTagsRefreshed();
  assert.deepEqual(background.provedAbsentIds, ['tag-ghost']);
  const warm = await phone.syncAll();
  assert.deepEqual(warm.requests.ledger.map((entry) => entry.reason), ['pages-index'],
    'absent definition is remembered and never refreshes repeatedly');

  // A tag id added only by this device, first unsynced and then
  // pushed into its base, does not tax either sync.
  phone.setLocal({ ...phone.getLocal('page-1'), tags: ['tag-ghost', 'tag-mine'] });
  const pushed = await phone.syncAll();
  assert.equal(pushed.requests.ledger.some((entry) => entry.reason === 'tags-index'), false);
  const after = await phone.syncAll();
  assert.deepEqual(after.requests.ledger.map((entry) => entry.reason), ['pages-index']);
  assert.deepEqual(after.tagUnknownIds.sort(), ['tag-ghost', 'tag-mine']);
});

test('unassign-all overlaps guard with Pull and unassigns pages in parallel', async () => {
  const events = [];
  const writes = [];
  let activePushes = 0;
  let maxPushes = 0;
  const pages = Array.from({ length: 6 }, (_, at) =>
    createPage({ id: `page-${at}`, tags: ['tag-work'] }));
  const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const session = createTagSession({
    store: {
      ensureLayout: async () => {},
      stat: async () => { throw new Error('persisted item id must skip resolve'); },
      write: async (path, text, rev, options) => {
        writes.push({ path, rev, options });
        return { rev: 'rev-2', id: 'item-tag' };
      },
    },
    listPages: () => pages,
    pullPages: async () => { events.push('pull-start'); await delay(20); events.push('pull-end'); },
    requireActive: async () => { events.push('active-start'); await delay(20); events.push('active-end'); },
    pushPage: async (page) => {
      activePushes += 1; maxPushes = Math.max(maxPushes, activePushes);
      await delay(10); activePushes -= 1;
      return { status: 'synced', page };
    },
  });
  session.importState({
    entries: [{ tag: createTag({ id: 'tag-work', name: 'Work' }), rev: 'rev-1', id: 'item-tag' }],
  });
  const result = await session.deleteTag('tag-work', { unassignAll: true });
  assert.equal(result.status, 'synced');
  assert.equal(result.unassigned.length, 6);
  assert.ok(events.indexOf('active-start') < events.indexOf('pull-end'),
    'active guard overlaps Pull instead of following it serially');
  assert.ok(maxPushes > 1 && maxPushes <= 4,
    `page unassigns are bounded-parallel (saw ${maxPushes})`);
  assert.equal(writes[0].options.knownItemId, 'item-tag',
    'tombstone PUT reuses persisted item id, no resolve listing');
});

test('unassign-all writes nothing when the overlapped guard rejects', async () => {
  let pushes = 0;
  let writes = 0;
  const session = createTagSession({
    store: {
      ensureLayout: async () => {},
      write: async () => { writes += 1; return { rev: 'rev-2', id: 'item-tag' }; },
    },
    listPages: () => [createPage({ id: 'page-1', tags: ['tag-work'] })],
    pullPages: async () => {},
    requireActive: async () => { throw new Error('deactivated'); },
    pushPage: async () => { pushes += 1; return { status: 'synced' }; },
  });
  session.importState({
    entries: [{ tag: createTag({ id: 'tag-work', name: 'Work' }), rev: 'rev-1', id: 'item-tag' }],
  });
  await assert.rejects(
    session.deleteTag('tag-work', { unassignAll: true }), /deactivated/);
  assert.equal(pushes, 0, 'no page write before the guard passes');
  assert.equal(writes, 0, 'tag definition is not deleted');
});

test('legacy stored tokens are preserved; new writes are registered only', () => {
  const legacy = parseTag(JSON.stringify({
    schema: 1, id: 'tag-legacy', name: 'Legacy', icon: 'old icon', color: 'old-blue', deleted: false,
  }));
  assert.deepEqual([legacy.icon, legacy.color], ['old icon', 'old-blue']);
  assert.deepEqual(parseTag(serializeTag(legacy)), legacy);
  const merged = mergeTagDefinitions(legacy, { ...legacy, name: 'Renamed' }, legacy);
  assert.deepEqual([merged.tag.icon, merged.tag.color], ['old icon', 'old-blue']);
  assert.throws(() => createTag({ id: 'tag-x', name: 'X', color: 'red; background:url(x)' }),
    /unregistered color/);
  assert.throws(() => createTag({ id: 'tag-x', name: 'X', icon: 'free text icon' }),
    /unregistered icon/);
  assert.equal(createTag({ id: 'tag-x', name: 'X', icon: '⭐', color: 'teal' }).color, 'teal');
});

test('tag fields: schema 1/4 migrate on read, definitions and values round-trip', async () => {
  const legacyTag = parseTag(JSON.stringify({
    schema: 1, id: 'tag-work', name: 'Work', icon: null, color: null, deleted: false,
  }));
  assert.equal(legacyTag.schema, 2);
  assert.deepEqual(legacyTag.fields, [], 'schema 1 reads as no fields');
  const { parsePage, serializePage } = await import('../core/page.mjs');
  const legacyPage = parsePage(JSON.stringify({
    schema: 4, id: 'page-1', title: 'Plan', lines: ['Plan'], tags: ['tag-work'],
    deleted: false,
  }));
  assert.equal(legacyPage.schema, 5);
  assert.deepEqual(legacyPage.fieldValues, {}, 'schema 4 reads as no values');

  const tag = createTag({
    id: 'tag-work', name: 'Work',
    fields: [
      { id: 'field-due', name: 'Due', type: 'date' },
      { id: 'field-cost', name: 'Cost', type: 'number', futureHint: { unit: 'x' } },
      { id: 'field-link', name: 'Reference', type: 'link' },
      { id: 'field-done', name: 'Checked', type: 'checkbox' },
      { id: 'field-note', name: 'Note', type: 'text' },
    ],
    futureDefinitionExtra: 'kept',
  });
  assert.deepEqual(parseTag(serializeTag(tag)), tag,
    'field extras and future tag extras survive a round-trip');
  assert.throws(() => createTag({
    id: 'tag-x', name: 'X',
    fields: [{ id: 'field-a', name: 'A', type: 'sparkle' }],
  }), (error) => error.code === 'malformed-tag');
  assert.throws(() => createTag({
    id: 'tag-x', name: 'X',
    fields: [
      { id: 'field-a', name: 'A', type: 'text' },
      { id: 'field-a', name: 'B', type: 'text' },
    ],
  }), (error) => error.code === 'malformed-tag', 'duplicate field id rejected');

  const page = createPage({
    id: 'page-1', title: 'Plan', lines: ['Plan'], tags: ['tag-work'],
    fieldValues: {
      'tag-work': { 'field-cost': 12, 'field-done': true, 'field-gone': 'kept' },
      'tag-removed': { 'field-old': { nested: 'future' } },
    },
    futurePageExtra: 7,
  });
  assert.deepEqual(parsePage(serializePage(page)), page,
    'values for removed fields/tags and future extras are preserved');
});

test('tag fields merge: independent edits merge, divergence conflicts visibly', () => {
  const base = createTag({
    id: 'tag-work', name: 'Work',
    fields: [{ id: 'field-due', name: 'Due', type: 'date' }],
  });
  const added = {
    ...base,
    fields: [...base.fields, { id: 'field-cost', name: 'Cost', type: 'number' }],
  };
  const renamedField = {
    ...base, fields: [{ id: 'field-due', name: 'Deadline', type: 'date' }],
  };
  const merged = mergeTagDefinitions(base, added, renamedField);
  assert.equal(merged.ok, true);
  assert.deepEqual(merged.tag.fields.map((field) => field.name),
    ['Deadline', 'Cost'], 'independent field add and rename merge');

  const divergent = mergeTagDefinitions(base, renamedField, {
    ...base, fields: [{ id: 'field-due', name: 'When', type: 'date' }],
  });
  assert.equal(divergent.ok, false);
  assert.equal(divergent.conflicts[0].reason, 'tag-field-conflict');

  const deleteVsEdit = mergeTagDefinitions(
    base, { ...base, fields: [] }, renamedField);
  assert.equal(deleteVsEdit.ok, false);
  assert.equal(deleteVsEdit.conflicts[0].reason, 'tag-field-delete-vs-edit');

  const tagDeleteVsFieldEdit = mergeTagDefinitions(
    base, { ...base, deleted: true }, added);
  assert.equal(tagDeleteVsFieldEdit.ok, false);
  assert.equal(tagDeleteVsFieldEdit.conflicts[0].reason, 'tag-delete-vs-edit',
    'deleting the tag against adding a field conflicts');

  const sameIdAdded = mergeTagDefinitions(base, added, {
    ...base,
    fields: [...base.fields, { id: 'field-cost', name: 'Price', type: 'text' }],
  });
  assert.equal(sameIdAdded.ok, false, 'same field id added differently conflicts');
});

test('field values merge per tag and field; removal never deletes values', () => {
  const base = createPage({
    id: 'page-1', title: 'Plan', lines: ['Plan'], tags: ['tag-work'],
    fieldValues: { 'tag-work': { 'field-due': '2027-01-01', 'field-cost': 1 } },
  });
  const independent = mergePages(
    base,
    { ...base, fieldValues: { 'tag-work': { 'field-due': '2027-01-02', 'field-cost': 1 } } },
    { ...base, fieldValues: { 'tag-work': { 'field-due': '2027-01-01', 'field-cost': 2 } } },
  );
  assert.equal(independent.ok, true);
  assert.deepEqual(independent.page.fieldValues,
    { 'tag-work': { 'field-due': '2027-01-02', 'field-cost': 2 } });

  const divergent = mergePages(
    base,
    { ...base, fieldValues: { 'tag-work': { 'field-due': '2027-01-02', 'field-cost': 1 } } },
    { ...base, fieldValues: { 'tag-work': { 'field-due': '2027-01-03', 'field-cost': 1 } } },
  );
  assert.equal(divergent.ok, false);
  assert.equal(divergent.conflicts[0].reason, 'field-value-conflict');
  assert.equal(divergent.conflicts[0].field, 'tag-work/field-due');

  const clearVsEdit = mergePages(
    base,
    { ...base, fieldValues: { 'tag-work': { 'field-cost': 1 } } },
    { ...base, fieldValues: { 'tag-work': { 'field-due': '2027-01-03', 'field-cost': 1 } } },
  );
  assert.equal(clearVsEdit.ok, false, 'clearing against editing conflicts');
  assert.equal(clearVsEdit.conflicts[0].reason, 'field-value-conflict');

  const deleteVsFieldEdit = mergePages(
    base, { ...base, deleted: true },
    { ...base, fieldValues: { 'tag-work': { 'field-due': '2027-01-02', 'field-cost': 1 } } },
  );
  assert.equal(deleteVsFieldEdit.ok, false);
  assert.equal(deleteVsFieldEdit.conflicts[0].reason, 'delete-vs-edit');

  const unassigned = mergePages(base, { ...base, tags: [] }, base);
  assert.equal(unassigned.ok, true);
  assert.deepEqual(unassigned.page.fieldValues, base.fieldValues,
    'unassigning the tag preserves its stored values');
});

test('field value edit syncs at the ordinary page-edit request budget', async () => {
  const store = countingStore();
  const laptop = device(store, 'device-laptop');
  await laptop.tags.createTag({
    id: 'tag-work', name: 'Work',
    fields: [{ id: 'field-cost', name: 'Cost', type: 'number' }],
  });
  const page = laptop.createLocalPage({
    id: 'page-1', title: 'Plan', lines: ['Plan'], tags: ['tag-work'],
  });
  await laptop.syncAll();

  store.ledger.length = 0;
  laptop.setLocal({
    ...laptop.getLocal(page.id),
    fieldValues: { 'tag-work': { 'field-cost': 42 } },
  });
  await laptop.syncAll();
  const fieldEditRequests = store.ledger.length;
  const stored = JSON.parse((await store.base.read('pages/page-1.json')).text);
  assert.equal(stored.schema, 5);
  assert.deepEqual(stored.fieldValues, { 'tag-work': { 'field-cost': 42 } });

  store.ledger.length = 0;
  laptop.setLocal({ ...laptop.getLocal(page.id), lines: ['Plan', 'word'] });
  await laptop.syncAll();
  assert.equal(fieldEditRequests, store.ledger.length,
    'a field edit costs exactly what a word edit costs');
});
