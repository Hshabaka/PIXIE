// PIXIE features/pages: Home outline view model.
// Pure presentation rules over live pages/tags: tree order,
// effective depth, ancestor guides, and the row dot color.
// The dot color is the first live assigned tag's color token,
// never random and never a hardcoded visual value: Theme maps
// each token name to its color. Unknown tokens stay neutral.
import { analyzePageTree } from '../../core/page-tree.mjs';
import { pageTitle, PROOF_PAGE_ID } from './page-library.mjs';

export const TAG_COLOR_TOKENS = [
  'neutral', 'accent', 'green', 'violet', 'amber', 'rose',
  'blue', 'teal', 'red',
];
const COLOR_ALIASES = {
  cyan: 'accent', sky: 'blue', purple: 'violet', pink: 'rose',
  orange: 'amber', yellow: 'amber', lime: 'green', emerald: 'green',
  indigo: 'violet', gray: 'neutral', grey: 'neutral', white: 'neutral',
};

export function tagColorToken(color) {
  const token = String(color ?? '').trim().toLowerCase();
  if (TAG_COLOR_TOKENS.includes(token)) return token;
  return COLOR_ALIASES[token] ?? 'neutral';
}

function rowFor(page, tagsById, depth, guides, hasChildren) {
  const assigned = (page.tags ?? [])
    .map((id) => tagsById.get(id))
    .filter((tag) => tag && !tag.deleted);
  const first = assigned[0] ?? null;
  return {
    id: page.id,
    title: pageTitle(page),
    depth,
    guides,
    hasChildren,
    parentId: page.parentId ?? null,
    taskDone: page.taskDone === true,
    date: page.date ?? null,
    reminderAt: page.reminderAt ?? null,
    repeat: page.repeat ?? null,
    tagNames: assigned.map((tag) => tag.name),
    tags: assigned.map((tag) => ({
      id: tag.id, name: tag.name, colorToken: tagColorToken(tag.color),
    })),
    dotTagId: first?.id ?? null,
    dotTagName: first?.name ?? null,
    dotColorToken: tagColorToken(first?.color),
  };
}

// Iterative DFS: deep trees never depend on call-stack depth.
// focusId limits the list to that page plus all descendants
// (text tap opens the focused page with children below it);
// stored parent links are never rewritten here.
export function buildOutlineRows(pagesInput, tagsInput = [], { focusId = null } = {}) {
  const pages = (pagesInput ?? []).filter(
    (page) => page && !page.deleted && page.id !== PROOF_PAGE_ID);
  const tree = analyzePageTree(pages);
  const tagsById = new Map((tagsInput ?? []).map((tag) => [tag.id, tag]));
  const children = new Map();
  const roots = [];
  for (const page of pages) {
    const parentId = tree.effectiveParentId(page);
    if (parentId) {
      const siblings = children.get(parentId) ?? [];
      siblings.push(page);
      children.set(parentId, siblings);
    } else roots.push(page);
  }
  const byOrder = (a, b) => (a.order - b.order) || a.id.localeCompare(b.id);
  roots.sort(byOrder);
  for (const siblings of children.values()) siblings.sort(byOrder);
  const starts = focusId
    ? pages.filter((page) => page.id === focusId)
    : roots;
  const rows = [];
  const stack = starts.map((page, index) => ({
    page, depth: 0, guides: [], isFirst: index === 0,
    isLast: index === starts.length - 1,
  })).reverse();
  while (stack.length) {
    const { page, depth, guides, isFirst, isLast } = stack.pop();
    const kids = children.get(page.id) ?? [];
    rows.push({
      ...rowFor(page, tagsById, depth, guides, kids.length > 0),
      isFirst, isLast,
    });
    const childGuides = depth === 0 ? [] : [...guides, !isLast];
    for (let index = kids.length - 1; index >= 0; index -= 1) {
      stack.push({
        page: kids[index], depth: depth + 1, guides: childGuides,
        isFirst: index === 0, isLast: index === kids.length - 1,
      });
    }
  }
  return rows;
}
