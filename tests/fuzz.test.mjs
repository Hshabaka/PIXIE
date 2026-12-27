// PIXIE deterministic fuzz/property tests. A seeded PRNG makes
// every run reproduce exactly; a failure prints its seed and case
// index so the same case can be replayed. Properties cover merge
// (identity, disjoint commutativity, no silent loss, conflict
// preservation), page/tag set merge, tree invariants (effective
// parent always acyclic, stored links never rewritten, orphans at
// effective root), tag assignment analysis, delete lifecycle
// eligibility/retention, and parser rejection of hostile records.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeLines, mergePages } from '../core/merge.mjs';
import { createPage, parsePage, serializePage, normalizePage } from '../core/page.mjs';
import { analyzePageTree, descendantIds, sortedSiblings } from '../core/page-tree.mjs';
import {
  createTag, mergeTagDefinitions, analyzeTagAssignments, planTagDelete,
  parseTag, serializeTag,
} from '../core/tag.mjs';
import { cleanupEligible, snapshotRetentionPlan } from '../core/deletion-log.mjs';
import { recordIdFromPath, assertRecordFilename } from '../core/schema-registry.mjs';

// mulberry32: tiny deterministic PRNG, identical on every engine.
function rng(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}
const pick = (rand, items) => items[Math.floor(rand() * items.length)];
const int = (rand, max) => Math.floor(rand() * max);

function randomLines(rand, count, alphabet = 6) {
  return Array.from({ length: count }, () => `line-${int(rand, alphabet)}`);
}
function mutateLines(rand, lines, edits, tag) {
  const next = [...lines];
  for (let i = 0; i < edits; i += 1) {
    const kind = int(rand, 3);
    if (kind === 0 && next.length) next[int(rand, next.length)] = `${tag}-${int(rand, 1000)}`;
    else if (kind === 1) next.splice(int(rand, next.length + 1), 0, `${tag}-ins-${int(rand, 1000)}`);
    else if (next.length > 1) next.splice(int(rand, next.length), 1);
  }
  return next;
}

test('fuzz mergeLines: identity, one-sided, preservation, never throws', () => {
  for (let seed = 1; seed <= 40; seed += 1) {
    const rand = rng(seed * 7919);
    for (let i = 0; i < 60; i += 1) {
      const base = randomLines(rand, int(rand, 24));
      const local = mutateLines(rand, base, int(rand, 6), 'L');
      const remote = mutateLines(rand, base, int(rand, 6), 'R');
      const where = `seed ${seed} case ${i}`;
      assert.deepEqual(mergeLines(base, local, local).lines, local, where);
      assert.deepEqual(mergeLines(base, base, remote).lines, remote, where);
      assert.deepEqual(mergeLines(base, local, base).lines, local, where);
      const result = mergeLines(base, local, remote);
      if (result.ok) {
        assert.ok(result.lines.every((line) => typeof line === 'string'), where);
        // Merging the result against itself is a fixed point.
        assert.deepEqual(mergeLines(base, result.lines, result.lines).lines,
          result.lines, where);
      } else {
        // Conflict preserves both versions byte for byte.
        assert.deepEqual(result.local, local, where);
        assert.deepEqual(result.remote, remote, where);
        assert.ok(result.conflicts.length > 0, where);
      }
      // Symmetry: swapping sides conflicts iff the original does.
      const swapped = mergeLines(base, remote, local);
      assert.equal(swapped.ok, result.ok, `symmetry ${where}`);
    }
  }
});

