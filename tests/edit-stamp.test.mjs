// PIXIE tests: the edited timestamp the approved mockups show under a page
// name. When it stamps, how it reads on screen, and that it rides on the page
// record itself through create, edit, rename and delete, so it syncs and
// backs up with the page instead of living in a side file.
import test from 'node:test';
import assert from 'node:assert/strict';
import { stampEdit } from '../features/pages/page-edit-stamp.mjs';
import { editedLabel, pageMeta } from '../features/pages/page-meta.mjs';
import { createPage, parsePage, serializePage } from '../core/page.mjs';
import { createSyncSession } from '../app/registry.mjs';
import { createMemoryStore } from './memory-store.mjs';

const NOW = '2027-01-02T09:00:00.000Z';
const page = (id, extra = {}) => createPage({ id, title: id, lines: [], ...extra });

test('a visible change stamps the page, a silent write keeps its stamp', () => {
  const before = { ...page('page-stamp-1'), editedAt: '2027-01-01T00:00:00.000Z' };
  assert.equal(stampEdit(before, { ...before, title: 'Renamed' }, NOW), NOW, 'rename');
  assert.equal(stampEdit(before, { ...before, lines: ['one'] }, NOW), NOW, 'text');
  assert.equal(stampEdit(before, { ...before, tags: ['tag-1'] }, NOW), NOW, 'tags');
  assert.equal(stampEdit(before, { ...before, parentId: 'page-folder' }, NOW), NOW, 'move');
  assert.equal(stampEdit(before, { ...before, deleted: true }, NOW), before.editedAt,
    'a delete carries the delete time from the caller, not from a visible-field diff');
  assert.equal(stampEdit(null, page('page-stamp-2'), NOW), NOW, 'a first write stamps');
});

test('the page record round-trips its edited time', () => {
  const built = createPage({ id: 'page-stamp-3', title: 'Carried', editedAt: NOW });
  assert.equal(built.editedAt, NOW);
  assert.equal(parsePage(serializePage(built)).editedAt, NOW);
  assert.equal(createPage({ id: 'page-stamp-4' }).editedAt, null, 'no stamp until a write');
});

test('the meta line says just now, minutes, hours, yesterday and days', () => {
  const at = (ms) => new Date(Date.parse(NOW) - ms).toISOString();
  assert.equal(editedLabel(at(20_000), Date.parse(NOW)), 'edited just now');
  assert.equal(editedLabel(at(5 * 60_000), Date.parse(NOW)), 'edited 5m ago');
  assert.equal(editedLabel(at(2 * 3_600_000), Date.parse(NOW)), 'edited 2h ago');
  assert.equal(editedLabel(at(26 * 3_600_000), Date.parse(NOW)), 'edited yesterday');
  assert.equal(editedLabel(at(3 * 86_400_000), Date.parse(NOW)), 'edited 3d ago');
  assert.equal(editedLabel(null, Date.parse(NOW)), null);
  assert.equal(editedLabel('not a date', Date.parse(NOW)), null);
});

test('the meta line names the folder, or Home for a root page', () => {
  const folder = createPage({ id: 'page-folder', title: 'Projects' });
  const child = createPage({ id: 'page-child', title: 'Plan', parentId: 'page-folder', editedAt: NOW });
  const root = createPage({ id: 'page-root', title: 'Loose', editedAt: NOW });
  assert.equal(pageMeta({ page: child, pages: [folder, child], nowMs: Date.parse(NOW) }),
    'Projects · edited just now');
  assert.equal(pageMeta({ page: root, pages: [folder, root], nowMs: Date.parse(NOW) }),
    'Home · edited just now');
  assert.equal(pageMeta({ page: createPage({ id: 'page-plain', title: 'Plain' }), pages: [] }),
    'Home', 'a page with no stamp shows its folder only');
});

test('create, edit, rename and delete carry the edited time through sync', async () => {
  const store = createMemoryStore();
  const session = createSyncSession({ store, deviceId: 'device-laptop' });
  const created = session.createLocalPage({ id: 'page-stamp-sync', title: 'First', lines: ['one'] });
  assert.ok(created.editedAt, 'a new page is stamped at creation');
  await session.syncAll();
  const uploaded = JSON.parse((await store.read('pages/page-stamp-sync.json')).text);
  assert.equal(uploaded.editedAt, created.editedAt, 'the stamp reaches the cloud with the page');

  // A write that changes nothing visible keeps the stamp it had.
  session.setLocal({ ...session.getLocal('page-stamp-sync'), order: 0 });
  assert.equal(session.getLocal('page-stamp-sync').editedAt, created.editedAt);

  // A rename stamps again, later than the creation stamp, and syncs.
  session.setLocal({ ...session.getLocal('page-stamp-sync'), title: 'Second' });
  const renamed = session.getLocal('page-stamp-sync');
  assert.ok(renamed.editedAt && renamed.editedAt >= created.editedAt, 'rename stamps');
  await session.syncAll();
  const afterRename = JSON.parse((await store.read('pages/page-stamp-sync.json')).text);
  assert.equal(afterRename.editedAt, renamed.editedAt);
  assert.equal(afterRename.title, 'Second');

  // A delete stamps the page and flows through the same delete record.
  session.deletePage(session.getLocal('page-stamp-sync'));
  const deletedLocal = session.getLocal('page-stamp-sync');
  assert.equal(deletedLocal.deleted, true);
  assert.ok(deletedLocal.editedAt >= renamed.editedAt, 'delete stamps');
  await session.syncAll();
  const records = (await store.list('trash/')).filter((path) => path.endsWith('.json'));
  const ops = await Promise.all(records.map(async (path) => JSON.parse((await store.read(path)).text)));
  const deletes = ops.filter((op) => op.type === 'delete' && op.pageId === 'page-stamp-sync');
  assert.equal(deletes.length, 1, 'one delete record for the page');
  const uploadedDelete = JSON.parse((await store.read('pages/page-stamp-sync.json')).text);
  assert.equal(uploadedDelete.deleted, true);
  assert.equal(uploadedDelete.editedAt, deletedLocal.editedAt,
    'the delete time rides the page record, not the delete record alone');
});
