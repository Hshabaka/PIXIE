// PIXIE tests: Home outline model and Theme token division.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildOutlineRows, tagColorToken } from '../features/pages/outline-model.mjs';
import {
  buildOutlineActionState, planOutlineAction,
} from '../features/pages/outline-actions.mjs';

const page = (id, extra = {}) => ({
  id, title: id, lines: [], tags: [], parentId: null, order: 0,
  deleted: false, ...extra,
});

test('outline rows: tree order, depth, guides, focus subtree', () => {
  const pages = [
    page('root-b', { order: 2 }),
    page('root-a', { order: 1 }),
    page('child-1', { parentId: 'root-a', order: 1 }),
    page('child-2', { parentId: 'root-a', order: 2 }),
    page('grand', { parentId: 'child-1' }),
    page('gone', { parentId: 'root-a', deleted: true }),
  ];
  const rows = buildOutlineRows(pages, []);
  assert.deepEqual(rows.map((row) => [row.id, row.depth]), [
    ['root-a', 0], ['child-1', 1], ['grand', 2],
    ['child-2', 1], ['root-b', 0],
  ]);
  assert.equal(rows.find((row) => row.id === 'grand').guides[0], true);
  assert.equal(rows.find((row) => row.id === 'child-2').isLast, true);
  assert.deepEqual(
    buildOutlineRows(pages, [], { focusId: 'child-1' }).map((row) => row.id),
    ['child-1', 'grand']);
});

test('row dot color is the first live assigned tag color token', () => {
  const tags = [
    { id: 'tag-task', name: 'Task', color: 'green', deleted: false },
    { id: 'tag-fix', name: 'Fix', color: 'violet', deleted: false },
    { id: 'tag-old', name: 'Old', color: 'red', deleted: true },
  ];
  const rows = buildOutlineRows([
    page('a', { tags: ['tag-old', 'tag-task', 'tag-fix'] }),
    page('b', { tags: [] }),
    page('c', { tags: ['tag-fix'] }),
  ], tags);
  assert.equal(rows[0].dotColorToken, 'green');
  assert.equal(rows[0].dotTagName, 'Task');
  assert.equal(rows[1].dotColorToken, 'neutral');
  assert.equal(rows[2].dotColorToken, 'violet');
  assert.equal(tagColorToken('purple'), 'violet');
  assert.equal(tagColorToken('not-a-color'), 'neutral');
});

