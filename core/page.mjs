// PIXIE core: page record shape. Single source for page fields.
// A page is one plain JSON file. `rev` is the provider revision of
// the file as last read or written; it is never invented locally.
// Tag assignments and the page date live in this same file, so an
// ordinary tag/date edit is the same one conditional page write as
// a word or full-line edit. Tag definitions live under tags/ and
// are written only when a definition itself is created or changed.
export const PAGE_SCHEMA = 2;

function normalizeTags(tags) {
  if (!Array.isArray(tags)) throw new Error('malformed page tags');
  const seen = new Set();
  const normalized = [];
  for (const tag of tags) {
    if (typeof tag !== 'string' || !tag.trim()) throw new Error('malformed page tag');
    const value = tag.trim();
    if (!seen.has(value)) { seen.add(value); normalized.push(value); }
  }
  return normalized;
}

function normalizeDate(date) {
  if (date === null || date === undefined) return null;
  if (typeof date !== 'string' || !date.trim() || Number.isNaN(Date.parse(date))) {
    throw new Error('malformed page date');
  }
  return date;
}

export function normalizePage(page) {
  return {
    schema: PAGE_SCHEMA,
    id: page.id,
    title: page.title ?? '',
    lines: [...(page.lines ?? [])],
    tags: normalizeTags(page.tags ?? []),
    date: normalizeDate(page.date ?? null),
    deleted: page.deleted === true,
  };
}

export function createPage({ id, title = '', lines = [], tags = [], date = null }) {
  if (!id || typeof id !== 'string') throw new Error('page id required');
  return normalizePage({ id, title, lines, tags, date, deleted: false });
}

export function serializePage(page) {
  const normalized = normalizePage(page);
  return JSON.stringify({
    schema: normalized.schema, id: normalized.id, title: normalized.title,
    lines: normalized.lines, tags: normalized.tags, date: normalized.date,
    deleted: normalized.deleted,
  }, null, 2) + '\n';
}

export function parsePage(text) {
  const raw = JSON.parse(text);
  // Schema 1 pages predate tag/date fields. They parse with empty
  // metadata and are upgraded only when that page is next written;
  // schema 2 prevents an older build silently dropping metadata.
  if (raw.schema !== 1 && raw.schema !== PAGE_SCHEMA) {
    throw new Error(`unsupported page schema: ${raw.schema}`);
  }
  if (!raw.id || !Array.isArray(raw.lines)) throw new Error('malformed page record');
  return normalizePage(raw);
}

export function pagePath(id) { return `pages/${id}.json`; }
