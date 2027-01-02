// PIXIE core: tag definition record shape and merge rules.
// A tag definition is one plain JSON file under the organized
// tags/ scope, named by its stable id (tags/<stable-id>.json).
// Pages store only tag ids in their tags array, so renaming a
// definition never rewrites any page. Deleting a definition
// writes a tombstone (deleted: true) in the same file instead of
// removing it: a concurrent assignment on another device then
// meets a visible held state, never a silent orphan or cascade.
// Schema 2 adds fields[]: the inputs this tag asks every page
// carrying it for. Each field has a stable id (values on pages are
// keyed by it, so renaming a field rewrites no page), a name, and
// an input type. Schema 1 records parse with no fields and upgrade
// on their next write; schema 2 stops an older build dropping the
// definitions on a later write. Removing a field definition never
// touches stored page values.
import { TAG_SCHEMA, RECORD_SCHEMAS, isStableId } from './schema-registry.mjs';
import { assertRegisteredVisualTokens, normalizeColorToken, normalizeIconToken } from './visual-tokens.mjs';
import { mergeExtras, extrasChanged } from './merge.mjs';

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

export const TAG_FIELD_TYPES = Object.freeze(
  ['text', 'number', 'date', 'link', 'checkbox']);

const TAG_KNOWN = new Set(['schema', 'id', 'name', 'icon', 'color',
  'deleted', 'task', 'personal', 'fields']);
const FIELD_KNOWN = new Set(['id', 'name', 'type']);

function normalizeTagFields(fields) {
  if (fields === null || fields === undefined) return [];
  if (!Array.isArray(fields) || fields.length > 64) {
    throw tagError('malformed-tag', 'malformed tag fields');
  }
  const seen = new Set();
  return fields.map((field) => {
    if (!field || typeof field !== 'object' || Array.isArray(field)) {
      throw tagError('malformed-tag', 'malformed tag field');
    }
    const id = normalizeToken(field.id, 'field id', { required: true, max: 128 });
    if (!isStableId(id) || seen.has(id)) {
      throw tagError('malformed-tag', 'malformed tag field id');
    }
    seen.add(id);
    if (!TAG_FIELD_TYPES.includes(field.type)) {
      throw tagError('malformed-tag', 'malformed tag field type');
    }
    // Unknown per-field keys are future extras: preserved verbatim
    // (deep copied), never dropped on a rewrite by this build.
    const extras = Object.fromEntries(Object.entries(field)
      .filter(([key]) => !FIELD_KNOWN.has(key))
      .map(([key, value]) => [key, value && typeof value === 'object'
        ? JSON.parse(JSON.stringify(value)) : value]));
    return {
      ...extras,
      id,
      name: normalizeToken(field.name, 'field name', { required: true }),
      type: field.type,
    };
  });
}

export function normalizeTag(tag) {
  const id = normalizeToken(tag?.id, 'id', { required: true, max: 128 });
  if (!isStableId(id)) throw tagError('malformed-tag', 'malformed tag id');
  const extras = Object.fromEntries(
    Object.entries(tag).filter(([key]) => !TAG_KNOWN.has(key)));
  return {
    ...extras,
    schema: TAG_SCHEMA,
    id,
    name: normalizeToken(tag.name, 'name', { required: true }),
    icon: normalizeIconToken(tag.icon ?? null, (m) => tagError('malformed-tag', m)),
    color: normalizeColorToken(tag.color ?? null, (m) => tagError('malformed-tag', m)),
    // Two plain flags of the tag, not of the page: a tag is a task tag, and a
    // tag is personal. They travel with the definition, so every page that
    // carries the tag carries the meaning, and a filter can ask for either one
    // alone or for both together. A record written before they existed reads
    // as neither, which is what it meant.
    task: tag.task === true,
    personal: tag.personal === true,
    fields: normalizeTagFields(tag.fields ?? []),
    deleted: tag.deleted === true,
  };
}

export function createTag({
  id, name, icon = null, color = null, task = false, personal = false,
  fields = [],
}) {
  assertRegisteredVisualTokens({ icon, color }, (m) => tagError('malformed-tag', m));
  return normalizeTag({
    id, name, icon, color, task, personal, fields, deleted: false,
  });
}

