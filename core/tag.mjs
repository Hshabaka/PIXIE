// PIXIE core: tag definition record shape and merge rules.
// A tag definition is one plain JSON file under the organized
// tags/ scope, named by its stable id (tags/<stable-id>.json).
// Pages store only tag ids in their tags array, so renaming a
// definition never rewrites any page. A definition also carries
// whether it marks a task and its typed field list; field ids are
// stable, so renaming or retyping a field never rewrites a page
// either, and the values themselves live on the page. Deleting a definition
// writes a tombstone (deleted: true) in the same file instead of
// removing it: a concurrent assignment on another device then
// meets a visible held state, never a silent orphan or cascade.
import { TAG_SCHEMA, RECORD_SCHEMAS, isStableId } from './schema-registry.mjs';
import { normalizeFieldList } from './tag-field.mjs';
import { mergeFieldLists } from './field-merge.mjs';
import { assertRegisteredVisualTokens, normalizeColorToken, normalizeIconToken } from './visual-tokens.mjs';

export { TAG_SCHEMA };

function tagError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function normalizeToken(value, label, { required = false, max = 80 } = {}) {
  if (value === null || value === undefined || value === '') {
    if (required) throw tagError('malformed-tag', `tag ${label} required`);
    return null;
  }
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max) {
    throw tagError('malformed-tag', `malformed tag ${label}`);
  }
  return value.trim();
}

export function normalizeTag(tag) {
  const id = normalizeToken(tag?.id, 'id', { required: true, max: 128 });
  if (!isStableId(id)) throw tagError('malformed-tag', 'malformed tag id');
  const known = new Set(['schema', 'id', 'name', 'icon', 'color', 'task',
    'fields', 'deleted']);
  const extras = Object.fromEntries(
    Object.entries(tag).filter(([key]) => !known.has(key)));
  return {
    ...extras,
    schema: TAG_SCHEMA,
    id,
    name: normalizeToken(tag.name, 'name', { required: true }),
    icon: normalizeIconToken(tag.icon ?? null, (m) => tagError('malformed-tag', m)),
    color: normalizeColorToken(tag.color ?? null, (m) => tagError('malformed-tag', m)),
    task: tag.task === true,
    fields: normalizeFieldList(tag.fields ?? []),
    deleted: tag.deleted === true,
  };
}

export function createTag({ id, name, icon = null, color = null, task = false, fields = [] }) {
  assertRegisteredVisualTokens({ icon, color }, (m) => tagError('malformed-tag', m));
  return normalizeTag({ id, name, icon, color, task, fields, deleted: false });
}

export function serializeTag(tag) {
  const normalized = normalizeTag(tag);
  const { schema, id, name, icon, color, task, fields, deleted, ...extras } = normalized;
  return JSON.stringify({
    ...extras, schema, id, name, icon, color, task, fields, deleted,
  }, null, 2) + '\n';
}

export function parseTag(text) {
  let raw;
  try { raw = JSON.parse(text); } catch {
    throw tagError('malformed-tag', 'malformed tag record');
  }
  if (!RECORD_SCHEMAS.tag.readable.includes(raw?.schema)) {
    throw tagError('unsupported-tag-schema', `unsupported tag schema: ${raw?.schema}`);
  }
  return normalizeTag(raw);
}

export function tagPath(id) {
  if (!isStableId(id)) throw tagError('malformed-tag', 'malformed tag id');
  return `tags/${id}.json`;
}

// Three-way definition merge. Independent field edits merge;
// divergent edits to the same field, and delete versus a field
// edit, conflict visibly. Nothing is silently chosen. A restore
// against a deleted base is the only flag change, so it wins and
// field edits made while deleted merge into the restored tag
// (divergent same-field edits still conflict) instead of the
// restore and the edit silently cancelling each other.
export function mergeTagDefinitions(baseInput, localInput, remoteInput) {
  const base = normalizeTag(baseInput);
  const local = normalizeTag(localInput);
  const remote = normalizeTag(remoteInput);
  const fieldsChanged = (tag) => ['name', 'icon', 'color', 'task']
    .some((field) => tag[field] !== base[field])
    || JSON.stringify(tag.fields) !== JSON.stringify(base.fields);
  if (local.deleted !== remote.deleted && !base.deleted) {
    const deleter = local.deleted ? local : remote;
    const editor = local.deleted ? remote : local;
    if (fieldsChanged(editor)) {
      return {
        ok: false, local, remote,
        conflicts: [{ field: 'deleted', reason: 'tag-delete-vs-edit' }],
      };
    }
    return { ok: true, tag: { ...deleter, deleted: true } };
  }
  const conflicts = [];
  const merged = {
    ...local,
    deleted: local.deleted === remote.deleted ? local.deleted : false,
  };
  const mergedFields = mergeFieldLists(base.fields, local.fields, remote.fields);
  if (!mergedFields.ok) {
    return {
      ok: false, local, remote,
      conflicts: mergedFields.conflicts.map((conflict) => ({
        field: 'fields', reason: conflict.reason, fieldId: conflict.fieldId,
      })),
    };
  }
  for (const field of ['name', 'icon', 'color', 'task']) {
    if (local[field] === remote[field]) merged[field] = local[field];
    else if (local[field] === base[field]) merged[field] = remote[field];
    else if (remote[field] === base[field]) merged[field] = local[field];
    else {
      conflicts.push({
        field, reason: `tag-${field}-conflict`,
        base: base[field], local: local[field], remote: remote[field],
      });
    }
  }
  if (conflicts.length) return { ok: false, conflicts, local, remote };
  return { ok: true, tag: normalizeTag({ ...merged, fields: mergedFields.fields }) };
}

// Assignment analysis over known pages and known definitions.
// A page referencing a tombstoned definition is held: the
// assignment is preserved exactly as stored and the user chooses
// restore-the-tag or unassign. A page referencing an id with no
// known definition is unknown: it triggers one scoped tags
// refresh, and stays visible if the definition truly is absent.
export function analyzeTagAssignments(pages, tags) {
  const byId = new Map(tags.map((tag) => [tag.id, normalizeTag(tag)]));
  const assigned = new Map(); // tagId -> [pageId]
  const unknownIds = new Set();
  for (const page of pages) {
    if (page.deleted) continue;
    for (const tagId of page.tags ?? []) {
      if (!assigned.has(tagId)) assigned.set(tagId, []);
      assigned.get(tagId).push(page.id);
      if (!byId.has(tagId)) unknownIds.add(tagId);
    }
  }
  const held = [...assigned.entries()]
    .filter(([tagId]) => byId.get(tagId)?.deleted)
    .map(([tagId, pageIds]) => ({
      type: 'tag-deleted-assigned', tagId, pageIds: [...pageIds],
    }));
  return {
    assigned,
    held,
    unknownIds: [...unknownIds],
    countFor: (tagId) => assigned.get(tagId)?.length ?? 0,
  };
}

// Delete guard, decided before any write. An assigned definition
// is blocked by default with its assignment count; only an
// explicit unassign-all choice proceeds, and assignments are
// preserved untouched until that choice is made.
export function planTagDelete(tag, pages, { unassignAll = false } = {}) {
  const definition = normalizeTag(tag);
  if (definition.deleted) return { action: 'already-deleted', pageIds: [] };
  const pageIds = pages
    .filter((page) => !page.deleted && (page.tags ?? []).includes(definition.id))
    .map((page) => page.id);
  if (!pageIds.length) return { action: 'delete', pageIds };
  if (!unassignAll) return { action: 'blocked', pageIds, count: pageIds.length };
  return { action: 'unassign-all-then-delete', pageIds, count: pageIds.length };
}
