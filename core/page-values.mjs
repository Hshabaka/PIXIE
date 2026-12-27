// PIXIE core/page-values: what a field value means for its page.
// One rule owns the mapping the outline depends on: the first date
// field of the first assigned tag that defines one drives page.date,
// and the first checkbox of the first assigned tag marked as a task
// drives page.taskDone. The fields drawer writes through here, so a
// row and its field can never disagree, and no second copy of that
// rule exists.
import { normalizePage } from './page.mjs';
import { normalizeFieldValue } from './field-value.mjs';
import { fieldById } from './tag-field.mjs';

function assignedTags(page, tags) {
  return (page?.tags ?? [])
    .map((id) => (tags ?? []).find((tag) => tag.id === id && !tag.deleted) ?? null)
    .filter(Boolean);
}

export function pageFieldGroups(page, tags) {
  return assignedTags(page, tags).map((tag) => ({
    tagId: tag.id,
    tagName: tag.name,
    colorToken: tag.color,
    task: tag.task === true,
    fields: (tag.fields ?? []).map((field) => ({
      ...field,
      value: page.values?.[tag.id]?.[field.id] ?? null,
    })),
  }));
}

// The driving fields are looked up live, so removing or reordering a
// definition field moves the mapping with it instead of leaving a
// stale pointer in the page file.
// The page view asks this before it offers its own date control: when
// a tag supplies a date field, that field is the only writer of the
// page date, so the page must not show a second one.
export function pageDrivingDate(page, tags) {
  return drivingDate(page, tags);
}

function drivingDate(page, tags) {
  for (const tag of assignedTags(page, tags)) {
    const field = (tag.fields ?? []).find((candidate) => candidate.type === 'date');
    if (field) return { tagId: tag.id, fieldId: field.id };
  }
  return null;
}

function drivingTask(page, tags) {
  for (const tag of assignedTags(page, tags)) {
    if (!tag.task) continue;
    const field = (tag.fields ?? []).find((candidate) => candidate.type === 'checkbox');
    if (field) return { tagId: tag.id, fieldId: field.id };
  }
  return null;
}

export function applyFieldValue(page, tags, { tagId, fieldId, value }) {
  const tag = (tags ?? []).find((candidate) => candidate.id === tagId && !candidate.deleted);
  if (!tag) throw new Error('This tag is not assigned to the page or is deleted. Nothing was written.');
  if (!(page.tags ?? []).includes(tagId)) {
    throw new Error('A field value needs its tag assigned to the page first. Nothing was written.');
  }
  const field = fieldById(tag.fields, fieldId);
  if (!field) throw new Error('This field is not part of the tag definition. Nothing was written.');
  const normalized = normalizeFieldValue(field, value);
  const values = { ...(page.values ?? {}) };
  const group = { ...(values[tagId] ?? {}) };
  if (normalized === null) delete group[fieldId];
  else group[fieldId] = normalized;
  if (Object.keys(group).length) values[tagId] = group;
  else delete values[tagId];
  const next = { ...page, values };
  const dateDriver = drivingDate(page, tags);
  if (dateDriver?.tagId === tagId && dateDriver.fieldId === fieldId) {
    next.date = normalized;
  }
  const taskDriver = drivingTask(page, tags);
  if (taskDriver?.tagId === tagId && taskDriver.fieldId === fieldId) {
    next.taskDone = normalized === true;
  }
  return normalizePage(next);
}
