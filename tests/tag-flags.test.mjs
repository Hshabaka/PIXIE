// PIXIE tests: the two tag flags and the filter question they answer.
// A flag lives on the definition, never on the page; a record written before
// the flags existed reads as neither; asking for both flags means the page
// carries a task tag and a personal tag, whether that is one tag or two.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  TAG_FIELD_TYPES, createTag, mergeTagDefinitions, parseTag, serializeTag,
} from '../core/tag.mjs';
import {
  TAG_FIELD_TYPE_OPTIONS, cleanTagFieldDraft, countByTagFlag,
  pagesMatchingTagFlags, tagFieldDraft, tagFlags,
} from '../features/tags/tag-flags.mjs';
import { readFileSync } from 'node:fs';

const ID = 'tag-11111111-1111-4111-8111-111111111111';
const ID2 = 'tag-22222222-2222-4222-8222-222222222222';

test('a new tag is neither a task tag nor a personal tag', () => {
  const tag = createTag({ id: ID, name: 'Work' });
  assert.deepEqual(tagFlags(tag), { task: false, personal: false });
});

test('both flags survive a write and a read', () => {
  const tag = createTag({ id: ID, name: 'Work', task: true, personal: true });
  const read = parseTag(serializeTag(tag));
  assert.equal(read.task, true);
  assert.equal(read.personal, true);
  assert.deepEqual(tagFlags(read), { task: true, personal: true });
});

test('a record written before the flags existed reads as neither', () => {
  const old = JSON.stringify({
    schema: 1, id: ID, name: 'Work', icon: null, color: null, deleted: false,
  });
  const tag = parseTag(old);
  assert.equal(tag.task, false);
  assert.equal(tag.personal, false);
});

test('a flag edit merges when the other side did not touch it', () => {
  const base = createTag({ id: ID, name: 'Work' });
  const local = createTag({ id: ID, name: 'Work', task: true });
  const remote = createTag({ id: ID, name: 'Job' });
  const result = mergeTagDefinitions(base, local, remote);
  assert.equal(result.ok, true);
  assert.equal(result.tag.name, 'Job');
  assert.equal(result.tag.task, true);
});

test('two devices setting the same flag never conflict, and one side wins by merge', () => {
  const base = createTag({ id: ID, name: 'Work' });
  const local = createTag({ id: ID, name: 'Work', personal: true });
  const remote = createTag({ id: ID, name: 'Work', personal: true });
  const same = mergeTagDefinitions(base, local, remote);
  assert.equal(same.ok, true);
  assert.equal(same.tag.personal, true);
  // A flag is one bit, so both sides cannot disagree in a way the base does
  // not already settle: the one side that changed it wins, silently and safely.
  const oneSided = mergeTagDefinitions(base, local, base);
  assert.equal(oneSided.ok, true);
  assert.equal(oneSided.tag.personal, true);
  const cleared = mergeTagDefinitions(
    createTag({ id: ID, name: 'Work', personal: true }),
    createTag({ id: ID, name: 'Work', personal: false }),
    createTag({ id: ID, name: 'Work', personal: false }),
  );
  assert.equal(cleared.ok, true);
  assert.equal(cleared.tag.personal, false);
});

const tags = [
  createTag({ id: ID, name: 'Work', task: true }),
  createTag({ id: ID2, name: 'Family', personal: true }),
];
const pages = [
  { id: 'p1', title: 'Ship the release', tags: [ID], deleted: false },
  { id: 'p2', title: 'Call mum', tags: [ID2], deleted: false },
  { id: 'p3', title: 'Plan the week', tags: [ID, ID2], deleted: false },
  { id: 'p4', title: 'No tag at all', tags: [], deleted: false },
  { id: 'p5', title: 'Gone', tags: [ID], deleted: true },
];

test('no flag chosen keeps every live page and drops the deleted one', () => {
  assert.deepEqual(
    pagesMatchingTagFlags(pages, tags).map((page) => page.id),
    ['p1', 'p2', 'p3', 'p4'],
  );
});

test('task alone, personal alone', () => {
  assert.deepEqual(
    pagesMatchingTagFlags(pages, tags, { task: true }).map((page) => page.id),
    ['p1', 'p3'],
  );
  assert.deepEqual(
    pagesMatchingTagFlags(pages, tags, { personal: true }).map((page) => page.id),
    ['p2', 'p3'],
  );
});

test('both flags together mean the page carries both, not either', () => {
  assert.deepEqual(
    pagesMatchingTagFlags(pages, tags, { task: true, personal: true })
      .map((page) => page.id),
    ['p3'],
  );
});

test('a page whose one tag is both flags matches the pair on its own', () => {
  const both = createTag({ id: ID, name: 'Work', task: true, personal: true });
  assert.deepEqual(
    pagesMatchingTagFlags([{ id: 'p1', tags: [ID], deleted: false }], [both], { task: true, personal: true })
      .map((page) => page.id),
    ['p1'],
  );
});

test('an unknown tag id never matches a flag', () => {
  const page = [{ id: 'p9', tags: ['tag-99999999-9999-4999-8999-999999999999'], deleted: false }];
  assert.deepEqual(pagesMatchingTagFlags(page, tags, { task: true }), []);
});

test('the count beside a switch is the number of live pages it keeps', () => {
  assert.equal(countByTagFlag(pages, tags, 'task'), 2);
  assert.equal(countByTagFlag(pages, tags, 'personal'), 2);
});

test('field draft: type options are the core registry, draft validates before save', () => {
  assert.deepEqual(TAG_FIELD_TYPE_OPTIONS.map((option) => option.value),
    [...TAG_FIELD_TYPES]);
  const tag = createTag({
    id: ID, name: 'Work',
    fields: [{ id: 'field-cost', name: 'Cost', type: 'number', futureHint: 1 }],
  });
  const draft = tagFieldDraft(tag);
  draft[0].name = 'Price';
  assert.equal(tag.fields[0].name, 'Cost', 'draft is a copy, not the definition');
  assert.deepEqual(cleanTagFieldDraft(draft).fields,
    [{ id: 'field-cost', name: 'Price', type: 'number', futureHint: 1 }],
    'future per-field extras ride through a save');
  assert.match(cleanTagFieldDraft([{ id: 'field-a', name: ' ', type: 'text' }]).error,
    /needs a name/);
  assert.match(cleanTagFieldDraft([
    { id: 'field-a', name: 'Cost', type: 'number' },
    { id: 'field-b', name: 'cost', type: 'text' },
  ]).error, /Two fields/);
  const index = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.ok(index.includes('id="tag-fields"'), 'Settings draws field definitions');
  assert.ok(index.includes('id="tag-field-add"'), 'Settings can add a field');
});
