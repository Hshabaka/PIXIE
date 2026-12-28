// PIXIE tests: the graph's small parts on their own, with plain data and a
// fake canvas where a DOM would normally be needed. Each module is exercised
// through its own exports, so a change in one file fails its own test rather
// than a screenshot nobody compares.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createPage } from '../core/page.mjs';
import { buildGraph } from '../features/graph/graph-edges.mjs';
import { ROOT_ID, anchorOf, isRoot, rootNode } from '../features/graph/graph-root.mjs';
import { hitTest } from '../ui/graph/graph-hit.mjs';
import { hiddenIds, isolateFor } from '../ui/graph/graph-isolate.mjs';
import { buildSnapshot } from '../ui/graph/graph-snapshot.mjs';
import { attachKeys } from '../ui/graph/graph-keys.mjs';
import { createLoop } from '../ui/graph/graph-loop.mjs';
import { createDrag } from '../ui/graph/graph-drag.mjs';
import { announce } from '../ui/graph/graph-input.mjs';

const nodes = [
  { id: 'root', kind: 'root', title: 'Home' },
  { id: 'a', kind: 'page', title: 'A' },
  { id: 'b', kind: 'page', title: 'B' },
  { id: 'tag:x', kind: 'tag', title: '# X' },
];
const edges = [
  { from: 'root', to: 'a', kind: 'parent' },
  { from: 'a', to: 'b', kind: 'parent' },
  { from: 'b', to: 'tag:x', kind: 'tag' },
];

test('the root is a fixed anchor, never a page', () => {
  assert.equal(ROOT_ID, 'root');
  assert.equal(isRoot('root'), true);
  assert.equal(isRoot('a'), false);
  const root = rootNode('neutral');
  assert.equal(root.kind, 'root');
  assert.equal(root.title, 'Home');
  assert.equal(root.colorToken, 'neutral');
  assert.equal(anchorOf({ id: 'a', parentId: null }, new Set()), 'root');
  assert.equal(anchorOf({ id: 'a', parentId: 'gone' }, new Set()), 'root');
  assert.equal(anchorOf({ id: 'a', parentId: 'b' }, new Set(['b'])), 'b');
});

test('the anchor holds when pages are renamed, deleted or reordered', () => {
  const pages = [
    createPage({ id: 'home', title: 'Home', order: 0 }),
    createPage({ id: 'work', title: 'Work', parentId: 'home', order: 1 }),
    createPage({ id: 'loose', title: 'Loose', order: 9 }),
  ];
  const variants = [
    pages.map((page) => ({ ...page, title: `${page.title}!` })),
    pages.map((page) => ({ ...page, order: (page.order ?? 0) + 5 })),
    pages.filter((page) => page.id !== 'home'),
    [...pages].reverse(),
  ];
  for (const variant of variants) {
    const graph = buildGraph(variant, []);
    const roots = graph.nodes.filter((node) => node.kind === 'root');
    assert.equal(roots.length, 1);
    assert.equal(roots[0].title, 'Home');
    assert.ok(graph.edges.some((edge) => edge.kind === 'parent' && edge.from === 'root'));
  }
});

test('a hit lands on the nearest dot and ignores hidden ones', () => {
  const positions = new Map([
    ['a', { x: 0, y: 0 }], ['b', { x: 100, y: 0 }],
  ]);
  const view = { k: 1, x: 0, y: 0 };
  assert.equal(hitTest(nodes, positions, view, { x: 2, y: 2 }), 'a');
  assert.equal(hitTest(nodes, positions, view, { x: 98, y: 1 }), 'b');
  assert.equal(hitTest(nodes, positions, view, { x: 50, y: 50 }), null);
  assert.equal(hitTest(nodes, positions, view, { x: 2, y: 2 }, new Set(['a'])), null);
});

test('isolation names the hidden ids and the seed it came from', () => {
  assert.equal(isolateFor(nodes, edges, null), null);
  const isolated = isolateFor(nodes, edges, 'a');
  assert.equal(isolated.seed, 'a');
  assert.ok(isolated.keys.includes('a'));
  assert.ok(isolated.keys.includes('root'));
  const hidden = hiddenIds(nodes, isolated);
  assert.equal(hidden.has('a'), false);
  assert.equal(hidden.has('root'), false);
  assert.equal(hiddenIds(nodes, null), null);
});

