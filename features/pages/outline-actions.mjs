// PIXIE features/pages: selected outline-row action rules.
// Pure planning over live pages/tags. UI renders the edit bar;
// this module decides availability and the exact page updates
// for outdent, indent, move, delete, tag, up, and down. Sync
// still owns conditional writes, merge, and delete operations.
import { analyzePageTree, descendantIds } from '../../core/page-tree.mjs';
import { pageTitle, PROOF_PAGE_ID } from './page-library.mjs';
import { buildOutlineRows, tagColorToken } from './outline-model.mjs';

const EPSILON = 1e-9;

function livePages(pagesInput) {
  return (pagesInput ?? []).filter(
    (page) => page && !page.deleted && page.id !== PROOF_PAGE_ID);
}

function context(pagesInput, pageId) {
  const pages = livePages(pagesInput);
  const tree = analyzePageTree(pages);
  const byId = new Map(pages.map((page) => [page.id, page]));
  const page = byId.get(pageId) ?? null;
  const parentId = page ? tree.effectiveParentId(page) : null;
  const siblings = pages
    .filter((candidate) => tree.effectiveParentId(candidate) === parentId)
    .sort((a, b) => (a.order - b.order) || a.id.localeCompare(b.id));
  const index = siblings.findIndex((candidate) => candidate.id === pageId);
  return { pages, tree, byId, page, parentId, siblings, index };
}

function childrenOf(ctx, parentId) {
  return ctx.pages
    .filter((candidate) => ctx.tree.effectiveParentId(candidate) === parentId)
    .sort((a, b) => (a.order - b.order) || a.id.localeCompare(b.id));
}

function spacedUpdates(orderedPages) {
  return orderedPages
    .map((page, index) => ({ ...page, order: index + 1 }))
    .filter((page, index) => page.order !== orderedPages[index].order);
}

function insertionUpdates(page, siblings, insertIndex, parentId) {
  const before = siblings[insertIndex - 1] ?? null;
  const after = siblings[insertIndex] ?? null;
  const beforeOrder = Number.isFinite(before?.order) ? before.order : null;
  const afterOrder = Number.isFinite(after?.order) ? after.order : null;
  let order = null;
  if (beforeOrder !== null && afterOrder !== null
    && afterOrder - beforeOrder > EPSILON) {
    order = beforeOrder + ((afterOrder - beforeOrder) / 2);
  } else if (beforeOrder !== null && afterOrder === null) order = beforeOrder + 1;
  else if (beforeOrder === null && afterOrder !== null) order = afterOrder - 1;
  else if (!before && !after) order = 1;
  if (order !== null) return [{ ...page, parentId, order }];
  const ordered = [
    ...siblings.slice(0, insertIndex),
    { ...page, parentId },
    ...siblings.slice(insertIndex),
  ];
  return spacedUpdates(ordered);
}

export function buildOutlineActionState(pagesInput, pageId, tagsInput = []) {
  const ctx = context(pagesInput, pageId);
  if (!ctx.page) return null;
  const descendants = descendantIds(ctx.pages, pageId);
  const rows = buildOutlineRows(ctx.pages, tagsInput);
  const moveTargets = [
    {
      id: null, title: 'Root', depth: 0,
      current: ctx.parentId === null,
    },
    ...rows
      .filter((row) => row.id !== pageId && !descendants.has(row.id))
      .map((row) => ({
        id: row.id, title: row.title, depth: row.depth + 1,
        current: ctx.parentId === row.id,
      })),
  ];
  const assigned = new Set(ctx.page.tags ?? []);
  const tagOptions = (tagsInput ?? [])
    .filter((tag) => tag && !tag.deleted)
    .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
    .map((tag) => ({
      id: tag.id,
      name: tag.name,
      icon: tag.icon ?? null,
      colorToken: tagColorToken(tag.color),
      assigned: assigned.has(tag.id),
    }));
  return {
    pageId,
    title: pageTitle(ctx.page),
    canOutdent: ctx.parentId !== null,
    canIndent: ctx.index > 0,
    canMove: moveTargets.some((target) => !target.current),
    canDelete: true,
    canTag: tagOptions.length > 0,
    canUp: ctx.index > 0,
    canDown: ctx.index >= 0 && ctx.index < ctx.siblings.length - 1,
    moveTargets,
    tagOptions,
  };
}

export function planOutlineAction(pagesInput, pageId, action, argument = null, tagsInput = []) {
  const ctx = context(pagesInput, pageId);
  if (!ctx.page) return null;
  const { page, parentId, siblings, index } = ctx;

  if (action === 'delete') return { delete: true, updates: [] };

  if (action === 'outdent') {
    if (!parentId) return null;
    const parent = ctx.byId.get(parentId);
    const grandparentId = parent ? ctx.tree.effectiveParentId(parent) : null;
    const targetSiblings = childrenOf(ctx, grandparentId)
      .filter((candidate) => candidate.id !== pageId);
    const parentIndex = targetSiblings.findIndex(
      (candidate) => candidate.id === parentId);
    return {
      updates: insertionUpdates(
        page, targetSiblings, parentIndex + 1, grandparentId),
    };
  }

  if (action === 'indent') {
    const previous = siblings[index - 1] ?? null;
    if (!previous) return null;
    const targetSiblings = childrenOf(ctx, previous.id)
      .filter((candidate) => candidate.id !== pageId);
    return {
      updates: insertionUpdates(
        page, targetSiblings, targetSiblings.length, previous.id),
    };
  }

  if (action === 'move') {
    const targetParentId = argument || null;
    if (targetParentId === parentId) return null;
    if (targetParentId) {
      const target = ctx.byId.get(targetParentId);
      if (!target || targetParentId === pageId
        || descendantIds(ctx.pages, pageId).has(targetParentId)) return null;
    }
    const targetSiblings = childrenOf(ctx, targetParentId)
      .filter((candidate) => candidate.id !== pageId);
    return {
      updates: insertionUpdates(
        page, targetSiblings, targetSiblings.length, targetParentId),
    };
  }

  if (action === 'tag') {
    const tag = (tagsInput ?? []).find(
      (candidate) => candidate?.id === argument && !candidate.deleted);
    if (!tag) return null;
    const tags = [...(page.tags ?? [])];
    const nextTags = tags.includes(tag.id)
      ? tags.filter((id) => id !== tag.id)
      : [...tags, tag.id];
    return { updates: [{ ...page, tags: nextTags }] };
  }

  if (action === 'up' || action === 'down') {
    const otherIndex = action === 'up' ? index - 1 : index + 1;
    const other = siblings[otherIndex] ?? null;
    if (!other) return null;
    if (Number.isFinite(page.order) && Number.isFinite(other.order)
      && Math.abs(page.order - other.order) > EPSILON) {
      return {
        updates: [
          { ...page, order: other.order },
          { ...other, order: page.order },
        ],
      };
    }
    const ordered = [...siblings];
    [ordered[index], ordered[otherIndex]] = [ordered[otherIndex], ordered[index]];
    return { updates: spacedUpdates(ordered) };
  }

  return null;
}
