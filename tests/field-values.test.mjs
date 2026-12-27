// PIXIE tests: tag field values on a page.
// Covers the value map shape, clearing, the one date/task mapping,
// a refused value that is not one of a field's options, a visible
// field conflict in the page merge, and the groups the drawer reads.
// Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createField } from '../core/tag-field.mjs';
import { createTag } from '../core/tag.mjs';
import { createPage, parsePage, serializePage } from '../core/page.mjs';
import { normalizeFieldValue, normalizeValues } from '../core/field-value.mjs';
import { applyFieldValue, pageFieldGroups } from '../core/page-values.mjs';
import { mergePages } from '../core/merge.mjs';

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

test('a schema 3 page reads with no values and writes schema 4', () => {
  const legacy = JSON.stringify({
    schema: 3, id: 'p-old', title: 'Old', lines: ['text'], tags: ['tag-design'],
    date: '2026-12-09', icon: null, color: null, parentId: null, order: 0,
    tabId: null, links: [], taskDone: false, reminderAt: null, repeat: null, deleted: false,
  });
  const page = parsePage(legacy);
  assert.deepEqual(page.values, {});
  assert.equal(page.date, '2026-12-09');
  assert.equal(JSON.parse(serializePage(page)).schema, 4);
});

test('values round-trip, and an empty or cleared value is never stored', () => {
  const page = createPage({ id: 'p1', tags: ['tag-design'], values: { 'tag-design': { 'field-date': '2026-12-09' } } });
  const parsed = parsePage(serializePage(page));
  assert.equal(parsed.values['tag-design']['field-date'], '2026-12-09');
  assert.deepEqual(normalizeValues({ 'tag-design': { 'field-date': '' } }), {});
  const cleared = applyFieldValue(parsed, [designTag], { tagId: 'tag-design', fieldId: 'field-date', value: null });
  assert.deepEqual(cleared.values, {});
  assert.equal(cleared.date, null);
});

test('the first date field drives the page date and a task checkbox drives done', () => {
  const page = createPage({ id: 'p2', tags: ['tag-design', 'tag-task'] });
  const dated = applyFieldValue(page, [designTag, taskTag], {
    tagId: 'tag-design', fieldId: 'field-date', value: '2026-12-11',
  });
  assert.equal(dated.date, '2026-12-11');
  const done = applyFieldValue(dated, [designTag, taskTag], {
    tagId: 'tag-task', fieldId: 'field-done', value: true,
  });
  assert.equal(done.taskDone, true);
  const reopened = applyFieldValue(done, [designTag, taskTag], {
    tagId: 'tag-task', fieldId: 'field-done', value: false,
  });
  assert.equal(reopened.taskDone, false);
});

test('a value that is not one of the field options is refused', () => {
  const page = createPage({ id: 'p3', tags: ['tag-design'] });
  assert.throws(() => applyFieldValue(page, [designTag], {
    tagId: 'tag-design', fieldId: 'field-status', value: 'not-an-option',
  }), /not one of this field options/);
  assert.equal(normalizeFieldValue(statusField, 'option-2'), 'option-2');
});

test('a value for an unassigned tag or an unknown field is refused', () => {
  const page = createPage({ id: 'p4', tags: ['tag-design'] });
  assert.throws(() => applyFieldValue(page, [designTag, taskTag], {
    tagId: 'tag-task', fieldId: 'field-done', value: true,
  }), /needs its tag assigned/);
  assert.throws(() => applyFieldValue(page, [designTag], {
    tagId: 'tag-design', fieldId: 'field-missing', value: 'x',
  }), /not part of the tag definition/);
});

test('two different values for one field conflict visibly instead of one winning', () => {
  const base = createPage({ id: 'p5', tags: ['tag-design'] });
  const local = applyFieldValue(base, [designTag], { tagId: 'tag-design', fieldId: 'field-status', value: 'option-1' });
  const remote = applyFieldValue(base, [designTag], { tagId: 'tag-design', fieldId: 'field-status', value: 'option-2' });
  const conflict = mergePages(base, local, remote);
  assert.equal(conflict.ok, false);
  assert.equal(conflict.conflicts[0].reason, 'field-value-conflict');
  const independent = mergePages(base, local, applyFieldValue(base, [designTag], {
    tagId: 'tag-design', fieldId: 'field-date', value: '2026-12-09',
  }));
  assert.equal(independent.ok, true);
  assert.equal(independent.page.values['tag-design']['field-date'], '2026-12-09');
  assert.equal(independent.page.values['tag-design']['field-status'], 'option-1');
});

test('page field groups join live definitions and skip a deleted tag', () => {
  const page = applyFieldValue(createPage({ id: 'p6', tags: ['tag-design', 'tag-task'] }), [designTag, taskTag], {
    tagId: 'tag-design', fieldId: 'field-date', value: '2026-12-12',
  });
  const groups = pageFieldGroups(page, [designTag, { ...taskTag, deleted: true }]);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].tagName, 'Design');
  assert.equal(groups[0].fields[0].value, '2026-12-12');
});
