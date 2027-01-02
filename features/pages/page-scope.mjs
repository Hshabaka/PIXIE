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

export function pagesInScope({ pages, model, scope } = {}) {
  const live = (pages ?? []).filter((page) => page && !page.deleted);
  const kind = scope?.kind ?? 'home';
  const id = scope?.id ?? null;
  if (kind === 'folder') return ordered(live.filter((page) => page.parentId === id));
  if (kind === 'hashtag') {
    return ordered(live.filter((page) => (page.tags ?? []).includes(id)));
  }
  if (kind === 'tasks') {
    const taskIds = model?.taskIds ?? new Set();
    return ordered(live.filter((page) => {
      const tags = page.tags ?? [];
      if (!tags.some((tagId) => taskIds.has(tagId))) return false;
      return !id || tags.includes(id);
    }));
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