export function serializeTag(tag) {
  const normalized = normalizeTag(tag);
  const {
    schema, id, name, icon, color, task, personal, fields, deleted, ...extras
  } = normalized;
  return JSON.stringify({
    ...extras, schema, id, name, icon, color, task, personal, fields, deleted,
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
// Field definitions merge by stable id, per key inside a field:
// independent additions and edits merge, a divergent edit of the
// same field (including delete-versus-edit and both sides adding
// different definitions under one id) conflicts visibly. Order is
// the base order, then local additions, then remote additions.
function mergeTagFields(base, local, remote, conflicts) {
  const byId = (tag) => new Map(tag.fields.map((field) => [field.id, field]));
  const [baseById, localById, remoteById] = [byId(base), byId(local), byId(remote)];
  const ids = [...new Set([
    ...base.fields.map((field) => field.id),
    ...local.fields.map((field) => field.id),
    ...remote.fields.map((field) => field.id),
  ])];
  const merged = [];
  for (const id of ids) {
    const [b, l, r] = [baseById.get(id), localById.get(id), remoteById.get(id)];
    const same = (x, y) => JSON.stringify(x ?? null) === JSON.stringify(y ?? null);
    if (same(l, r)) { if (l) merged.push(l); continue; }
    if (same(l, b)) { if (r) merged.push(r); continue; }
    if (same(r, b)) { if (l) merged.push(l); continue; }
    if (!l || !r) {
      conflicts.push({
        field: `fields/${id}`, reason: 'tag-field-delete-vs-edit',
        base: b, local: l, remote: r,
      });
      continue;
    }
    // Both edited the same field: merge key by key so an extra one
    // side added survives the other side's rename.
    const field = { id };
    const keys = new Set([
      ...Object.keys(b ?? {}), ...Object.keys(l), ...Object.keys(r),
    ]);
    keys.delete('id');
    let conflicted = false;
    for (const key of keys) {
      const [bv, lv, rv] = [b?.[key], l[key], r[key]];
      if (JSON.stringify(lv ?? null) === JSON.stringify(rv ?? null)) {
        if (lv !== undefined) field[key] = lv;
      } else if (JSON.stringify(lv ?? null) === JSON.stringify(bv ?? null)) {
        if (rv !== undefined) field[key] = rv;
      } else if (JSON.stringify(rv ?? null) === JSON.stringify(bv ?? null)) {
        if (lv !== undefined) field[key] = lv;
      } else {
        conflicted = true;
        conflicts.push({
          field: `fields/${id}`, reason: 'tag-field-conflict',
          base: b, local: l, remote: r,
        });
        break;
      }
    }
    if (!conflicted) merged.push(field);
  }
  return merged;
}

export function mergeTagDefinitions(baseInput, localInput, remoteInput) {
  const base = normalizeTag(baseInput);
  const local = normalizeTag(localInput);
  const remote = normalizeTag(remoteInput);
  const fieldsChanged = (tag) => ['name', 'icon', 'color', 'task', 'personal']
    .some((field) => tag[field] !== base[field])
    || JSON.stringify(tag.fields) !== JSON.stringify(base.fields)
    || extrasChanged(tag, base, TAG_KNOWN);
  if (local.deleted !== remote.deleted && !base.deleted) {
    const deleter = local.deleted ? local : remote;
    const editor = local.deleted ? remote : local;
    if (fieldsChanged(editor)) {
      return {
        ok: false, local, remote,
        conflicts: [{ field: 'deleted', reason: 'tag-delete-vs-edit' }],
      };
    }
    const extraConflicts = [];
    const extras = mergeExtras(base, local, remote, TAG_KNOWN, extraConflicts, 'tag');
    if (extraConflicts.length) {
      return { ok: false, local, remote, conflicts: extraConflicts };
    }
    return { ok: true, tag: normalizeTag({ ...deleter, ...extras, deleted: true }) };
  }
  const conflicts = [];
  // Future keys are decided by mergeExtras alone: spreading
  // local would resurrect a key remote deleted and drop a
  // remote-only future field.
  const merged = {
    ...mergeExtras(base, local, remote, TAG_KNOWN, conflicts, 'tag'),
    schema: local.schema, id: local.id,
    deleted: local.deleted === remote.deleted ? local.deleted : false,
  };
  for (const field of ['name', 'icon', 'color', 'task', 'personal']) {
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
  merged.fields = mergeTagFields(base, local, remote, conflicts);
  if (conflicts.length) return { ok: false, conflicts, local, remote };
  return { ok: true, tag: normalizeTag(merged) };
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
