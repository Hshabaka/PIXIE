// PIXIE core/field-merge: three-way merge of one definition's field
// list. Independent additions, renames and retypes merge; divergent
// edits to the same property of the same field, and a field removed
// on one side while edited on the other, conflict visibly. A field
// removed against an untouched side is removed, the same rule a tag
// delete follows. Nothing is silently chosen. Edge worth knowing: a
// merged list that both sides grew past MAX_FIELDS is refused by
// normalizeFieldList rather than truncated, so the merge fails loudly
// and the user removes a field instead of losing one silently.
import { normalizeFieldList } from './tag-field.mjs';

const same = (left, right) => JSON.stringify(left ?? null) === JSON.stringify(right ?? null);
const propertiesOf = (field) => ({
  name: field.name, type: field.type, options: field.options,
});

export function mergeFieldLists(baseInput, localInput, remoteInput) {
  const base = normalizeFieldList(baseInput);
  const local = normalizeFieldList(localInput);
  const remote = normalizeFieldList(remoteInput);
  const baseById = new Map(base.map((field) => [field.id, field]));
  const localById = new Map(local.map((field) => [field.id, field]));
  const remoteById = new Map(remote.map((field) => [field.id, field]));
  const order = [
    ...local.map((field) => field.id),
    ...remote.map((field) => field.id).filter((id) => !localById.has(id)),
  ];
  const fields = [];
  const conflicts = [];
  for (const id of order) {
    const fromBase = baseById.get(id) ?? null;
    const left = localById.get(id) ?? null;
    const right = remoteById.get(id) ?? null;
    if (!left || !right) {
      const kept = left ?? right;
      if (!fromBase) { fields.push(kept); continue; }
      if (!same(propertiesOf(kept), propertiesOf(fromBase))) {
        conflicts.push({ fieldId: id, reason: 'tag-field-delete-vs-edit' });
      }
      continue;
    }
    const merged = { id };
    for (const key of ['name', 'type', 'options']) {
      if (same(left[key], right[key])) merged[key] = left[key];
      else if (same(left[key], fromBase?.[key])) merged[key] = right[key];
      else if (same(right[key], fromBase?.[key])) merged[key] = left[key];
      else conflicts.push({ fieldId: id, reason: `tag-field-${key}-conflict` });
    }
    if (merged.type !== 'options') merged.options = [];
    fields.push(merged);
  }
  if (conflicts.length) return { ok: false, conflicts };
  return { ok: true, fields: normalizeFieldList(fields) };
}
