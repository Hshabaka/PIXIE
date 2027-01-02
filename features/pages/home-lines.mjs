// PIXIE features/pages/home-lines: Home is a flat list of lines and every line
// is a page. The list is the live pages in their stored order, with the words a
// person sees and the tag ids that page carries. Depth and dates stay out.
import { pageTitle } from './page-library.mjs';
import { createPage } from '../../core/page.mjs';

export function homeLines(pages) {
  return (pages ?? [])
    .filter((page) => page && !page.deleted)
    .map((page) => ({
      id: page.id, text: pageTitle(page), order: page.order ?? 0, tags: page.tags ?? [],
    }))
    .sort((left, right) => (left.order - right.order) || left.text.localeCompare(right.text))
    .map(({ id, text, tags }) => ({ id, text, tags }));
}

// What a typed line becomes: the words as typed, trimmed, and never empty.
export function lineFromText(text) {
  // One line is one page, so a pasted newline becomes a space instead of
  // splitting the words across rows nobody can edit.
  const value = String(text ?? '').replace(/\s+/g, ' ').trim();
  return value ? { title: value, lines: [value] } : null;
}

// A typed line becomes a page whose first line is the typed words. The
// scope it was typed in travels with it: a folder scope parents the page
// there and a hashtag/tasks scope tags it, so creating never jumps scope.
export function createLinePage({ id, text, order, parentId = null, tags = [] }) {
  const spec = lineFromText(text);
  if (!spec) return null;
  return createPage({
    id, title: spec.title, lines: spec.lines, order, parentId, tags,
  });
}

// The opened page body is every line after the title line. Writing it
// back keeps that title line and replaces only the body, so typing in
// the page can never rename it or lose the first line.
export function pageBodyText(page) {
  const lines = page?.lines ?? [];
  const body = lines.length && lines[0].trim() === String(page?.title ?? '').trim()
    ? lines.slice(1) : lines;
  return body.join('\n');
}

export function pageWithBodyText(page, text) {
  const value = String(text ?? '').replace(/\r\n?/g, '\n');
  const body = value === '' ? [] : value.split('\n');
  const lines = page?.lines ?? [];
  const hasTitleLine = lines.length
    && lines[0].trim() === String(page?.title ?? '').trim();
  const next = hasTitleLine || page?.title
    ? [page.title, ...body] : body;
  return { ...page, lines: next };
}
