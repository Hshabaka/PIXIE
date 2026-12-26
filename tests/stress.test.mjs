// PIXIE stress benchmarks: 500/5000-page libraries and many-
// operation logs through the real sync engine, tree, tag analysis,
// merge, and lifecycle planners over the memory store. Bounds are
// deliberately generous for shared CI runners; the diagnostic
// timings are the regression signal, and correctness (exact
// counts, convergence, no loss) is asserted at every scale.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createPage, serializePage } from '../core/page.mjs';
import { mergeLines } from '../core/merge.mjs';
import { analyzePageTree, descendantIds, sortedSiblings } from '../core/page-tree.mjs';
import { analyzeTagAssignments, createTag } from '../core/tag.mjs';
import { cleanupEligible, snapshotRetentionPlan } from '../core/deletion-log.mjs';
import { createSyncEngine } from '../core/sync-engine.mjs';
import { createMemoryStore } from '../data/memory-store.mjs';

function library(count) {
  return Array.from({ length: count }, (_, i) => createPage({
    id: `page-${i}`,
    title: `Page ${i}`,
    lines: [`body ${i}`, 'shared line'],
    tags: i % 3 === 0 ? ['tag-a'] : i % 3 === 1 ? ['tag-b'] : [],
    parentId: i >= 10 && i % 5 === 0 ? `page-${i - 10}` : null,
    order: i % 50,
  }));
}

async function seededStore(pages) {
  const store = createMemoryStore();
  for (const page of pages) {
    await store.write(`pages/${page.id}.json`, serializePage(page), null);
  }
  return store;
}

for (const count of [500, 5000]) {
  test(`stress ${count} pages: cold pull, warm pull, dirty scan, edits converge`, async (t) => {
    const pages = library(count);
    const store = await seededStore(pages);
    const laptop = createSyncEngine({ store, deviceId: 'device-laptop' });
    const mobile = createSyncEngine({ store, deviceId: 'device-mobile' });

    let started = performance.now();
    const cold = await laptop.pull();
    const coldMs = performance.now() - started;
    assert.equal(cold.metrics.listed, count);
    assert.equal(cold.metrics.fetched, count);
    assert.equal(laptop.listLocal().length, count);

    started = performance.now();
    const warm = await laptop.pull();
    const warmMs = performance.now() - started;
    assert.equal(warm.metrics.fetched, 0);
    assert.equal(warm.metrics.unchanged, count);

    started = performance.now();
    assert.deepEqual(laptop.dirtyIds(), []);
    const dirtyMs = performance.now() - started;

    // Edit every tenth page on laptop, push, mobile pulls exactly
    // those; both libraries converge byte for byte.
    await mobile.pull();
    const edited = pages.filter((_, i) => i % 10 === 0);
    started = performance.now();
    for (const page of edited) {
      const result = await laptop.push({ ...page, title: `${page.title} edited` });
      assert.equal(result.status, 'synced');
    }
    const pushMs = performance.now() - started;
    started = performance.now();
    const remote = await mobile.pull();
    const remoteMs = performance.now() - started;
    assert.equal(remote.metrics.fetched, edited.length);
    for (const page of edited) {
      assert.equal(mobile.getLocal(page.id).title, `${page.title} edited`);
    }
    assert.deepEqual(
      mobile.listLocal().map((page) => serializePage(page)).sort(),
      laptop.listLocal().map((page) => serializePage(page)).sort());

    t.diagnostic(`${count} pages: cold pull ${coldMs.toFixed(1)}ms, `
      + `warm pull ${warmMs.toFixed(1)}ms, dirty scan ${dirtyMs.toFixed(1)}ms, `
      + `push ${edited.length} edits ${pushMs.toFixed(1)}ms, `
      + `remote pull ${remoteMs.toFixed(1)}ms`);
    assert.ok(coldMs < 10_000, `cold pull ${coldMs}ms`);
    assert.ok(warmMs < 2_000, `warm pull ${warmMs}ms`);
    assert.ok(dirtyMs < 1_000, `dirty scan ${dirtyMs}ms`);
  });

  test(`stress ${count} pages: tree, siblings, descendants, tag analysis`, (t) => {
    const pages = library(count);
    let started = performance.now();
    const tree = analyzePageTree(pages);
    const treeMs = performance.now() - started;
    assert.equal(tree.issues.length, 0);
    started = performance.now();
    const roots = sortedSiblings(pages, null);
    const siblingsMs = performance.now() - started;
    assert.ok(roots.length > count / 2);
    started = performance.now();
    const analysis = analyzeTagAssignments(pages, [
      createTag({ id: 'tag-a', name: 'A' }),
      createTag({ id: 'tag-b', name: 'B' }),
    ]);
    const tagsMs = performance.now() - started;
    assert.equal(analysis.countFor('tag-a'), Math.ceil(count / 3));
    assert.deepEqual(analysis.unknownIds, []);
    t.diagnostic(`${count} pages: tree ${treeMs.toFixed(1)}ms, `
      + `siblings ${siblingsMs.toFixed(1)}ms, tags ${tagsMs.toFixed(1)}ms`);
    assert.ok(treeMs < 2_000 && siblingsMs < 2_000 && tagsMs < 2_000);
  });
}

