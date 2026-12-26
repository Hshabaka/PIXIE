// PIXIE core: page record shape. Single source for page fields.
// A page is one plain JSON file. `rev` is the provider revision of
// the file as last read or written; it is never invented locally.
export const PAGE_SCHEMA = 1;

export function createPage({ id, title = '', lines = [] }) {
  if (!id || typeof id !== 'string') throw new Error('page id required');
  return { schema: PAGE_SCHEMA, id, title, lines: [...lines], deleted: false };
}

export function serializePage(page) {
  return JSON.stringify({
    schema: page.schema, id: page.id, title: page.title,
    lines: page.lines, deleted: page.deleted === true,
  }, null, 2) + '\n';
}

export function parsePage(text) {
  const raw = JSON.parse(text);
  if (raw.schema !== PAGE_SCHEMA) throw new Error(`unsupported page schema: ${raw.schema}`);
  if (!raw.id || !Array.isArray(raw.lines)) throw new Error('malformed page record');
  return { schema: raw.schema, id: raw.id, title: raw.title ?? '', lines: raw.lines, deleted: raw.deleted === true };
}

export function pagePath(id) { return `pages/${id}.json`; }