test('fuzz mergeLines: disjoint edits commute and lose nothing', () => {
  for (let seed = 1; seed <= 30; seed += 1) {
    const rand = rng(seed * 104729);
    for (let i = 0; i < 40; i += 1) {
      const size = 12 + int(rand, 30);
      const base = Array.from({ length: size }, (_, n) => `base-${n}`);
      const cut = 3 + int(rand, size - 6);
      const local = [...base];
      const remote = [...base];
      // Local edits strictly above the cut, remote strictly below,
      // with unique tokens so loss is detectable exactly.
      for (let e = 0; e < 3; e += 1) {
        local[int(rand, cut - 1)] = `L-${seed}-${i}-${e}`;
        remote[cut + 1 + int(rand, size - cut - 1)] = `R-${seed}-${i}-${e}`;
      }
      // A later same-side edit may overwrite an earlier token;
      // only tokens surviving in the final side must survive merge.
      const localTokens = local.filter((line) => line.startsWith('L-'));
      const remoteTokens = remote.filter((line) => line.startsWith('R-'));
      const merged = mergeLines(base, local, remote);
      assert.equal(merged.ok, true, `seed ${seed} case ${i}`);
      for (const token of [...localTokens, ...remoteTokens]) {
        assert.ok(merged.lines.includes(token), `lost ${token}`);
      }
      assert.deepEqual(mergeLines(base, remote, local).lines, merged.lines,
        `commutativity seed ${seed} case ${i}`);
    }
  }
});

test('fuzz mergeLines: same-line divergent edits always conflict', () => {
  const rand = rng(424243);
  for (let i = 0; i < 300; i += 1) {
    const size = 3 + int(rand, 20);
    const base = Array.from({ length: size }, (_, n) => `base-${n}`);
    const at = int(rand, size);
    const local = [...base]; local[at] = `local-${i}`;
    const remote = [...base]; remote[at] = `remote-${i}`;
    const result = mergeLines(base, local, remote);
    assert.equal(result.ok, false, `case ${i}`);
    assert.deepEqual(result.local, local);
    assert.deepEqual(result.remote, remote);
  }
});

const SCALARS = ['title', 'icon', 'color', 'tabId', 'repeat'];
function randomPage(rand, id) {
  return createPage({
    id,
    title: pick(rand, ['Alpha', 'Beta', 'Gamma', '']),
    lines: randomLines(rand, int(rand, 8)),
    tags: ['tag-a', 'tag-b', 'tag-c'].filter(() => rand() < 0.4),
    icon: pick(rand, [null, 'star', 'heart']),
    color: pick(rand, [null, 'red', 'blue']),
    order: int(rand, 5),
    tabId: pick(rand, [null, 'work', 'personal']),
    links: ['link-a', 'link-b'].filter(() => rand() < 0.3),
    taskDone: rand() < 0.5,
    repeat: pick(rand, [null, 'daily', 'weekly']),
  });
}

test('fuzz mergePages: identity, set merge, scalar rules, delete-vs-edit', () => {
  for (let seed = 1; seed <= 30; seed += 1) {
    const rand = rng(seed * 31);
    for (let i = 0; i < 50; i += 1) {
      const base = randomPage(rand, 'p1');
      const local = randomPage(rand, 'p1');
      const remote = randomPage(rand, 'p1');
      const where = `seed ${seed} case ${i}`;
      const identity = mergePages(base, local, local);
      assert.equal(identity.ok, true, where);
      // Exact identity except tag/link set order, which merge
      // canonicalizes to kept-then-additions.
      const samePage = (actual, expected) => {
        const a = normalizePage(actual);
        const b = normalizePage(expected);
        assert.deepEqual({ ...a, tags: [...a.tags].sort(), links: [...a.links].sort() },
          { ...b, tags: [...b.tags].sort(), links: [...b.links].sort() }, where);
      };
      samePage(identity.page, local);
      samePage(mergePages(base, base, remote).page, remote);
      samePage(mergePages(base, local, base).page, local);

      const result = mergePages(base, local, remote);
      if (result.ok && !result.page.deleted) {
        for (const field of ['tags', 'links']) {
          const expected = new Set([
            ...base[field].filter((v) => local[field].includes(v) && remote[field].includes(v)),
            ...local[field].filter((v) => !base[field].includes(v)),
            ...remote[field].filter((v) => !base[field].includes(v)),
          ]);
          assert.deepEqual(new Set(result.page[field]), expected, `${field} ${where}`);
        }
        for (const field of SCALARS) {
          if (local[field] === remote[field]) assert.equal(result.page[field], local[field], where);
          else if (local[field] === base[field]) assert.equal(result.page[field], remote[field], where);
          else if (remote[field] === base[field]) assert.equal(result.page[field], local[field], where);
          else assert.fail(`divergent ${field} merged silently ${where}`);
        }
      }
      // Delete versus any content edit conflicts; delete versus an
      // untouched copy deletes; both deleted stays deleted.
      const edited = { ...base, title: `${base.title}-edited`, deleted: false };
      const deletedCopy = { ...base, deleted: true };
      if (edited.title !== base.title) {
        assert.equal(mergePages(base, edited, deletedCopy).ok, false, where);
        assert.equal(mergePages(base, deletedCopy, edited).ok, false, where);
      }
      const cleanDelete = mergePages(base, { ...base }, deletedCopy);
      assert.equal(cleanDelete.ok, true, where);
      assert.equal(cleanDelete.page.deleted, true, where);
      assert.equal(mergePages(base, deletedCopy, deletedCopy).page.deleted, true, where);
    }
  }
});

