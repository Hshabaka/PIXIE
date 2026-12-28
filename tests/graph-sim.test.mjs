// PIXIE tests: the live graph's motion, isolation and framing, seeded with a
// small page tree. Every rule is pure numbers, so a regression shows up as a
// moved dot, a lost node or a wrong scale rather than a screenshot nobody
// compares.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fitTarget } from '../features/graph/graph-fit.mjs';
import { isolationSet } from '../features/graph/graph-isolation.mjs';
import { initialPositions, settlePositions, stepPositions } from '../features/graph/graph-sim.mjs';

const nodes = [
  { id: 'home', kind: 'page', title: 'Home' },
  { id: 'work', kind: 'page', title: 'Work' },
  { id: 'task', kind: 'page', title: 'Task' },
  { id: 'tag:task', kind: 'tag', title: 'Task' },
];
// A parent edge runs from the parent to the child, the way buildGraph emits
// it: home -> work -> task.
const edges = [
  { from: 'home', to: 'work', kind: 'parent' },
  { from: 'work', to: 'task', kind: 'parent' },
  { from: 'task', to: 'tag:task', kind: 'tag' },
];

test('the same pages always open on the same ring', () => {
  const first = initialPositions(nodes);
  const second = initialPositions(nodes);
  assert.deepEqual([...first.entries()], [...second.entries()]);
  const radius = Math.hypot(first.get('home').x, first.get('home').y);
  assert.ok(radius > 0);
});

test('one step pushes two nodes apart and never moves a hidden one', () => {
  const positions = initialPositions(nodes);
  const before = { ...positions.get('home') };
  const hidden = { ...positions.get('tag:task') };
  stepPositions(nodes, edges, positions, { visible: (id) => id !== 'tag:task' });
  assert.notDeepEqual(positions.get('home'), before);
  assert.deepEqual(positions.get('tag:task'), hidden);
});

test('a tag line rests longer than a parent line', () => {
  const rest = (kind) => {
    const positions = new Map([
      ['a', { x: 0, y: 0, vx: 0, vy: 0 }],
      ['b', { x: 200, y: 0, vx: 0, vy: 0 }],
    ]);
    const pair = [{ id: 'a', kind: 'page' }, { id: 'b', kind: 'page' }];
    for (let i = 0; i < 400; i += 1) {
      stepPositions(pair, [{ from: 'a', to: 'b', kind }], positions, { alpha: 0.5 });
    }
    return Math.abs(positions.get('b').x - positions.get('a').x);
  };
  assert.ok(rest('tag') > rest('parent'));
});

test('settling leaves no motion behind', () => {
  const positions = initialPositions(nodes);
  settlePositions(nodes, edges, positions);
  for (const spot of positions.values()) {
    assert.equal(spot.vx, 0);
    assert.equal(spot.vy, 0);
  }
});

test('isolation keeps the chain, the subtree and the tags of kept pages', () => {
  const set = isolationSet(nodes, edges, 'work');
  assert.deepEqual(set.keys.sort(), ['home', 'tag:task', 'task', 'work']);
  assert.equal(set.edges.length, 3);
  const only = isolationSet(nodes, edges, 'task');
  assert.deepEqual(only.keys.sort(), ['home', 'tag:task', 'task', 'work']);
  assert.deepEqual(isolationSet(nodes, edges, 'missing').keys, []);
});

test('isolation of a fan keeps every child and their subtrees', () => {
  // One parent with three children, and a grandchild under the middle one:
  // the shape that exposed the inverted parent map, where a fan collapsed to
  // a single child because each edge overwrote the last.
  const fanNodes = ['h', 'a', 'b', 'c', 'd'].map((id) => ({ id, kind: 'page', title: id }));
  const fanEdges = [
    { from: 'h', to: 'a', kind: 'parent' },
    { from: 'h', to: 'b', kind: 'parent' },
    { from: 'h', to: 'c', kind: 'parent' },
    { from: 'b', to: 'd', kind: 'parent' },
  ];
  const set = isolationSet(fanNodes, fanEdges, 'h');
  assert.deepEqual(set.keys.sort(), ['a', 'b', 'c', 'd', 'h']);
  assert.equal(set.edges.length, 4);
  const leaf = isolationSet(fanNodes, fanEdges, 'd');
  assert.deepEqual(leaf.keys.sort(), ['b', 'd', 'h']);
  assert.equal(leaf.edges.length, 2);
});

test('a tag node isolates every page carrying it', () => {
  const set = isolationSet(nodes, edges, 'tag:task');
  assert.ok(set.keys.includes('task'));
  assert.ok(set.keys.includes('home'));
});

test('fit centres the picture inside its card', () => {
  const positions = new Map([
    ['a', { x: -100, y: -50 }],
    ['b', { x: 100, y: 50 }],
  ]);
  const fit = fitTarget(positions, { width: 400, height: 300 });
  assert.equal(fit.cx, 0);
  assert.equal(fit.cy, 0);
  assert.ok(fit.k > 0 && fit.k <= 2.2);
});
