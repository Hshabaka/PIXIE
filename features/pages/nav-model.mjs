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
  const children = new Map();
  for (const page of live) {
    if (!page.parentId) continue;
    const list = children.get(page.parentId) ?? [];
    list.push(page);
    children.set(page.parentId, list);
  }
  const folders = live
    .filter((page) => !page.parentId && (children.has(page.id) || page.isFolder === true))
    .map((page) => ({
      id: page.id,
      name: pageTitle(page),
      icon: page.icon ?? null,
      order: page.order ?? 0,
      count: (children.get(page.id) ?? []).length,
    }))
    .sort(byOrder);
  // The sidebar shows the whole tree under each folder: a row per folder and
  // a row per page it holds, each with its depth so nesting reads at a
  // glance. Every row carries its kind, so the row's own menu knows whether
  // it may change an icon (folders) or only rename and delete (pages).
  const folderRows = [];
  const walk = (page, depth) => {
    const kids = (children.get(page.id) ?? []).slice().sort(byOrder);
    folderRows.push({
      id: page.id,
      kind: 'folder',
      name: pageTitle(page),
      icon: page.icon ?? null,
      depth,
      count: kids.length,
      hasChildren: kids.length > 0,
    });
    for (const kid of kids) {
      if (children.has(kid.id)) walk(kid, depth + 1);
      else {
        folderRows.push({
          id: kid.id,
          kind: 'page',
          parentId: kid.parentId ?? null,
          name: pageTitle(kid),
          icon: kid.icon ?? null,
          depth: depth + 1,
          count: 0,
          hasChildren: false,
        });
      }
    }
  };
  for (const folder of folders) walk(live.find((page) => page.id === folder.id), 0);
  // Home is the inbox: a page that is not inside a folder and does not hold
  // pages of its own. A page with children has become a folder and lives in
  // the sidebar instead, so the two lists never show the same page twice.
  const home = live
    .filter((page) => !page.parentId && !children.has(page.id) && page.isFolder !== true)
    .map((page) => ({
      id: page.id,
      name: pageTitle(page),
      order: page.order ?? 0,
    }))
    .sort(byOrder);
  const hashtags = (tags ?? [])
    .filter((tag) => tag && !tag.deleted)
    .map((tag) => ({
      id: tag.id,
      name: tag.name,
      color: tag.color ?? null,
      icon: tag.icon ?? null,
      task: tag.task === true,
      count: live.filter((page) => (page.tags ?? []).includes(tag.id)).length,
    }))
    .sort((left, right) => left.name.localeCompare(right.name));
  const taskIds = new Set(hashtags.filter((tag) => tag.task).map((tag) => tag.id));
  const taskCount = live.filter(
    (page) => (page.tags ?? []).some((id) => taskIds.has(id)),
  ).length;
  return {
    home, folders, folderRows, hashtags, taskIds, taskCount,
    homeCount: home.length,
    folderCount: folders.length,
  };
}
