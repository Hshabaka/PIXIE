// PIXIE core: the one page-title rule. A page shows its title, or the
// first line that has text, or a plain stand-in. Never blank, never a
// raw id, and capped so a runaway line cannot become a title.
export function pageTitle(page) {
  const title = String(page?.title ?? '').trim();
  if (title) return title;
  const first = (page?.lines ?? []).find((line) => String(line).trim());
  return first ? String(first).trim().slice(0, 80) : 'Untitled page';
}
