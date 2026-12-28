// PIXIE tests: the graph model, seeded with the demo shape the mockup draws.
// Every rule here is pure, so a regression shows up as a changed node or edge
// rather than a screenshot nobody compares. Motion and framing live in
// tests/graph-sim.test.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createPage } from '../core/page.mjs';
import { buildGraph, EDGE_KINDS } from '../features/graph/graph-edges.mjs';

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
  assert.deepEqual(parents, ['aurora>icons', 'aurora>wire', 'german>research', 'home>aurora', 'home>german', 'root>home', 'root>reading']);
});

test('a page with no parent hangs off the root, so nothing floats', () => {
  // Ultima joins a top-level page to its top anchor with a parent line; the
  // root itself gets none, and a page whose stored parent is gone hangs off
  // the root rather than off nothing.
  const orphan = createPage({ id: 'lost', title: 'Lost', parentId: 'deleted-parent', order: 4 });
  const graph = buildGraph([...pages, orphan], tags);
  const parents = graph.edges.filter((edge) => edge.kind === 'parent')
    .map((edge) => `${edge.from}>${edge.to}`);
  assert.ok(parents.includes('root>lost'));
  assert.ok(parents.includes('root>reading'));
  assert.ok(!parents.some((pair) => pair.startsWith('root>root')));
  const linked = new Set(graph.edges.flatMap((edge) => [edge.from, edge.to]));
  for (const node of graph.nodes.filter((item) => item.kind === 'page')) {
    assert.ok(linked.has(node.id), `${node.id} has no line to the picture`);
  }
});

test('a tag node carries exactly one hash in its title', () => {
  const graph = buildGraph(pages, tags);
  const titles = graph.nodes.filter((node) => node.kind === 'tag').map((node) => node.title);
  assert.deepEqual(titles.sort(), ['# Design', '# Work']);
  for (const title of titles) assert.equal((title.match(/#/g) ?? []).length, 1);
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

test('an empty graph is the root alone, with no edges', () => {
  // The root always exists (Ultima's graph adds it before any page), so an
  // empty library draws nothing but the anchor and has no lines to draw.
  const empty = buildGraph([], []);
  assert.deepEqual(empty.nodes.map((node) => node.id), ['root']);
  assert.equal(empty.nodes[0].kind, 'root');
  assert.deepEqual(empty.edges, []);
});
