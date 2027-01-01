// PIXIE features/pages/move-page: the one rule for putting a page under a new
// parent. A move is an ordinary page edit - the page file carries parentId and
// order - so the sync engine writes it with the same conditional PUT as any
// other edit and nothing here touches storage. A move that would put a page
// under itself or under one of its own descendants is refused before it can
// become a stored cycle.
import { normalizePage } from '../../core/page.mjs';
import { descendantIds } from '../../core/page-tree.mjs';

const MOVE_REFUSED = Object.freeze({
  missing: 'missing',
  self: 'self',
  descendant: 'descendant',
});

export function movePlan(pagesInput, pageId, targetParentId) {
  const pages = (pagesInput ?? []).filter(Boolean);
  const page = pages.find((item) => item.id === pageId && !item.deleted) ?? null;
  if (!page) return { ok: false, reason: MOVE_REFUSED.missing, page: null };
  const target = targetParentId ?? null;
  if (target === pageId) return { ok: false, reason: MOVE_REFUSED.self, page: null };
  if (target) {
    if (!pages.some((item) => item.id === target && !item.deleted)) {
      return { ok: false, reason: MOVE_REFUSED.missing, page: null };
    }
    if (descendantIds(pages, pageId).has(target)) {
      return { ok: false, reason: MOVE_REFUSED.descendant, page: null };
    }
  }
  // A moved page lands last among its new siblings, so the picture and Home
  // both show it where it was put rather than at a position it inherited.
  const order = pages
    .filter((item) => !item.deleted && item.id !== pageId && (item.parentId ?? null) === target)
    .reduce((highest, item) => Math.max(highest, item.order ?? 0), 0) + 1;
  return { ok: true, reason: null, page: { ...normalizePage(page), parentId: target, order } };
}

// Whether a tap on `targetId` may be the other end of a move: the page the
// dragged page, and everything under it, will sit beneath. A page can never
// move under itself or under anything it carries, so no move can make a cycle.
export function moveCandidate(pages, draggedId, targetId) {
  return movePlan(pages, draggedId, targetId);
}
