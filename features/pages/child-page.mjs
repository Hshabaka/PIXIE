// PIXIE features/pages: the one rule for a new child page.
// Pure planning over live pages: a page added under a parent goes
// last among that parent's children, a page added with no parent
// goes last at root, and a parent that is missing or deleted is
// treated as no parent rather than written as a broken link.
import { createPage } from '../../core/page.mjs';
import { analyzePageTree } from '../../core/page-tree.mjs';
import { PROOF_PAGE_ID } from './page-library.mjs';

function livePages(pagesInput) {
  return (pagesInput ?? []).filter(
    (page) => page && !page.deleted && page.id !== PROOF_PAGE_ID);
}

export function planChildPage(pagesInput, parentId, id) {
  if (!id) throw new Error('planChildPage needs an id');
  const pages = livePages(pagesInput);
  const tree = analyzePageTree(pages);
  const byId = new Map(pages.map((page) => [page.id, page]));
  const parent = parentId ? byId.get(parentId) : null;
  const effectiveParent = parent ? parentId : null;
  const siblings = pages
    .filter((page) => tree.effectiveParentId(page) === effectiveParent)
    .map((page) => page.order ?? 0);
  const order = siblings.length ? Math.max(...siblings) + 1 : 1;
  return { page: createPage({ id, parentId: effectiveParent, order }) };
}
