// PIXIE core/tag-field: typed field definitions of one tag.
// A field has a stable id, a label, one registered type, and an
// option list for the options type only. Values live on the page
// (core/field-value.mjs), so renaming or retyping a field rewrites
// no page and a field id stays stable for the life of the
// definition. Field order is the definition order, the only order.
export const FIELD_TYPES = Object.freeze([
  'text', 'number', 'date', 'options', 'checkbox',
  'link', 'url', 'file', 'onedrive', 'dropbox',
]);
export const MAX_FIELDS = 30;
export const MAX_OPTIONS = 40;
const MAX_LABEL = 64;

function fieldError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function text(value, what, { required = false } = {}) {
  if (value === null || value === undefined || value === '') {
    if (required) throw fieldError('malformed-field', `field ${what} required`);
    return null;
  }
  if (typeof value !== 'string' || !value.trim() || value.trim().length > MAX_LABEL) {
    throw fieldError('malformed-field', `malformed field ${what}`);
  }
  return value.trim();
}

function normalizeOptions(options) {
  const seen = new Set();
  return options.slice(0, MAX_OPTIONS).map((option) => {
    const id = text(option?.id, 'option id', { required: true });
    if (seen.has(id)) throw fieldError('malformed-field', 'duplicate field option');
    seen.add(id);
    return {
      id,
      label: text(option.label, 'option label', { required: true }),
      color: text(option.color ?? null, 'option color'),
    };
  });
}

export function normalizeField(field) {
  const id = text(field?.id, 'id', { required: true });
  const type = text(field?.type, 'type', { required: true });
  if (!FIELD_TYPES.includes(type)) throw fieldError('malformed-field', 'unregistered field type');
  return {
    id,
    name: text(field.name, 'name', { required: true }),
    type,
    options: type === 'options' && Array.isArray(field.options)
      ? normalizeOptions(field.options) : [],
  };
}

export function normalizeFieldList(fields) {
  if (fields === null || fields === undefined) return [];
  if (!Array.isArray(fields)) throw fieldError('malformed-field', 'malformed field list');
  const seen = new Set();
  const list = [];
  for (const field of fields) {
    const normalized = normalizeField(field);
    if (seen.has(normalized.id)) throw fieldError('malformed-field', 'duplicate field id');
    seen.add(normalized.id);
    list.push(normalized);
  }
  if (list.length > MAX_FIELDS) throw fieldError('malformed-field', 'too many fields');
  return list;
}

export function createField({ id, name, type, options = [] }) {
  return normalizeField({ id, name, type, options });
}

export function fieldById(fields, id) {
  return (fields ?? []).find((field) => field.id === id) ?? null;
}