test('fuzz page tree: effective parent acyclic, stored links untouched', () => {
  for (let seed = 1; seed <= 40; seed += 1) {
    const rand = rng(seed * 15485863);
    for (let i = 0; i < 30; i += 1) {
      const count = 1 + int(rand, 40);
      const ids = Array.from({ length: count }, (_, n) => `p${n}`);
      const pages = ids.map((id) => createPage({
        id,
        // Random parents incl. missing ids and cycles; never self
        // (normalizePage rejects self-parent by construction).
        parentId: rand() < 0.3 ? null
          : pick(rand, [...ids.filter((other) => other !== id), 'ghost-parent']),
        order: int(rand, 4),
      })).map((page) => (rand() < 0.15 ? { ...page, deleted: true } : page));
      const before = JSON.stringify(pages);
      const tree = analyzePageTree(pages);
      assert.equal(JSON.stringify(pages), before, 'stored pages mutated');
      for (const page of pages) {
        // Following effective parents must terminate at a root.
        let current = page;
        const seen = new Set();
        while (true) {
          const parentId = tree.effectiveParentId(current);
          if (parentId === null) break;
          assert.ok(!seen.has(parentId), `effective cycle seed ${seed} case ${i}`);
          seen.add(parentId);
          current = tree.pages.get(parentId);
          assert.ok(current && !current.deleted, 'effective parent must be live');
        }
        if (page.deleted) assert.equal(tree.effectiveParentId(page), null);
      }
      // Sibling order is deterministic and sorted by (order, id).
      const roots = sortedSiblings(pages, null);
      const sorted = [...roots].sort((a, b) => (a.order - b.order) || a.id.localeCompare(b.id));
      assert.deepEqual(roots.map((p) => p.id), sorted.map((p) => p.id));
      assert.deepEqual(sortedSiblings(pages, null).map((p) => p.id),
        roots.map((p) => p.id), 'sibling order not deterministic');
      // Descendants of a root in an acyclic effective tree never
      // include the page itself unless a stored cycle exists.
      const hasCycle = tree.issues.some((issue) => issue.type === 'parent-cycle');
      if (!hasCycle) {
        for (const page of pages) {
          assert.ok(!descendantIds(pages, page.id).has(page.id));
        }
      }
    }
  }
});

