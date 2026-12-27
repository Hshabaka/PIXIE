// PIXIE tests: Home outline model and Theme token division.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildOutlineRows, tagColorToken } from '../features/pages/outline-model.mjs';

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
  ]) assert.ok(theme.includes(token), token);
  assert.match(theme, /border-bottom-left-radius: var\(--pixie-connector-elbow-radius\)/);
  for (const file of ['connector', 'row-dot', 'selection-circle', 'row-arrow', 'outline-row', 'home-outline']) {
    const text = readFileSync(new URL(`../ui/outline/${file}.mjs`, import.meta.url), 'utf8');
    assert.doesNotMatch(text, /#[0-9a-fA-F]{3,8}\b|\b\d+(?:\.\d+)?px\b|style\s*=/, file);
  }
});
