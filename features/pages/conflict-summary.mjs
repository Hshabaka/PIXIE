// PIXIE features: concise field-level conflict summary. The
// conflict panel must show what actually differs between the
// preserved local and cloud pages, not only text lines: a
// title-only conflict otherwise renders two blank versions and
// the explicit choice is uninformed. Pure formatting only; the
// summary is shown in the conflict panel and never recorded in
// Diagnostics or recent-sync history.

function sameSet(left, right) {
  const a = [...(left ?? [])].sort();
  const b = [...(right ?? [])].sort();
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

function text(value) {
  const shown = String(value ?? '').trim();
  return shown || '(empty)';
}

function optional(value) {
  return value === null || value === undefined || value === '' ? '(none)' : String(value);
}

function linesText(page) {
  const shown = (page.lines ?? []).join(' / ').trim();
  return shown || '(empty)';
}

function dateValue(value) {
  if (!value) return '(none)';
  return String(value).replace('T', ' ').replace(/:\d{2}(?:\.\d+)?Z$/, ' UTC');
}

// One sentence, one place: the conflict summary and the Home notice both
// say this when a page exists only in the deleted copy.
export const REMOVED_FROM_CLOUD = 'Permanently removed from OneDrive.';

export function summarizePageConflict(local, remote, { pages = [], tags = [] } = {}) {
  const pageById = new Map((pages ?? []).filter(Boolean).map((page) => [page.id, page]));
  const tagById = new Map((tags ?? []).filter(Boolean).map((tag) => [tag.id, tag]));
  const pageName = (id) => {
    if (!id) return 'Root (no parent)';
    const page = pageById.get(id);
    return page ? text(page.title) : `Unknown page (${id})`;
  };
  const tagName = (id) => {
    const tag = tagById.get(id);
    if (!tag) return `Unknown tag (${id})`;
    return tag.deleted ? `${tag.name} (deleted)` : tag.name;
  };
  const list = (values, format) => values?.length
    ? [...values].map(format).sort().join(', ')
    : '(none)';

  if (!remote) {
    const fields = [
      ['Title', text(local.title)],
      ['Text', linesText(local)],
      ['Deleted', local.deleted ? 'Yes' : 'No'],
    ];
    return {
      fields: fields.map(([label]) => label),
      local: fields.map(([label, value]) => `${label}: ${value}`).join('; '),
      cloud: REMOVED_FROM_CLOUD,
    };
  }

  const definitions = [
    ['Title', (page) => text(page.title), (a, b) => a.title === b.title],
    ['Text', (page) => linesText(page),
      (a, b) => JSON.stringify(a.lines ?? []) === JSON.stringify(b.lines ?? [])],
    ['Icon', (page) => optional(page.icon), (a, b) => (a.icon ?? null) === (b.icon ?? null)],
    ['Color', (page) => optional(page.color), (a, b) => (a.color ?? null) === (b.color ?? null)],
    ['Parent', (page) => pageName(page.parentId ?? null),
      (a, b) => (a.parentId ?? null) === (b.parentId ?? null)],
    ['Order', (page) => String(page.order ?? 0), (a, b) => (a.order ?? 0) === (b.order ?? 0)],
    ['Tab', (page) => optional(page.tabId), (a, b) => (a.tabId ?? null) === (b.tabId ?? null)],
    ['Tags', (page) => list(page.tags, tagName), (a, b) => sameSet(a.tags, b.tags)],
    ['Date', (page) => dateValue(page.date), (a, b) => (a.date ?? null) === (b.date ?? null)],
    ['Reminder', (page) => dateValue(page.reminderAt),
      (a, b) => (a.reminderAt ?? null) === (b.reminderAt ?? null)],
    ['Repeat', (page) => optional(page.repeat), (a, b) => (a.repeat ?? null) === (b.repeat ?? null)],
    ['Task done', (page) => page.taskDone ? 'Yes' : 'No',
      (a, b) => Boolean(a.taskDone) === Boolean(b.taskDone)],
    ['Deleted', (page) => page.deleted ? 'Yes' : 'No',
      (a, b) => Boolean(a.deleted) === Boolean(b.deleted)],
    ['Links', (page) => list(page.links, pageName), (a, b) => sameSet(a.links, b.links)],
    ['Field values', (page) => {
      const parts = [];
      for (const [tagId, bucket] of Object.entries(page.fieldValues ?? {})) {
        for (const [fieldId, value] of Object.entries(bucket ?? {})) {
          const field = (tagById.get(tagId)?.fields ?? [])
            .find((entry) => entry.id === fieldId);
          const label = field ? `${tagName(tagId)} ${field.name}` : `${tagName(tagId)} saved value`;
          parts.push(`${label}: ${typeof value === 'object' ? JSON.stringify(value) : String(value)}`);
        }
      }
      return parts.length ? parts.sort().join(', ') : '(none)';
    }, (a, b) => JSON.stringify(a.fieldValues ?? {}) === JSON.stringify(b.fieldValues ?? {})],
  ];

  let differing = definitions.filter(([, , equal]) => !equal(local, remote));
  // Relation/tag holds can point at a remote page whose stored
  // fields match the local edit; never render blank or
  // identical-Title-only versions. Context always names Text
  // and Deleted alongside Title.
  if (!differing.length) {
    differing = [definitions[0], definitions[1], definitions[12]];
  }
  const render = (page) => differing
    .map(([label, format]) => `${label}: ${format(page)}`)
    .join('; ');
  return {
    fields: differing.map(([label]) => label),
    local: render(local),
    cloud: render(remote),
  };
}