test('the snapshot reports what is drawn without touching the canvas', () => {
  const positions = new Map(nodes.map((node, index) => [node.id, { x: index, y: index * 2 }]));
  const state = { focusId: 'a', selectedId: 'a', isolated: null, alpha: 0.5 };
  const view = { k: 2, x: 1, y: 1 };
  const full = buildSnapshot({
    nodes, edges, positions, hidden: null, state, view,
  });
  assert.deepEqual(full.visible, ['root', 'a', 'b', 'tag:x']);
  assert.equal(full.edges.length, 3);
  assert.deepEqual(full.positions.a, { x: 1, y: 2 });
  assert.equal(full.selectedId, 'a');
  const narrowed = buildSnapshot({
    nodes, edges, positions, hidden: new Set(['b']), state, view,
  });
  assert.deepEqual(narrowed.visible, ['root', 'a', 'tag:x']);
  assert.deepEqual(narrowed.edges, ['root>a:parent']);
});

test('keys travel, Enter opens a page and never opens the root', () => {
  const listeners = {};
  const canvas = {
    addEventListener: (type, fn) => { listeners[type] = fn; },
    removeEventListener: () => {},
  };
  const positions = new Map([
    ['root', { x: 0, y: 0 }], ['a', { x: 10, y: 0 }], ['b', { x: 20, y: 0 }],
  ]);
  const state = { focusId: 'a', selectedId: 'a' };
  const selected = [];
  const opened = [];
  // select() is the mount's own: it moves selection and focus and then paints.
  const detach = attachKeys(canvas, {
    nodes,
    positions,
    state,
    select: (id) => { selected.push(id); state.selectedId = id; state.focusId = id; },
    onOpen: (id) => { opened.push(id); },
  });
  const event = (key) => ({ key, preventDefault() {} });
  listeners.keydown(event('ArrowRight'));
  assert.deepEqual(selected, ['b']);
  listeners.keydown(event('Enter'));
  assert.deepEqual(opened, ['b']);
  state.selectedId = 'root';
  listeners.keydown(event('Enter'));
  assert.deepEqual(opened, ['b'], 'the root is not a page to open');
  detach();
});

test('the loop steps on real time, stops at the floor and settles in one go', () => {
  const frames = [];
  globalThis.requestAnimationFrame = (fn) => { frames.push(fn); return frames.length; };
  globalThis.cancelAnimationFrame = () => {};
  const state = { alpha: 0.72, dragId: null, dragTo: null };
  const positions = new Map([['a', { x: 0, y: 0, vx: 0, vy: 0 }], ['b', { x: 50, y: 0, vx: 0, vy: 0 }]]);
  const loop = createLoop({
    nodes: nodes.filter((node) => node.id === 'a' || node.id === 'b'),
    edges: [{ from: 'a', to: 'b', kind: 'parent' }],
    positions, state, onFrame: () => {},
  });
  loop.wake();
  const start = state.alpha;
  frames.shift()(16);
  assert.ok(state.alpha < start);
  loop.settle();
  assert.equal(state.alpha, 0.025);
  loop.stop();
});

test('the announcement names a tag once, with one hash', () => {
  const live = { textContent: '' };
  announce(live, { kind: 'tag', title: '# Task' }, 2, 3);
  assert.equal((live.textContent.match(/#/g) ?? []).length, 1);
  assert.match(live.textContent, /# Task, tag, 3 of 3/);
  announce(live, { kind: 'root', title: 'Home' }, 0, 3);
  assert.match(live.textContent, /Home, root, 1 of 3\./);
  assert.doesNotMatch(live.textContent, /Press Enter/);
  announce(live, { kind: 'page', title: 'Aurora' }, 1, 3);
  assert.match(live.textContent, /Aurora, page, 2 of 3\. Press Enter to open\./);
});

test('the drag machine separates a tap from a drag and eases the held dot', () => {
  const positions = new Map([['a', { x: 0, y: 0, vx: 0, vy: 0 }]]);
  const state = { alpha: 0.025, dragId: null, dragFrom: null, dragTo: null, dragMoved: false };
  const drag = createDrag({ state, positions, view: () => ({ k: 2, x: 10, y: 0 }) });
  drag.press('a');
  assert.equal(drag.move({ x: 12, y: 0 }), false, 'a 2px wobble is still a tap');
  assert.equal(state.dragMoved, false);
  assert.equal(drag.move({ x: 40, y: 0 }), true, 'real travel becomes a drag');
  assert.equal(state.dragMoved, true);
  assert.ok(state.alpha >= 0.45, 'a drag wakes the picture');
  // The held dot eases toward the pointer instead of jumping to it.
  assert.equal(drag.follow(), true);
  assert.ok(positions.get('a').x > 0 && positions.get('a').x < state.dragTo.x);
  const held = positions.get('a').x;
  drag.follow();
  assert.ok(positions.get('a').x > held);
  assert.deepEqual(drag.release(), { id: 'a', moved: true });
  assert.equal(drag.follow(), false, 'nothing is held after release');
  drag.press('a');
  drag.move({ x: 13, y: 0 });
  assert.deepEqual(drag.release(), { id: 'a', moved: false });
});
