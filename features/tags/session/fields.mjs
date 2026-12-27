// PIXIE features/tags/session/fields: definition field writes.
// A field list is part of the tag definition, so adding, renaming,
// retyping, reordering or removing a field is the same conditional
// definition write as a name or color change: reviewed revision,
// three-way merge on a revision mismatch, visible conflict
// otherwise. Removing a field hides its values; it never rewrites
// any page, so no cascade and no extra requests.
import { createField, normalizeFieldList } from '../../../core/tag-field.mjs';
import { normalizeTag } from '../../../core/tag.mjs';

export function installTagFields(ctx) {
async function writeFields(id, fields) {
    const entry = ctx.requireEntry(id);
    const proposed = normalizeTag({ ...entry.tag, fields: normalizeFieldList(fields) });
    return ctx.writeDefinition(entry, proposed);
  }

  async function addFieldInner(id, { fieldId, name, type, options = [] }) {
    const entry = ctx.requireEntry(id);
    if (entry.tag.fields.some((field) => field.id === fieldId)) {
      throw new Error('This field id already exists on the tag. Nothing was written.');
    }
    return writeFields(id, [
      ...entry.tag.fields, createField({ id: fieldId, name, type, options }),
    ]);
  }

  async function updateFieldInner(id, fieldId, changes) {
    const entry = ctx.requireEntry(id);
    if (!entry.tag.fields.some((field) => field.id === fieldId)) {
      throw new Error('This field is not part of the tag definition. Nothing was written.');
    }
    return writeFields(id, entry.tag.fields.map((field) => (
      field.id === fieldId ? { ...field, ...changes } : field)));
  }

  async function removeFieldInner(id, fieldId) {
    const entry = ctx.requireEntry(id);
    return writeFields(id, entry.tag.fields.filter((field) => field.id !== fieldId));
  }

  async function moveFieldInner(id, fieldId, offset) {
    const entry = ctx.requireEntry(id);
    const index = entry.tag.fields.findIndex((field) => field.id === fieldId);
    const target = index + offset;
    if (index < 0 || target < 0 || target >= entry.tag.fields.length) {
      throw new Error('This field cannot move further in that direction. Nothing was written.');
    }
    const fields = [...entry.tag.fields];
    const [moved] = fields.splice(index, 1);
    fields.splice(target, 0, moved);
    return writeFields(id, fields);
  }

  async function setTaskInner(id, task) {
    const entry = ctx.requireEntry(id);
    return ctx.writeDefinition(entry, normalizeTag({ ...entry.tag, task: task === true }));
  }

  Object.assign(ctx, { addFieldInner, updateFieldInner, removeFieldInner, moveFieldInner, setTaskInner });
}
