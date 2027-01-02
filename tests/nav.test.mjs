// PIXIE tests: the navigation model and the list scopes.
// Pure rules only: what the sidebar shows, what a scope lists, and the
// words the list header uses for it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildNavModel } from '../features/pages/nav-model.mjs';
import { pagesInScope, scopeTitle } from '../features/pages/page-scope.mjs';

const tags = [
  { id: 'tag-task', name: 'release', color: 'green', task: true },
  { id: 'tag-pixie', name: 'pixie', color: 'accent', task: false },
  { id: 'tag-gone', name: 'gone', deleted: true, task: true },
];
const pages = [
  { id: 'page-folder', title: 'Projects', order: 1, tags: ['tag-pixie'] },
  { id: 'page-child-a', title: 'Child A', parentId: 'page-folder', order: 1, tags: ['tag-task'] },
  { id: 'page-child-b', title: 'Child B', parentId: 'page-folder', order: 2, tags: ['tag-pixie', 'tag-task'] },
  { id: 'page-loose', title: 'Loose page', order: 2, tags: [] },
  { id: 'page-deleted', title: 'Gone', order: 3, deleted: true, tags: ['tag-task'] },
];

test('a folder is a root page that holds other pages, with its child count', () => {
  const model = buildNavModel({ pages, tags });
  assert.deepEqual(model.folders.map((folder) => [folder.id, folder.count]), [['page-folder', 2]]);
});

test('home is the loose root pages, and a page with children is a folder instead', () => {
  const model = buildNavModel({ pages, tags });
  assert.deepEqual(model.home.map((page) => page.id), ['page-loose']);
  assert.equal(model.home.some((page) => page.id === 'page-folder'), false);
});

test('hashtags come from the tag definitions with live page counts', () => {
  const model = buildNavModel({ pages, tags });
  assert.deepEqual(model.hashtags.map((tag) => [tag.name, tag.count]),
    [['pixie', 2], ['release', 2]]);
  assert.deepEqual([...model.taskIds], ['tag-task']);
  assert.equal(model.taskCount, 2);
});

test('a deleted tag or page never reaches the navigation', () => {
  const model = buildNavModel({ pages, tags });
  assert.equal(model.hashtags.some((tag) => tag.name === 'gone'), false);
  assert.equal(model.home.some((page) => page.id === 'page-deleted'), false);
});

test('the home scope lists the loose root pages only', () => {
  const model = buildNavModel({ pages, tags });
  const rows = pagesInScope({ pages, model, scope: { kind: 'home', id: null } });
  assert.deepEqual(rows.map((page) => page.id), ['page-loose']);
});

test('a folder scope lists its children in order', () => {
  const model = buildNavModel({ pages, tags });
  const rows = pagesInScope({ pages, model, scope: { kind: 'folder', id: 'page-folder' } });
  assert.deepEqual(rows.map((page) => page.id), ['page-child-a', 'page-child-b']);
});

test('a hashtag scope lists every page carrying it', () => {
  const model = buildNavModel({ pages, tags });
  const rows = pagesInScope({ pages, model, scope: { kind: 'hashtag', id: 'tag-pixie' } });
  assert.deepEqual(rows.map((page) => page.id), ['page-folder', 'page-child-b']);
});

test('the tasks scope lists pages with a task tag, and one hashtag narrows it', () => {
  const model = buildNavModel({ pages, tags });
  assert.deepEqual(
    pagesInScope({ pages, model, scope: { kind: 'tasks', id: null } }).map((page) => page.id),
    ['page-child-a', 'page-child-b'],
  );
  assert.deepEqual(
    pagesInScope({ pages, model, scope: { kind: 'tasks', id: 'tag-pixie' } }).map((page) => page.id),
    ['page-child-b'],
  );
});

test('the hashtag list scope lists no pages of its own', () => {
  const model = buildNavModel({ pages, tags });
  assert.deepEqual(pagesInScope({ pages, model, scope: { kind: 'hashtags', id: null } }), []);
});