test('stress deep chain 5000: tree analysis and descendants stay linear', (t) => {
  const chain = Array.from({ length: 5000 }, (_, i) => createPage({
    id: `p${i}`, parentId: i ? `p${i - 1}` : null,
  }));
  let started = performance.now();
  const tree = analyzePageTree(chain);
  const treeMs = performance.now() - started;
  assert.equal(tree.issues.length, 0);
  assert.equal(tree.effectiveParentId(chain[4999]), 'p4998');
  started = performance.now();
  assert.equal(descendantIds(chain, 'p0').size, 4999);
  const descendantsMs = performance.now() - started;
  // A stored cycle closing the whole chain is one explicit issue
  // and effective parents still terminate at the smallest id.
  const cyclic = chain.map((page, i) => (i === 0 ? { ...page, parentId: 'p4999' } : page));
  const cyclicTree = analyzePageTree(cyclic);
  assert.equal(cyclicTree.issues.filter((issue) => issue.type === 'parent-cycle').length, 1);
  assert.equal(cyclicTree.effectiveParentId(cyclic[0]), null);
  t.diagnostic(`chain 5000: tree ${treeMs.toFixed(1)}ms, descendants ${descendantsMs.toFixed(1)}ms`);
  assert.ok(treeMs < 2_000, `tree ${treeMs}ms`);
  assert.ok(descendantsMs < 1_000, `descendants ${descendantsMs}ms`);
});

test('stress merge: 5000-line page, spread disjoint edits both sides', (t) => {
  const base = Array.from({ length: 5000 }, (_, i) => `line-${i}`);
  const local = base.map((line, i) => (i % 100 === 0 ? `local-${i}` : line));
  const remote = base.map((line, i) => (i % 100 === 50 ? `remote-${i}` : line));
  const started = performance.now();
  const merged = mergeLines(base, local, remote);
  const mergeMs = performance.now() - started;
  assert.equal(merged.ok, true);
  assert.equal(merged.lines.length, 5000);
  assert.equal(merged.lines[100], 'local-100');
  assert.equal(merged.lines[150], 'remote-150');
  t.diagnostic(`merge 5000 lines spread edits: ${mergeMs.toFixed(1)}ms`);
  assert.ok(mergeMs < 5_000, `merge ${mergeMs}ms`);
});

test('stress many operations: cleanup eligibility and retention at 10000 ops', (t) => {
  const log = Array.from({ length: 10_000 }, (_, i) => ({ seq: i + 1 }));
  const cards = [
    { active: true, appliedOp: 10_000 },
    { active: true, appliedOp: 9_999 },
    { active: false, appliedOp: 3 },
  ];
  let started = performance.now();
  const eligible = cleanupEligible(log, cards, 10_000);
  const cleanupMs = performance.now() - started;
  assert.equal(eligible.length, 9_999);
  assert.equal(eligible.at(-1).seq, 9_999);

  const now = new Date('2026-12-26T00:00:00.000Z');
  const snapshots = Array.from({ length: 2000 }, (_, i) => ({
    path: `backups/snap-${i}.json`,
    throughSeq: i * 5,
    createdAt: new Date(now.getTime() - i * 3_600_000).toISOString(),
  }));
  started = performance.now();
  const plan = snapshotRetentionPlan(snapshots, { cleanupFloorSeq: 9995, now });
  const retentionMs = performance.now() - started;
  assert.equal(plan.keep.length + plan.candidates.length, 2000);
  assert.ok(plan.keep.some((entry) => entry.throughSeq === 9995));
  t.diagnostic(`10000 ops cleanup ${cleanupMs.toFixed(1)}ms, `
    + `2000 snapshots retention ${retentionMs.toFixed(1)}ms, keep ${plan.keep.length}`);
  assert.ok(cleanupMs < 1_000 && retentionMs < 2_000);
});

test('stress concurrent writers: 200 pages, interleaved pushes, no loss', async (t) => {
  const pages = library(200);
  const store = await seededStore(pages);
  const laptop = createSyncEngine({ store, deviceId: 'device-laptop' });
  const mobile = createSyncEngine({ store, deviceId: 'device-mobile' });
  await laptop.pull();
  await mobile.pull();
  const started = performance.now();
  // Both devices edit disjoint halves concurrently.
  await Promise.all([
    ...pages.slice(0, 100).map((page) => laptop.push({ ...page, title: `L ${page.id}` })),
    ...pages.slice(100).map((page) => mobile.push({ ...page, title: `M ${page.id}` })),
  ]);
  await laptop.pull();
  await mobile.pull();
  const ms = performance.now() - started;
  for (const page of pages.slice(0, 100)) {
    assert.equal(mobile.getLocal(page.id).title, `L ${page.id}`);
  }
  for (const page of pages.slice(100)) {
    assert.equal(laptop.getLocal(page.id).title, `M ${page.id}`);
  }
  t.diagnostic(`200 concurrent disjoint pushes + convergence: ${ms.toFixed(1)}ms`);
  assert.ok(ms < 10_000);
});