test('fuzz tags: definition merge, assignment analysis, delete plan', () => {
  const rand = rng(999331);
  const names = ['Task', 'Work', 'Home', 'Urgent'];
  for (let i = 0; i < 400; i += 1) {
    const base = createTag({ id: 'tag-a', name: pick(rand, names), icon: pick(rand, [null, 'check']) });
    const mutate = (tag) => ({
      ...tag,
      name: rand() < 0.4 ? pick(rand, names) : tag.name,
      icon: rand() < 0.3 ? pick(rand, [null, 'star', 'check']) : tag.icon,
      color: rand() < 0.3 ? pick(rand, [null, 'red']) : tag.color,
      deleted: rand() < 0.2,
    });
    const local = mutate(base);
    const remote = mutate(base);
    const result = mergeTagDefinitions(base, local, remote);
    if (result.ok) {
      for (const field of ['name', 'icon', 'color']) {
        if (local[field] !== remote[field]
          && local[field] !== base[field] && remote[field] !== base[field]
          && local.deleted === remote.deleted) {
          assert.fail(`divergent tag ${field} merged silently case ${i}`);
        }
      }
    } else {
      assert.deepEqual(result.local.deleted, local.deleted);
      assert.ok(result.conflicts.length > 0);
    }
    const tagIdentity = mergeTagDefinitions(base, local, local);
    assert.equal(tagIdentity.ok, true, `identity case ${i}`);
    assert.equal(tagIdentity.tag.name, local.name, `identity case ${i}`);
    assert.equal(tagIdentity.tag.deleted, local.deleted, `identity case ${i}`);
  }

  for (let i = 0; i < 200; i += 1) {
    const tagIds = ['tag-a', 'tag-b', 'tag-c'];
    const definitions = tagIds
      .filter(() => rand() < 0.8)
      .map((id) => ({ ...createTag({ id, name: id }), deleted: rand() < 0.3 }));
    const pages = Array.from({ length: int(rand, 12) }, (_, n) => ({
      id: `p${n}`,
      deleted: rand() < 0.2,
      tags: [...tagIds, 'tag-ghost'].filter(() => rand() < 0.35),
    }));
    const analysis = analyzeTagAssignments(pages, definitions);
    const known = new Map(definitions.map((tag) => [tag.id, tag]));
    for (const held of analysis.held) {
      assert.equal(known.get(held.tagId)?.deleted, true);
      for (const pageId of held.pageIds) {
        const page = pages.find((candidate) => candidate.id === pageId);
        assert.ok(page && !page.deleted && page.tags.includes(held.tagId));
      }
    }
    for (const unknownId of analysis.unknownIds) assert.ok(!known.has(unknownId));
    for (const definition of definitions) {
      const plan = planTagDelete(definition, pages);
      const assignedLive = pages.filter((page) => !page.deleted
        && page.tags.includes(definition.id)).length;
      if (definition.deleted) assert.equal(plan.action, 'already-deleted');
      else if (assignedLive === 0) assert.equal(plan.action, 'delete');
      else {
        assert.equal(plan.action, 'blocked');
        assert.equal(plan.count, assignedLive);
        assert.equal(planTagDelete(definition, pages, { unassignAll: true }).action,
          'unassign-all-then-delete');
      }
    }
  }
});

