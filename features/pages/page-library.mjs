// PIXIE features/pages: pure page-library presentation rules.
// Live page data only: titles, deleted state, and search text come
// from the pages themselves. The synthetic proof page is reserved
// for sync proof and never appears as a daily page.
export const PROOF_PAGE_ID = 'proof-page';

export function pageTitle(page) {
  const title = String(page?.title ?? '').trim();
  if (title) return title;
  const first = (page?.lines ?? []).find((line) => String(line).trim());
  return first ? String(first).trim().slice(0, 80) : 'Untitled page';
}
export function pagePreview(page) {
  const lines = (page?.lines ?? []).map((line) => String(line).trim()).filter(Boolean);
  const title = pageTitle(page);
  const rest = lines[0] === title ? lines.slice(1) : lines;
  return rest.join(' ').slice(0, 140);
}
export function visiblePages(pages, { filter = 'active', query = '' } = {}) {
  const needle = query.trim().toLowerCase();
  return pages
    .filter((page) => page.id !== PROOF_PAGE_ID)
    .filter((page) => filter === 'deleted' ? page.deleted : !page.deleted)
    .filter((page) => !needle
      || pageTitle(page).toLowerCase().includes(needle)
      || (page.lines ?? []).join('\n').toLowerCase().includes(needle))
    .sort((a, b) => pageTitle(a).localeCompare(pageTitle(b)) || a.id.localeCompare(b.id));
}
export function newPageId(cryptoObj = globalThis.crypto) {
  return `page-${cryptoObj.randomUUID()}`;
}
