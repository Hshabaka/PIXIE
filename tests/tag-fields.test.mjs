// PIXIE tests: tag definition fields and their three-way merge.
// Covers the ten registered types, stable field ids, an old-shape
// tag record, the task flag, and visible field conflicts. Synthetic
// data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  FIELD_TYPES, createField, normalizeField, normalizeFieldList,
} from '../core/tag-field.mjs';
import { mergeFieldLists } from '../core/field-merge.mjs';
import { createTag, parseTag, serializeTag, mergeTagDefinitions } from '../core/tag.mjs';

const dateField = createField({ id: 'field-date', name: 'Date', type: 'date' });
const statusField = createField({
  id: 'field-status', name: 'Status', type: 'options',
  options: [{ id: 'option-1', label: 'In progress' }, { id: 'option-2', label: 'Done' }],
});
const doneField = createField({ id: 'field-done', name: 'Done', type: 'checkbox' });
const designTag = createTag({
  id: 'tag-design', name: 'Design', color: 'violet', fields: [dateField, statusField],
});
const taskTag = createTag({
  id: 'tag-task', name: 'Task', task: true, fields: [doneField],
});

test('ten field types are registered and an unknown one is refused', () => {
  assert.equal(FIELD_TYPES.length, 10);
  assert.deepEqual(FIELD_TYPES, ['text', 'number', 'date', 'options', 'checkbox',
    'link', 'url', 'file', 'onedrive', 'dropbox']);
  assert.throws(() => normalizeField({ id: 'field-x', name: 'X', type: 'colour' }),
    /unregistered field type/);
});

test('options are kept only for the options type and need unique ids', () => {
  assert.deepEqual(normalizeField({ id: 'field-t', name: 'T', type: 'text', options: [] }).options, []);
  assert.throws(() => normalizeField({
    id: 'field-o', name: 'O', type: 'options',
    options: [{ id: 'option-1', label: 'A' }, { id: 'option-1', label: 'B' }],
  }), /duplicate field option/);
});

test('a field needs a name and a stable id, and the list has one order', () => {
  assert.throws(() => normalizeField({ id: 'field-n', type: 'text' }), /field name required/);
  assert.throws(() => normalizeField({ name: 'No id', type: 'text' }), /field id required/);
  const list = normalizeFieldList([statusField, dateField]);
  assert.deepEqual(list.map((field) => field.id), ['field-status', 'field-date']);
  assert.throws(() => normalizeFieldList([dateField, dateField]), /duplicate field id/);
});

test('a schema 1 tag reads as no fields and not a task, and writes schema 2', () => {
  const legacy = JSON.stringify({
    schema: 1, id: 'tag-old', name: 'Old', icon: null, color: null, deleted: false,
  });
  const tag = parseTag(legacy);
  assert.deepEqual(tag.fields, []);
  assert.equal(tag.task, false);
  const written = JSON.parse(serializeTag(tag));
  assert.equal(written.schema, 2);
  assert.deepEqual(written.fields, []);
});

test('renaming a field keeps its id, so no page would be rewritten', () => {
  const renamed = normalizeField({ ...dateField, name: 'Due' });
  assert.equal(renamed.id, dateField.id);
  const tag = createTag({ ...designTag, fields: [renamed, statusField] });
  const parsed = parseTag(serializeTag(tag));
  assert.equal(parsed.fields[0].name, 'Due');
  assert.equal(parsed.fields[0].id, 'field-date');
});

test('independent field additions merge; divergent renames conflict', () => {
  const base = normalizeFieldList([dateField]);
  const local = normalizeFieldList([dateField, statusField]);
  const merged = mergeFieldLists(base, local, base);
  assert.equal(merged.ok, true);
  assert.deepEqual(merged.fields.map((field) => field.id), ['field-date', 'field-status']);

  const renamedLeft = normalizeFieldList([{ ...dateField, name: 'Due' }]);
  const renamedRight = normalizeFieldList([{ ...dateField, name: 'When' }]);
  const conflict = mergeFieldLists(base, renamedLeft, renamedRight);
  assert.equal(conflict.ok, false);
  assert.equal(conflict.conflicts[0].reason, 'tag-field-name-conflict');
});

test('a field removed while edited on the other side conflicts; against an idle side it goes', () => {
  const base = normalizeFieldList([dateField, statusField]);
  const removed = normalizeFieldList([dateField]);
  const edited = normalizeFieldList([dateField, { ...statusField, name: 'State' }]);
  assert.equal(mergeFieldLists(base, removed, edited).ok, false);
  const merged = mergeFieldLists(base, removed, base);
  assert.deepEqual(merged.fields.map((field) => field.id), ['field-date']);
});

test('retyping a field to something other than options drops its option list', () => {
  const retyped = mergeFieldLists(
    normalizeFieldList([statusField]),
    normalizeFieldList([{ ...statusField, type: 'text' }]),
    normalizeFieldList([statusField]),
  );
  assert.equal(retyped.ok, true);
  assert.equal(retyped.fields[0].type, 'text');
  assert.deepEqual(retyped.fields[0].options, []);
});

test('a definition merge carries the field list and the task flag', () => {
  const merged = mergeTagDefinitions(
    { ...designTag, fields: [dateField] },
    { ...designTag, fields: [dateField, statusField] },
    { ...designTag, fields: [dateField], task: true },
  );
  assert.equal(merged.ok, true);
  assert.equal(merged.tag.task, true);
  assert.deepEqual(merged.tag.fields.map((field) => field.id), ['field-date', 'field-status']);
});

test('a delete against a field edit still conflicts visibly', () => {
  const merged = mergeTagDefinitions(
    { ...designTag, fields: [dateField] },
    { ...designTag, fields: [dateField], deleted: true },
    { ...designTag, fields: [dateField, statusField] },
  );
  assert.equal(merged.ok, false);
  assert.equal(merged.conflicts[0].reason, 'tag-delete-vs-edit');
});
