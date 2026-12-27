// PIXIE core/field-value: one typed value on a page.
// Values are plain JSON under values[tagId][fieldId]. A cleared
// value is removed, never stored as null, so an absent value and an
// empty one are the same thing everywhere. Shape is validated here;
// whether a value matches its field definition is decided where the
// definition is known (core/page-values.mjs).
const MAX_VALUE = 2000;
const SCALARS = ['string', 'number', 'boolean'];

function valueError(message) {
  const error = new Error(message);
  error.code = 'malformed-value';
  return error;
}

function cleanText(value) {
  if (typeof value !== 'string') throw valueError('malformed field value');
  const trimmed = value.trim();
  if (trimmed.length > MAX_VALUE) throw valueError('field value too long');
  return trimmed || null;
}

export function normalizeFieldValue(field, value) {
  if (value === null || value === undefined || value === '') return null;
  switch (field.type) {
    case 'checkbox':
      if (typeof value !== 'boolean') throw valueError('malformed checkbox value');
      return value === true ? true : null;
    case 'number':
      if (typeof value !== 'number' || !Number.isFinite(value)) {
        throw valueError('malformed number value');
      }
      return value;
    case 'date':
      if (typeof value !== 'string' || Number.isNaN(Date.parse(value))) {
        throw valueError('malformed date value');
      }
      return value.trim();
    case 'options': {
      const id = cleanText(value);
      if (!(field.options ?? []).some((option) => option.id === id)) {
        throw valueError('value is not one of this field options');
      }
      return id;
    }
    case 'text': case 'url': case 'file': case 'onedrive': case 'dropbox': case 'link':
      return cleanText(value);
    default:
      throw valueError('unregistered field type');
  }
}

// Shape only: definitions may not be loaded on this device yet, so a
// stored value is kept exactly as written and matched to its field
// when the definition is known.
export function normalizeValues(values) {
  if (values === null || values === undefined) return {};
  if (typeof values !== 'object' || Array.isArray(values)) {
    throw valueError('malformed page values');
  }
  const out = {};
  for (const [tagId, group] of Object.entries(values)) {
    if (!group || typeof group !== 'object' || Array.isArray(group)) {
      throw valueError('malformed page values');
    }
    const fields = {};
    for (const [fieldId, value] of Object.entries(group)) {
      if (value === null || value === undefined) continue;
      if (!SCALARS.includes(typeof value)) throw valueError('malformed field value');
      if (typeof value === 'string') {
        const text = value.trim();
        if (!text) continue;
        if (text.length > MAX_VALUE) throw valueError('field value too long');
        fields[fieldId] = text;
        continue;
      }
      if (typeof value === 'number' && !Number.isFinite(value)) {
        throw valueError('malformed number value');
      }
      fields[fieldId] = value;
    }
    if (Object.keys(fields).length) out[tagId] = fields;
  }
  return out;
}