test('the list header names each scope', () => {
  const model = buildNavModel({ pages, tags });
  assert.equal(scopeTitle({ model, scope: { kind: 'home', id: null } }), 'Home');
  assert.equal(scopeTitle({ model, scope: { kind: 'folder', id: 'page-folder' } }), 'Projects');
  assert.equal(scopeTitle({ model, scope: { kind: 'hashtag', id: 'tag-pixie' } }), '#pixie');
  assert.equal(scopeTitle({ model, scope: { kind: 'tasks', id: null } }), 'Tasks');
  assert.equal(scopeTitle({ model, scope: { kind: 'hashtags', id: null } }), 'Hashtags');
});

test('a nested folder is a valid scope and lists its own children', () => {
  const nested = [
    { id: 'page-outer', title: 'Outer', order: 1, isFolder: true, tags: [] },
    { id: 'page-inner', title: 'Inner', parentId: 'page-outer', order: 1, isFolder: true, tags: [] },
    { id: 'page-leaf', title: 'Leaf', parentId: 'page-inner', order: 1, tags: [] },
  ];
  const model = buildNavModel({ pages: nested, tags });
  assert.deepEqual(model.folders.map((folder) => folder.id), ['page-inner', 'page-outer']);
  assert.deepEqual(model.folderRows.map((row) => [row.id, row.kind, row.depth]),
    [['page-outer', 'folder', 0], ['page-inner', 'folder', 1], ['page-leaf', 'page', 2]]);
  assert.deepEqual(
    pagesInScope({ pages: nested, model, scope: { kind: 'folder', id: 'page-inner' } })
      .map((page) => page.id),
    ['page-leaf'],
  );
  assert.equal(scopeTitle({ model, scope: { kind: 'folder', id: 'page-inner' } }), 'Inner');
});

test('orphan and cycle pages stay reachable without rewriting parents', () => {
  const broken = [
    { id: 'page-orphan', title: 'Orphan', parentId: 'page-missing', order: 1, tags: [] },
    { id: 'page-orphan-folder', title: 'Orphan folder', parentId: 'page-gone', order: 2, isFolder: true, tags: [] },
    { id: 'page-cycle-a', title: 'Cycle A', parentId: 'page-cycle-b', order: 3, tags: [] },
    { id: 'page-cycle-b', title: 'Cycle B', parentId: 'page-cycle-a', order: 4, tags: [] },
  ];
  const model = buildNavModel({ pages: broken, tags });
  assert.deepEqual(model.home.map((page) => page.id), ['page-orphan']);
  assert.deepEqual(model.folderRows.map((row) => row.id),
    ['page-orphan-folder', 'page-cycle-a', 'page-cycle-b']);
  assert.equal(broken[0].parentId, 'page-missing');
  assert.equal(broken[2].parentId, 'page-cycle-b');
});

test('task counter counts open task pages, not task tags or done pages', () => {
  const twoTaskTags = [
    { id: 'tag-a', name: 'a', task: true },
    { id: 'tag-b', name: 'b', task: true },
  ];
  const taskPages = [
    { id: 'page-1', title: 'One', order: 1, tags: ['tag-a', 'tag-b'] },
    { id: 'page-2', title: 'Two', order: 2, tags: ['tag-a'], taskDone: true },
    { id: 'page-3', title: 'Three', order: 3, tags: ['tag-b'] },
  ];
  const model = buildNavModel({ pages: taskPages, tags: twoTaskTags });
  assert.equal(model.taskCount, 2, 'two open pages, three open tag assignments');
  const rows = pagesInScope({
    pages: taskPages, model, scope: { kind: 'tasks', id: null },
  });
  assert.deepEqual(rows.map((page) => page.id),
    ['page-1', 'page-3', 'page-2'], 'open tasks first, done stays for Reopen');
});

test('search matches title, body and hashtag name on this device only', () => {
  const model = buildNavModel({ pages, tags });
  const search = (query) => pagesInScope({
    pages, model, scope: { kind: 'hashtags', id: null }, query,
  }).map((page) => page.id);
  assert.deepEqual(search('child a'), ['page-child-a']);
  assert.deepEqual(search('PIXIE'), ['page-folder', 'page-child-b'],
    'hashtag name matches across scopes');
  assert.deepEqual(search('gone'), [], 'deleted pages never search back in');
  assert.deepEqual(search('  '), [], 'blank search is the scope itself');
});
