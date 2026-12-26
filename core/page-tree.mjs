// PIXIE core: page parent/child relation rules.
// Stored parentId is never silently rewritten to repair a tree.
// Orphans (missing/deleted parent) and cycles are explicit issues:
// the page stays active and visible at effective root, its stored
// link is preserved, and no child is cascade-deleted or revived.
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

  function visit(id, trail) {
    if (state.get(id) === 'done') return;
    if (state.get(id) === 'visiting') {
      const cycle = trail.slice(trail.indexOf(id));
      for (const member of cycle) cycleMembers.add(member);
      if (cycle.length) {
        issues.push({ type: 'parent-cycle', pageIds: [...cycle].sort() });
      }
      return;
    }
    const page = pages.get(id);
    if (!page || page.deleted || !page.parentId) {
      state.set(id, 'done');
      return;
    }
    state.set(id, 'visiting');
    if (pages.has(page.parentId) && !pages.get(page.parentId).deleted) {
      visit(page.parentId, [...trail, id]);
    }
    state.set(id, 'done');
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
  for (const id of pages.keys()) visit(id, []);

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

export function relationIssuesFor(pages, pageId) {
  return analyzePageTree(pages).issues.filter((issue) =>
    issue.pageId === pageId || issue.pageIds?.includes(pageId));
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

export function orderBetween(before = null, after = null) {
  if (before === null && after === null) return 0;
  if (before === null) return after - 1;
  if (after === null) return before + 1;
  return before + ((after - before) / 2);
}

export function descendantIds(pagesInput, pageId) {
  const pages = byId(pagesInput);
  const result = new Set();
  const queue = [pageId];
  while (queue.length) {
    const current = queue.shift();
    for (const page of pages.values()) {
      if (!page.deleted && page.parentId === current && !result.has(page.id)) {
        result.add(page.id);
        queue.push(page.id);
      }
    }
  }
  return result;
}