test('theme owns one-token outline changes; UI holds no visual values', () => {
  const theme = readFileSync(new URL('../theme/pixie-theme.css', import.meta.url), 'utf8');
  for (const token of [
    '--pixie-connector-color', '--pixie-connector-width',
    '--pixie-connector-elbow-radius', '--pixie-outline-indent',
    '--pixie-row-dot-size', '--pixie-tag-green', '--pixie-tag-violet',
    '--pixie-select-circle-size', '--pixie-select-icon',
    '--pixie-row-arrow-size', '--pixie-row-arrow-color',
    '--pixie-row-dot-root-size', '--pixie-edit-bar-bg',
    '--pixie-edit-button-radius', '--pixie-edit-icon-size',
  ]) assert.ok(theme.includes(token), token);
  assert.match(theme, /border-bottom-left-radius: var\(--pixie-connector-elbow-radius\)/);
  for (const file of ['connector', 'row-dot', 'row-tag', 'selection-circle', 'row-arrow',
      'outline-row', 'row-meta', 'edit-bar', 'home-outline']) {
    const text = readFileSync(new URL(`../ui/outline/${file}.mjs`, import.meta.url), 'utf8');
    assert.doesNotMatch(text, /#[0-9a-fA-F]{3,8}\b|\b\d+(?:\.\d+)?px\b|style\s*=/, file);
  }
});

test('outline edit bar state: availability, move targets, tag options', () => {
  const pages = [
    page('root-a', { order: 1 }),
    page('child-1', { parentId: 'root-a', order: 1, tags: ['tag-task'] }),
    page('child-2', { parentId: 'root-a', order: 2 }),
    page('root-b', { order: 2 }),
  ];
  const tags = [
    { id: 'tag-task', name: 'Task', icon: 'check', color: 'green', deleted: false },
    { id: 'tag-old', name: 'Old', color: 'red', deleted: true },
  ];
  const state = buildOutlineActionState(pages, 'child-2', tags);
  assert.equal(state.canOutdent, true);
  assert.equal(state.canIndent, true);
  assert.equal(state.canUp, true);
  assert.equal(state.canDown, false);
  assert.equal(state.canDelete, true);
  assert.deepEqual(state.moveTargets.map((target) => target.id),
    [null, 'root-a', 'child-1', 'root-b']);
  assert.equal(state.moveTargets.find((target) => target.id === 'root-a').current, true);
  assert.deepEqual(state.tagOptions.map((tag) => [tag.id, tag.assigned]),
    [['tag-task', false]]);
  const first = buildOutlineActionState(pages, 'child-1', tags);
  assert.equal(first.canIndent, false);
  assert.equal(first.canUp, false);
  assert.equal(first.tagOptions[0].assigned, true);
  assert.equal(buildOutlineActionState(pages, 'root-a', tags).canOutdent, false);
});

test('outline actions: outdent, indent, move, up/down, tag, delete', () => {
  const pages = [
    page('root-a', { order: 1 }),
    page('child-1', { parentId: 'root-a', order: 1 }),
    page('child-2', { parentId: 'root-a', order: 2, tags: ['tag-old'] }),
    page('root-b', { order: 2 }),
  ];
  const tags = [
    { id: 'tag-task', name: 'Task', color: 'green', deleted: false },
  ];
  const outdent = planOutlineAction(pages, 'child-2', 'outdent');
  assert.equal(outdent.updates[0].parentId, null);
  assert.ok(outdent.updates[0].order > 1 && outdent.updates[0].order < 2);
  const indent = planOutlineAction(pages, 'child-2', 'indent');
  assert.equal(indent.updates[0].parentId, 'child-1');
  assert.equal(planOutlineAction(pages, 'child-1', 'indent'), null);
  const move = planOutlineAction(pages, 'child-2', 'move', 'root-b');
  assert.equal(move.updates[0].parentId, 'root-b');
  assert.equal(planOutlineAction(pages, 'root-a', 'move', 'child-1'), null);
  assert.equal(planOutlineAction(pages, 'child-2', 'move', 'root-a'), null);
  const up = planOutlineAction(pages, 'child-2', 'up');
  assert.deepEqual(up.updates.map((update) => [update.id, update.order]),
    [['child-2', 1], ['child-1', 2]]);
  assert.equal(planOutlineAction(pages, 'child-2', 'down'), null);
  const tagged = planOutlineAction(pages, 'child-2', 'tag', 'tag-task', tags);
  assert.deepEqual(tagged.updates[0].tags, ['tag-old', 'tag-task']);
  const untagged = planOutlineAction(
    [{ ...pages[2], tags: ['tag-old', 'tag-task'] }], 'child-2', 'tag', 'tag-task', tags);
  assert.deepEqual(untagged.updates[0].tags, ['tag-old']);
  assert.deepEqual(planOutlineAction(pages, 'child-2', 'delete'),
    { delete: true, updates: [] });
});

test('outline actions: equal orders renumber only the sibling group', () => {
  const pages = [
    page('a', { order: 0 }), page('b', { order: 0 }), page('c', { order: 0 }),
  ];
  const down = planOutlineAction(pages, 'a', 'down');
  assert.deepEqual(down.updates.map((update) => [update.id, update.order]),
    [['b', 1], ['a', 2], ['c', 3]]);
});

test('clean home: editor only in focused page, delete only edit bar', () => {
  const index = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  for (const gone of ['id="new-page"', 'id="save-local"', 'id="push-page"',
      'id="delete-page"', 'id="page-select"', 'id="page-icon"',
      'id="page-parent"', 'id="page-order"', 'id="page-tags"']) {
    assert.ok(!index.includes(gone), gone);
  }
  assert.ok(index.includes('id="focused-editor"'));
  assert.ok(index.indexOf('id="focused-editor"') < index.indexOf('id="home-outline"'));
  const theme = readFileSync(new URL('../theme/pixie-theme.css', import.meta.url), 'utf8');
  assert.match(theme, /--pixie-connector-width: 0\.75px/);
  assert.match(theme, /--pixie-connector-color: #262d40/);
});

test('row metadata model and selected circle have no check', () => {
  const rows = buildOutlineRows([
    page('a', { date: '2027-01-07', reminderAt: '2027-01-07T11:00:00.000Z', repeat: 'weekly' }),
  ], []);
  assert.equal(rows[0].repeat, 'weekly');
  const theme = readFileSync(new URL('../theme/pixie-theme.css', import.meta.url), 'utf8');
  assert.doesNotMatch(theme, /\\2713/);
  assert.match(theme, /-webkit-line-clamp: 2/);
  assert.match(theme, /\.outline-edit-bar \{[\s\S]*?margin-inline: auto;/);
  assert.match(theme, /--pixie-meta-active:/);
});

test('design division: icons single-sourced, panels styled, tokens decoupled', () => {
  const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
  for (const file of ['ui/outline/edit-bar.mjs', 'ui/outline/row-meta.mjs']) {
    assert.doesNotMatch(read(file), /const ICONS|createElementNS/,
      `${file} must use ui/icons.mjs, not define icon shapes`);
    assert.match(read(file), /from '\.\.\/icons\.mjs'/);
  }
  assert.doesNotMatch(read('index.html'), /<svg/, 'no inline icon shapes in index');
  const theme = read('theme/pixie-theme.css');
  assert.match(theme, /^\.conflict-panel \{/m,
    'quarantine and conflict panels share styled class');
  assert.doesNotMatch(theme, /tag-assign|test-inputs|relation-inputs/,
    'dead/stale editor classes removed');
  assert.match(theme, /--pixie-meta-icon-stroke:/);
  assert.match(theme, /\.outline-meta-icon \{[^}]*var\(--pixie-meta-icon-stroke\)/s);
  assert.equal((theme.match(/--tag-color: var\(--pixie-tag-/g) ?? []).length, 8,
    'tag color mapped once per token for dot/pill/toggle');
});

test('settings division: one theme section, derived pills, owned controls', () => {
  const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
  const theme = read('theme/pixie-theme.css');
  assert.equal((theme.match(/^\.settings-tab \{/gm) ?? []).length, 1,
    'Settings tab styled once, no appended override block');
  assert.equal((theme.match(/--pixie-settings-rail:/g) ?? []).length, 2,
    'rail token once plus its mobile value');
  assert.doesNotMatch(theme, /settings-group|settings-toggle|settings-automatic/,
    'dead pre-parity Settings classes removed');
  const index = read('index.html');
  for (const id of ['account-pill', 'onedrive-pill', 'device-pill', 'dropbox-pill']) {
    assert.match(index, new RegExp(`id="${id}" class="settings-status">● Checking`));
  }
  assert.doesNotMatch(index, /settings-status" data-tone="ok">● (Connected|Ready|Active)/,
    'status pills derive from live state, never hardcoded ok');
  const render = read('ui/app/settings-render.mjs');
  assert.match(render, /renderDeletedPages\(el\['deleted-list'\]/);
  assert.match(render, /previousElementSibling[\s\S]*?'On' : 'Off'/);
  assert.doesNotMatch(render, /automationSummary|deletedSummary|tagSummary/,
    'no descriptive summaries computed then discarded');
  const home = read('ui/app/home-render.mjs');
  assert.doesNotMatch(home, /renderDeletedPages|deletedPageRows|el\.snapshot\.disabled|el\['dropbox-connect'\]\.disabled/,
    'Home render does not own Settings controls or Deleted list');
  assert.doesNotMatch(read('features/settings/settings-model.mjs'),
    /settingsSections\(state|void state/,
    'section registry takes no fake state input');
});
