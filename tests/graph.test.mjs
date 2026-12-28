// PIXIE tests: the graph model and its layout, seeded with the demo
// shape the mockup draws. Every rule here is pure, so a regression
// shows up as a changed node, edge or coordinate rather than a
// screenshot nobody compares.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createPage } from '../core/page.mjs';
import { buildGraph, EDGE_KINDS } from '../features/graph/graph-edges.mjs';
import {
  fitScale, fitWidth, layoutGraph,
} from '../features/graph/graph-layout.mjs';

const tags = [
  { id: 'tag-design', name: 'Design', color: 'violet' },
  { id: 'tag-work', name: 'Work', color: 'teal' },
  { id: 'tag-gone', name: 'Gone', color: 'amber', deleted: true },
];

const pages = [
  createPage({ id: 'home', title: 'Home', order: 1 }),
  createPage({ id: 'aurora', title: 'Aurora', parentId: 'home', order: 1, tags: ['tag-design'] }),
  createPage({ id: 'german', title: 'German', parentId: 'home', order: 2 }),
  createPage({ id: 'wire', title: 'Wireframes', parentId: 'aurora', order: 1, tags: ['tag-design'] }),
  createPage({ id: 'icons', title: 'Icons', parentId: 'aurora', order: 2, tags: ['tag-design'] }),
  createPage({ id: 'research', title: 'Research', parentId: 'german', order: 1, tags: ['tag-work'] }),
  createPage({ id: 'reading', title: 'Reading', links: ['home'], order: 9 }),
  { ...createPage({ id: 'gone', title: 'Gone page' }), deleted: true },
];

test('nodes are pages plus one node per tag that a page carries', () => {
  const graph = buildGraph(pages, tags);
  const pageNodes = graph.nodes.filter((node) => node.kind === 'page');
  const tagNodes = graph.nodes.filter((node) => node.kind === 'tag');
  assert.deepEqual(pageNodes.map((node) => node.id).sort(),
    ['aurora', 'german', 'home', 'icons', 'reading', 'research', 'wire']);
  assert.deepEqual(tagNodes.map((node) => node.id).sort(), ['tag:tag-design', 'tag:tag-work']);
  assert.equal(tagNodes[0].title, '# Design');
  assert.equal(tagNodes.find((node) => node.tagId === 'tag-work').colorToken, 'teal');
});

test('a deleted tag and a deleted page never reach the graph', () => {
  const graph = buildGraph(pages, tags);
  assert.equal(graph.nodes.some((node) => node.id === 'gone'), false);
  assert.equal(graph.nodes.some((node) => node.id === 'tag:tag-gone'), false);
});

test('parent edges follow the stored parent and skip a missing one', () => {
  const graph = buildGraph(pages, tags);
  const parents = graph.edges.filter((edge) => edge.kind === 'parent')
    .map((edge) => `${edge.from}>${edge.to}`).sort();
  assert.deepEqual(parents, ['aurora>icons', 'aurora>wire', 'german>research', 'home>aurora', 'home>german']);
});

test('tag edges join a page to its tag node, once per pair', () => {
  const graph = buildGraph(pages, tags);
  const tagEdges = graph.edges.filter((edge) => edge.kind === 'tag')
    .map((edge) => `${edge.from}>${edge.to}`).sort();
  assert.deepEqual(tagEdges, [
    'aurora>tag:tag-design', 'icons>tag:tag-design', 'research>tag:tag-work', 'wire>tag:tag-design',
  ]);
});

test('reference edges come from stored links and never double', () => {
  const graph = buildGraph(pages, [
    ...pages,
    createPage({ id: 'twin', title: 'Twin', links: ['reading', 'home'] }),
  ], {});
  const refs = buildGraph([...pages, createPage({ id: 'twin', title: 'Twin', links: ['reading', 'home'] })], tags)
    .edges.filter((edge) => edge.kind === 'reference')
    .map((edge) => `${edge.from}>${edge.to}`).sort();
  assert.deepEqual(refs, ['reading>home', 'twin>home', 'twin>reading']);
  assert.equal(graph.edges.length > 0, true);
});

test('a filter drops its edges and the nodes only it needed', () => {
  const withoutTags = buildGraph(pages, tags, { kinds: ['parent', 'reference'] });
  assert.equal(withoutTags.edges.some((edge) => edge.kind === 'tag'), false);
  assert.equal(withoutTags.nodes.some((node) => node.kind === 'tag'), false);
  const withoutRefs = buildGraph(pages, tags, { kinds: ['parent', 'tag'] });
  assert.equal(withoutRefs.edges.some((edge) => edge.kind === 'reference'), false);
  assert.deepEqual(EDGE_KINDS, ['parent', 'tag', 'reference']);
});

test('layout is deterministic and puts a parent over its children', () => {
  const graph = buildGraph(pages, tags);
  const first = layoutGraph(graph);
  const second = layoutGraph(graph);
  assert.deepEqual(first.positions, second.positions);
  const at = (id) => first.positions.find((spot) => spot.id === id);
  assert.ok(at('home').y < at('aurora').y);
  assert.ok(at('aurora').y < at('wire').y);
  const children = [at('wire').x, at('icons').x];
  const middle = (Math.min(...children) + Math.max(...children)) / 2;
  assert.ok(Math.abs(at('aurora').x - middle) < 1e-9);
});

test('a tag node sits below the pages that carry it and clear of them', () => {
  const graph = buildGraph(pages, tags);
  const { positions } = layoutGraph(graph);
  const design = positions.find((spot) => spot.id === 'tag:tag-design');
  const members = ['aurora', 'wire', 'icons'].map((id) => positions.find((spot) => spot.id === id));
  assert.ok(design.y > Math.max(...members.map((spot) => spot.y)));
  for (const member of members) {
    assert.ok(Math.abs(design.x - member.x) > 0.001 || Math.abs(design.y - member.y) > 0.001);
  }
});

test('a narrow card narrows the label slots instead of scrolling', () => {
  const graph = buildGraph(pages, tags);
  const wide = layoutGraph(graph);
  const maxWidth = Math.floor(wide.width / 2);
  const narrow = layoutGraph(graph, { maxWidth });
  assert.ok(maxWidth > 0);
  assert.ok(narrow.width < wide.width);
  const widest = (layout) => Math.max(...layout.positions.map((spot) => spot.w));
  assert.ok(widest(narrow) < widest(wide));
  assert.ok(narrow.positions.every((spot) => spot.x - (spot.w / 2) >= 0));
  assert.deepEqual(layoutGraph(graph, { maxWidth }).positions, narrow.positions);
});

test('a card too narrow to read scrolls instead of shrinking the text', () => {
  // The measured cases from the review: 900px of picture in 582 and 340.
  assert.equal(fitWidth(900, 582), 0);
  assert.equal(fitScale(900, 582), 1);
  assert.equal(fitWidth(900, 340), 0);
  assert.equal(fitScale(900, 340), 1);
  // A card the picture only just overflows is fitted, not scrolled.
  assert.equal(fitWidth(387, 340), 340);
  assert.ok(Math.abs(fitScale(387, 340) - (340 / 387)) < 1e-9);
  // A picture that already fits is never scaled or narrowed.
  assert.equal(fitWidth(340, 340), 0);
  assert.equal(fitScale(340, 340), 1);
  assert.equal(fitWidth(340, 582), 0);
});

test('an empty graph lays out nothing instead of failing', () => {
  assert.deepEqual(layoutGraph({ nodes: [], edges: [] }), { positions: [], width: 0, height: 0 });
  assert.deepEqual(layoutGraph(null), { positions: [], width: 0, height: 0 });
});
