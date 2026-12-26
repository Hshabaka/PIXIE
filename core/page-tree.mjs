// PIXIE core: page parent/child relation rules.
// Stored parentId is never silently rewritten to repair a tree.
// Orphans (missing/deleted parent) and cycles are explicit issues:
// the page stays active and visible at effective root, its stored
// link is preserved, and no child is cascade-deleted or revived.
// The one planned rewrite is the owner's delete-parent rule: after
// a parent delete succeeds, live direct children move to the
// nearest live ancestor (grandparent first) or root. Cascade is a
// separate explicit choice, never the default.
import { normalizePage } from './page.mjs';

function byId(pages) {
  return new Map(pages.map((page) => {
    const normalized = normalizePage(page);
    return [normalized.id, normalized];
  }));
}

export function analyzePageTree(pagesInput) {
  const pages = byId(pagesInput);
  const issues = [];
  const cycleMembers = new Set();
  const state = new Map(); // id -> visiting | done

  // Iterative parent-chain walk: a deep chain (thousands of
  // nested pages) must not depend on call-stack depth, and the
  // path is built once per walk instead of copied per level.
  function visit(startId) {
    if (state.get(startId) === 'done') return;
    const path = [];
    const inPath = new Map(); // id -> index in path
    let current = startId;
    while (true) {
      if (state.get(current) === 'done') break;
      if (inPath.has(current)) {
        const cycle = path.slice(inPath.get(current));
        for (const member of cycle) cycleMembers.add(member);
        if (cycle.length) {
          issues.push({ type: 'parent-cycle', pageIds: [...cycle].sort() });
        }
        break;
      }
      const page = pages.get(current);
      if (!page || page.deleted || !page.parentId) break;
      inPath.set(current, path.length);
      path.push(current);
      const parent = pages.get(page.parentId);
      if (!parent || parent.deleted) break;
      current = page.parentId;
    }
    for (const id of path) state.set(id, 'done');
    state.set(startId, 'done');
  }

  for (const page of pages.values()) {
    if (page.deleted || !page.parentId) continue;
    const parent = pages.get(page.parentId);
    if (!parent) {
      issues.push({ type: 'missing-parent', pageId: page.id, parentId: page.parentId });
    } else if (parent.deleted) {
      issues.push({ type: 'deleted-parent', pageId: page.id, parentId: page.parentId });
    }
  }
  for (const id of pages.keys()) visit(id);

  const uniqueIssues = [];
  const seen = new Set();
  for (const issue of issues) {
    const key = JSON.stringify(issue);
    if (!seen.has(key)) { seen.add(key); uniqueIssues.push(issue); }
  }

  // Deterministic display break for a stored cycle: the smallest
  // id in each reported cycle is effective root. Stored links stay
  // untouched until the user explicitly moves a page.
  const cycleRoots = new Set(uniqueIssues
    .filter((issue) => issue.type === 'parent-cycle')
    .map((issue) => issue.pageIds[0]));

  function effectiveParentId(pageInput) {
    const page = normalizePage(pageInput);
    if (page.deleted || !page.parentId || cycleRoots.has(page.id)) return null;
    const parent = pages.get(page.parentId);
    if (!parent || parent.deleted) return null;
    return page.parentId;
  }

  return { pages, issues: uniqueIssues, cycleMembers, effectiveParentId };
}

export function sortedSiblings(pagesInput, parentId = null) {
  const tree = analyzePageTree(pagesInput);
  return [...tree.pages.values()]
    .filter((page) => !page.deleted && tree.effectiveParentId(page) === parentId)
    .sort((a, b) => (a.order - b.order) || a.id.localeCompare(b.id));
}

export function childrenOf(pages, parentId) {
  return sortedSiblings(pages, parentId);
}

export function descendantIds(pagesInput, pageId) {
  const pages = byId(pagesInput);
  // One adjacency pass, then BFS by index pointer: scanning every
  // page per descendant (and shift() per queue step) made a deep
  // 5000-page chain quadratic.
  const children = new Map();
  for (const page of pages.values()) {
    if (page.deleted || !page.parentId) continue;
    const siblings = children.get(page.parentId) ?? [];
    siblings.push(page.id);
    children.set(page.parentId, siblings);
  }
  const result = new Set();
  const queue = [pageId];
  for (let head = 0; head < queue.length; head += 1) {
    for (const childId of children.get(queue[head]) ?? []) {
      if (!result.has(childId)) {
        result.add(childId);
        queue.push(childId);
      }
    }
  }
  return result;
}


export function deleteParentPlan(pagesInput, parentId, { cascade = false } = {}) {
  const pages = byId(pagesInput);
  const parent = pages.get(parentId);
  if (!parent) return { targetParentId: null, reparent: [], cascadeIds: [] };
  if (cascade) {
    const cascadeIds = [...descendantIds([...pages.values()], parentId)]
      .filter((id) => !pages.get(id)?.deleted)
      .sort();
    return { targetParentId: null, reparent: [], cascadeIds };
  }
  // Nearest live ancestor: grandparent first, skipping ancestors
  // already deleted. A missing ancestor ends the known chain at
  // root; a cycle/descendant target is never chosen.
  const descendants = descendantIds([...pages.values()], parentId);
  const seen = new Set([parentId]);
  let targetParentId = null;
  let cursor = parent.parentId;
  while (cursor && !seen.has(cursor) && !descendants.has(cursor)) {
    seen.add(cursor);
    const ancestor = pages.get(cursor);
    if (!ancestor) break;
    if (!ancestor.deleted) { targetParentId = cursor; break; }
    cursor = ancestor.parentId;
  }
  const reparent = [...pages.values()]
    .filter((page) => !page.deleted && page.parentId === parentId)
    .sort((a, b) => (a.order - b.order) || a.id.localeCompare(b.id))
    .map((page) => ({ pageId: page.id, fromParentId: parentId, toParentId: targetParentId }));
  return { targetParentId, reparent, cascadeIds: [] };
}
