// PIXIE features/library/nav-model: what the navigation shows, derived from
// pages and tag definitions. Home is the root list, a folder is any page that
// holds other pages, a hashtag is a tag definition with how many live pages
// carry it, and tasks are pages carrying a tag marked as a task tag. Pure
// presentation rules: no DOM, no storage, no network.
import { pageTitle } from '../pages/page-library.mjs';

function livePages(pages) {
  return (pages ?? []).filter((page) => page && !page.deleted);
}

function byOrder(left, right) {
  return (left.order - right.order) || left.name.localeCompare(right.name);
}

export function buildNavModel({ pages, tags } = {}) {
  const live = livePages(pages);
  const byId = new Map(live.map((page) => [page.id, page]));
  const children = new Map();
  for (const page of live) {
    if (!page.parentId || !byId.has(page.parentId)) continue;
    const list = children.get(page.parentId) ?? [];
    list.push(page);
    children.set(page.parentId, list);
  }
  const isFolder = (page) => page.isFolder === true || children.has(page.id);
  const entry = (page) => ({
    id: page.id,
    name: pageTitle(page),
    icon: page.icon ?? null,
    order: page.order ?? 0,
    count: (children.get(page.id) ?? []).length,
  });
  // Every folder is addressable as a scope, nested or not; the sidebar
  // tree below starts only from effective roots.
  const folders = live.filter(isFolder).map(entry).sort(byOrder);
  // A missing or deleted parent makes the page an effective root, so it
  // stays reachable instead of vanishing. A parent cycle has no root:
  // break it deterministically at its first page in sibling order and
  // walk the rest under it; stored parent links are never rewritten here.
  const roots = live.filter((page) => !page.parentId || !byId.has(page.parentId));
  const reached = new Set();
  const mark = (page) => {
    if (reached.has(page.id)) return;
    reached.add(page.id);
    for (const kid of children.get(page.id) ?? []) mark(kid);
  };
  for (const root of roots) mark(root);
  const cycleRoots = live.filter((page) => !reached.has(page.id))
    .map(entry).sort(byOrder);
  for (const candidate of cycleRoots) {
    if (reached.has(candidate.id)) continue;
    roots.push(byId.get(candidate.id));
    mark(byId.get(candidate.id));
  }
  const folderRows = [];
  const walked = new Set();
  const walk = (page, depth) => {
    if (walked.has(page.id)) return;
    walked.add(page.id);
    const kids = (children.get(page.id) ?? []).slice()
      .map(entry).sort(byOrder).map((kid) => byId.get(kid.id));
    folderRows.push({
      ...entry(page), kind: 'folder', depth, hasChildren: kids.length > 0,
    });
    for (const kid of kids) {
      if (isFolder(kid)) walk(kid, depth + 1);
      else if (!walked.has(kid.id)) {
        walked.add(kid.id);
        folderRows.push({
          ...entry(kid), kind: 'page', parentId: kid.parentId ?? null,
          depth: depth + 1, count: 0, hasChildren: false,
        });
      }
    }
  };
  for (const root of roots.filter(isFolder).map(entry).sort(byOrder)) {
    walk(byId.get(root.id), 0);
  }
  // Home is the inbox: an effective-root page that is not a folder. A
  // folder lives in the sidebar instead, so no page shows twice.
  const home = roots.filter((page) => !isFolder(page)).map(entry).sort(byOrder);
  // One pass over pages counting every tag assignment:
  // O(pages + assignments + tags), never O(tags x pages).
  const tagCounts = new Map();
  for (const page of live) {
    for (const tagId of new Set(page.tags ?? [])) {
      tagCounts.set(tagId, (tagCounts.get(tagId) ?? 0) + 1);
    }
  }
  const hashtags = (tags ?? [])
    .filter((tag) => tag && !tag.deleted)
    .map((tag) => ({
      id: tag.id,
      name: tag.name,
      color: tag.color ?? null,
      icon: tag.icon ?? null,
      task: tag.task === true,
      count: tagCounts.get(tag.id) ?? 0,
    }))
    .sort((left, right) => left.name.localeCompare(right.name));
  const taskIds = new Set(hashtags.filter((tag) => tag.task).map((tag) => tag.id));
  // The counter counts open task pages, never task tags: a page carrying
  // two task tags is one task, and a done page is no longer open work.
  const taskCount = live.filter(
    (page) => page.taskDone !== true
      && (page.tags ?? []).some((id) => taskIds.has(id)),
  ).length;
  return {
    home, folders, folderRows, hashtags, taskIds, taskCount,
    homeCount: home.length,
    folderCount: folders.length,
  };
}
