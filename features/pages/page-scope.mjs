// PIXIE features/library/page-scope: which pages the list shows for the scope
// he picked, and what the list header calls that scope. One scope at a time:
// Home, a folder, a hashtag, or tasks (all hashtags or one). Pure rules.
import { pageTitle } from '../pages/page-library.mjs';

function ordered(pages) {
  return [...pages].sort(
    (left, right) => ((left.order ?? 0) - (right.order ?? 0))
      || pageTitle(left).localeCompare(pageTitle(right)),
  );
}

export function pagesInScope({ pages, model, scope, query = '' } = {}) {
  const live = (pages ?? []).filter((page) => page && !page.deleted);
  const kind = scope?.kind ?? 'home';
  const id = scope?.id ?? null;
  // Search reads only the pages already on this device (no new sync
  // reference): title, body lines and hashtag names, case-insensitive.
  const needle = String(query ?? '').trim().toLowerCase();
  if (needle) {
    const tagName = new Map((model?.hashtags ?? []).map((tag) => [tag.id, tag.name]));
    return ordered(live.filter((page) => [
      pageTitle(page),
      ...(page.lines ?? []),
      ...(page.tags ?? []).map((tagId) => tagName.get(tagId) ?? ''),
    ].some((text) => String(text).toLowerCase().includes(needle))));
  }
  if (kind === 'folder') return ordered(live.filter((page) => page.parentId === id));
  if (kind === 'hashtag') {
    return ordered(live.filter((page) => (page.tags ?? []).includes(id)));
  }
  if (kind === 'tasks') {
    const taskIds = model?.taskIds ?? new Set();
    const rows = ordered(live.filter((page) => {
      const tags = page.tags ?? [];
      if (!tags.some((tagId) => taskIds.has(tagId))) return false;
      return !id || tags.includes(id);
    }));
    // Open tasks first; done pages stay listed so Reopen is one tap away.
    return [...rows.filter((page) => page.taskDone !== true),
      ...rows.filter((page) => page.taskDone === true)];
  }
  if (kind === 'hashtags') return [];
  const homeIds = new Set((model?.home ?? []).map((entry) => entry.id));
  return ordered(live.filter((page) => homeIds.has(page.id)));
}

export function scopeTitle({ model, scope } = {}) {
  const kind = scope?.kind ?? 'home';
  const id = scope?.id ?? null;
  if (kind === 'folder') {
    return model?.folders?.find((folder) => folder.id === id)?.name ?? 'Folder';
  }
  if (kind === 'hashtag') {
    const name = model?.hashtags?.find((tag) => tag.id === id)?.name ?? '';
    return name ? `#${name.replace(/^#/, '')}` : 'Hashtag';
  }
  if (kind === 'tasks') return 'Tasks';
  if (kind === 'hashtags') return 'Hashtags';
  return 'Home';
}
