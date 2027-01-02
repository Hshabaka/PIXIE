// PIXIE core: page record shape. Single source for page fields.
// A page is one plain JSON file. `rev` is the provider revision of
// the file as last read or written; it is never invented locally.
// Tag assignments, date, icon, parent, and sibling order live in
// this same file, so rename/icon/move/tag/date are the same one
// conditional page write as a word or full-line edit. The stable
// page id (and therefore filename) never changes on rename/move.
// Tag definitions live under tags/ and are written only when a
// definition itself is created or changed.
import { PAGE_SCHEMA, RECORD_SCHEMAS, isStableId, requireStableId } from './schema-registry.mjs';
import { assertRegisteredVisualTokens, normalizeColorToken, normalizeIconToken } from './visual-tokens.mjs';

export { PAGE_SCHEMA };

// Parse/validation failures carry a safe machine code so sync
// history can retain why an attempt broke (for example an older
// shell meeting a newer schema) without persisting messages or
// page content.
function pageError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function normalizeTags(tags) {
  if (!Array.isArray(tags)) throw pageError('malformed-page', 'malformed page tags');
  const seen = new Set();
  const normalized = [];
  for (const tag of tags) {
    if (typeof tag !== 'string' || !tag.trim()) throw pageError('malformed-page', 'malformed page tag');
    const value = tag.trim();
    if (!isStableId(value)) throw pageError('malformed-page', 'malformed page tag id');
    if (!seen.has(value)) { seen.add(value); normalized.push(value); }
  }
  return normalized;
}

function normalizeParentId(parentId, id) {
  if (parentId === null || parentId === undefined || parentId === '') return null;
  if (typeof parentId !== 'string' || !parentId.trim()) {
    throw pageError('malformed-page', 'malformed page parent');
  }
  const value = parentId.trim();
  if (!isStableId(value)) throw pageError('malformed-page', 'malformed page parent id');
  if (value === id) throw pageError('malformed-page', 'page cannot be its own parent');
  return value;
}

function normalizeOrder(order) {
  if (order === null || order === undefined) return 0;
  if (typeof order !== 'number' || !Number.isFinite(order)) {
    throw pageError('malformed-page', 'malformed page order');
  }
  return order;
}

function normalizeToken(value, label) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value !== 'string' || !value.trim() || value.trim().length > 64) {
    throw pageError('malformed-page', `malformed page ${label}`);
  }
  return value.trim();
}

function normalizeLinks(links, id) {
  if (!Array.isArray(links)) throw pageError('malformed-page', 'malformed page links');
  const seen = new Set();
  const normalized = [];
  for (const link of links) {
    if (typeof link !== 'string' || !link.trim()) throw pageError('malformed-page', 'malformed page link');
    const value = link.trim();
    if (!isStableId(value)) throw pageError('malformed-page', 'malformed page link id');
    if (value === id) throw pageError('malformed-page', 'page cannot link to itself');
    if (!seen.has(value)) { seen.add(value); normalized.push(value); }
  }
  return normalized;
}

function normalizeDate(date) {
  if (date === null || date === undefined) return null;
  if (typeof date !== 'string' || !date.trim() || Number.isNaN(Date.parse(date))) {
    throw pageError('malformed-page', 'malformed page date');
  }
  return date;
}

export function normalizePage(page) {
  if (!page || typeof page !== 'object') throw pageError('malformed-page', 'malformed page record');
  const id = requireStableId(page.id, 'page id');
  if (page.title !== undefined && typeof page.title !== 'string') {
    throw pageError('malformed-page', 'malformed page title');
  }
  if (page.lines !== undefined && (!Array.isArray(page.lines)
      || page.lines.some((line) => typeof line !== 'string'))) {
    throw pageError('malformed-page', 'malformed page lines');
  }
  const known = new Set(['schema', 'id', 'title', 'lines', 'tags', 'date',
    'icon', 'color', 'parentId', 'order', 'tabId', 'links', 'taskDone',
    'reminderAt', 'repeat', 'editedAt', 'deleted', 'isFolder']);
  const extras = Object.fromEntries(
    Object.entries(page).filter(([key]) => !known.has(key)));
  return {
    ...extras,
    schema: PAGE_SCHEMA,
    id,
    title: page.title ?? '',
    lines: [...(page.lines ?? [])],
    tags: normalizeTags(page.tags ?? []),
    date: normalizeDate(page.date ?? null),
    icon: normalizeIconToken(page.icon ?? null, (m) => pageError('malformed-page', m)),
    color: normalizeColorToken(page.color ?? null, (m) => pageError('malformed-page', m)),
    parentId: normalizeParentId(page.parentId ?? null, id),
    order: normalizeOrder(page.order ?? 0),
    tabId: normalizeToken(page.tabId ?? null, 'tab'),
    links: normalizeLinks(page.links ?? [], id),
    taskDone: page.taskDone === true,
    reminderAt: normalizeDate(page.reminderAt ?? null),
    repeat: normalizeToken(page.repeat ?? null, 'repeat'),
    editedAt: normalizeDate(page.editedAt ?? null),
    deleted: page.deleted === true,
    isFolder: page.isFolder === true,
  };
}

export function createPage({ id, title = '', lines = [], tags = [], date = null, icon = null, color = null, parentId = null, order = 0, tabId = null, links = [], taskDone = false, reminderAt = null, repeat = null, editedAt = null, isFolder = false }) {
  requireStableId(id, 'page id');
  assertRegisteredVisualTokens({ icon, color }, (m) => pageError('malformed-page', m));
  return normalizePage({ id, title, lines, tags, date, icon, color, parentId, order, tabId, links, taskDone, reminderAt, repeat, editedAt, deleted: false, isFolder });
}

export function serializePage(page) {
  const normalized = normalizePage(page);
  const { schema, id, title, lines, tags, date, icon, color, parentId,
    order, tabId, links, taskDone, reminderAt, repeat, editedAt, deleted, isFolder,
    ...extras } = normalized;
  return JSON.stringify({
    ...extras,
    schema, id, title,
    lines, tags, date,
    icon, color,
    parentId, order, tabId,
    links, taskDone,
    reminderAt, repeat,
    editedAt,
    deleted, isFolder,
  }, null, 2) + '\n';
}

export function parsePage(text) {
  let raw;
  try {
    raw = JSON.parse(text);
  } catch {
    throw pageError('malformed-page-json', 'malformed page JSON');
  }
  // Schema 1/2 pages predate relation fields and schema 3
  // predates the registered folder flag (it travelled as an extra).
  // They parse with
  // root/no-icon/default-order metadata and are upgraded only when
  // that page is next written; schema 4 prevents an older build
  // silently dropping icon/parent/order/isFolder on a later write. The
  // coded error lets that older shell's sync history say exactly
  // this instead of an unexplained failed attempt.
  if (!RECORD_SCHEMAS.page.readable.includes(raw?.schema)) {
    throw pageError('unsupported-page-schema', `unsupported page schema: ${raw?.schema}`);
  }
  if (!raw.id || !Array.isArray(raw.lines)) {
    throw pageError('malformed-page', 'malformed page record');
  }
  return normalizePage(raw);
}

export function pagePath(id) { return `pages/${requireStableId(id, 'page id')}.json`; }

// Duplicate is a new stable id with copied content/relations.
// It is never deleted, and links do not point back to the source
// unless the user explicitly adds that link later.
export function duplicatePage(page, newId) {
  const source = normalizePage(page);
  return normalizePage({ ...source, id: newId, deleted: false, taskDone: false });
}