test('fuzz delete lifecycle: cleanup eligibility and retention preview', () => {
  const rand = rng(5150);
  for (let i = 0; i < 500; i += 1) {
    const log = Array.from({ length: int(rand, 20) }, (_, n) => ({ seq: n + 1 }));
    const cards = Array.from({ length: int(rand, 5) }, () => ({
      active: rand() < 0.8,
      appliedOp: int(rand, 22),
    }));
    const snapshotSeq = int(rand, 22);
    const eligible = cleanupEligible(log, cards, snapshotSeq);
    const active = cards.filter((card) => card.active !== false);
    if (!active.length) {
      assert.deepEqual(eligible, [], `case ${i}`);
    } else {
      const floor = Math.min(...active.map((card) => card.appliedOp), snapshotSeq);
      assert.deepEqual(eligible.map((op) => op.seq),
        log.filter((op) => op.seq <= floor).map((op) => op.seq), `case ${i}`);
    }
    // A lagging active device or a stale snapshot blocks everything
    // past the floor: no eligible op may exceed either bound.
    for (const op of eligible) {
      assert.ok(op.seq <= snapshotSeq);
      for (const card of active) assert.ok(op.seq <= card.appliedOp);
    }
  }

  for (let i = 0; i < 200; i += 1) {
    const now = new Date('2026-12-26T00:00:00.000Z');
    const snapshots = Array.from({ length: int(rand, 30) }, (_, n) => ({
      path: `backups/snap-${n}.json`,
      throughSeq: n,
      createdAt: new Date(now.getTime() - int(rand, 400) * 86_400_000).toISOString(),
    }));
    const floor = int(rand, 30);
    const plan = snapshotRetentionPlan(snapshots, { cleanupFloorSeq: floor, now });
    assert.equal(plan.destructive, true);
    assert.equal(plan.requiresApproval, false);
    const keepPaths = new Set(plan.keep.map((entry) => entry.path));
    for (const candidate of plan.candidates) assert.ok(!keepPaths.has(candidate.path));
    assert.equal(plan.keep.length + plan.candidates.length, snapshots.length);
    if (snapshots.length) {
      const latest = [...snapshots].sort((a, b) =>
        String(a.createdAt).localeCompare(String(b.createdAt))
        || a.throughSeq - b.throughSeq).at(-1);
      assert.ok(keepPaths.has(latest.path), 'latest snapshot must keep');
      const covering = snapshots.filter((entry) => entry.throughSeq >= floor)
        .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt))
          || a.throughSeq - b.throughSeq).at(-1);
      if (covering) assert.ok(keepPaths.has(covering.path), 'coverage must keep');
    }
  }
});

test('fuzz parsers: roundtrip holds, hostile records rejected with codes', () => {
  const rand = rng(271828);
  for (let i = 0; i < 300; i += 1) {
    const page = randomPage(rand, `page-${i}`);
    assert.deepEqual(parsePage(serializePage(page)), normalizePage(page));
    const tag = createTag({ id: `tag-${i}`, name: pick(rand, ['A', 'B c', 'x'.repeat(80)]) });
    assert.deepEqual(parseTag(serializeTag(tag)), tag);
  }
  const hostile = [
    '../escape', 'a/b', 'a\\b', '.hidden', 'a.json', '', ' ', 'a b',
    'a'.repeat(129), '-lead', '_lead', 'a\0b', 'a%2fb', '..', '.',
  ];
  for (const id of hostile) {
    assert.equal(recordIdFromPath('page', `pages/${id}.json`), null, `id ${JSON.stringify(id)}`);
    assert.throws(() => createPage({ id }), (error) => Boolean(error.code));
    assert.throws(() => assertRecordFilename('page', `pages/${id}.json`, { id: 'p1' }));
  }
  // Filename/id impersonation is rejected even with a valid id.
  assert.throws(() => assertRecordFilename('page', 'pages/other.json', { id: 'p1' }),
    (error) => error.code === 'malformed-page-filename');
  const malformed = [
    'not json', 'null', '[]', '{"schema":99,"id":"p1","lines":[]}',
    '{"schema":3,"id":"../x","lines":[]}',
    '{"schema":3,"id":"p1","lines":[1]}',
    '{"schema":3,"id":"p1","lines":[],"tags":["../x"]}',
    '{"schema":3,"id":"p1","lines":[],"parentId":"p1"}',
    '{"schema":3,"id":"p1","lines":[],"links":["p1"]}',
    '{"schema":3,"id":"p1","lines":[],"order":"high"}',
    '{"schema":3,"id":"p1","lines":[],"date":"not-a-date"}',
  ];
  for (const text of malformed) {
    assert.throws(() => parsePage(text), (error) => Boolean(error.code), text);
  }
});
