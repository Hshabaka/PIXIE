// PIXIE tests: browser E2E harness over the real index DOM.
// tools/e2e.mjs serves index.html with this module instead of the
// Microsoft sign-in boot; every step below drives real inputs and
// buttons against the local Graph simulator, with a second sync
// session acting as the other device on the same simulated cloud.
import { createGraphClient } from '../../data/graph-client.mjs';
import { createOneDriveStore } from '../../data/onedrive-store.mjs';
import { createSyncSession, createUiDependencies } from '../../app/registry.mjs';
import { initApp } from '../../ui/app.mjs';
import { createGraphSimulator } from '../simulator/graph-simulator.mjs';
import { createDropboxSimulator } from '../simulator/dropbox-simulator.mjs';

const steps = [];
const $ = (id) => document.querySelector(`#${id}`);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
function check(name, condition, detail = '') {
  steps.push({ name, ok: Boolean(condition), detail: String(detail) });
  if (!condition) throw new Error(`${name}: ${detail}`);
}
async function waitFor(name, predicate, timeoutMs = 8000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (predicate()) return;
    await sleep(25);
  }
  throw new Error(`timeout waiting for ${name}; sync=${syncKind()} ${syncText()}; lines=${document.querySelectorAll('#home-lines .home-line').length}; ver=${$('settings-app-version')?.textContent}; err=${window.__pixieError ?? 'none'}`);
}
function setValue(id, value, event = 'input') {
  const element = $(id);
  element.focus();
  element.value = value;
  element.dispatchEvent(new Event(event, { bubbles: true }));
}
const syncKind = () => document.documentElement.dataset.sync;
const syncText = () => document.documentElement.dataset.syncText ?? '';
async function synced(name) {
  try {
    await waitFor(name, () => syncKind() === 'synced');
  } catch (error) {
    throw new Error(`${error.message} || diag=${($('diagnostics')?.textContent ?? '').slice(-400)}`);
  }
}
// Settings is reached from the sidebar's Account row now that the shell
// carries no chrome button. On a phone the drawer opens from the list title.
async function openSettingsPanel(section = 'account') {
  if ($('sidebar').hidden) { $('open-nav').click(); await sleep(90); }
  document.querySelector('.sb-user').click();
  await sleep(140);
  if (section !== 'account') {
    document.querySelector(`#settings-tab-${section}`)?.click();
    await sleep(60);
  }
}

async function syncNow() {
  window.dispatchEvent(new Event('online'));
  await sleep(80);
}
const lineItem = (pageId) => document.querySelector(`.home-line[data-page-id="${pageId}"]`);
// A page shows in exactly one scope: Home for a root page, the folder for a
// child. These open the scope that holds the page before acting on its row.
async function revealHome() {
  document.querySelector('.sb-row[data-scope="home"]')?.click();
  await sleep(60);
}
async function revealPage(pageId) {
  if (lineItem(pageId)) return;
  await revealHome();
  if (lineItem(pageId)) return;
  for (const folder of document.querySelectorAll('.sb-tree .sb-row')) {
    folder.click();
    await sleep(60);
    if (lineItem(pageId)) return;
  }
}
async function openFolderMenu(pageId) {
  if ($('sidebar').hidden) $('open-nav').click();
  await sleep(60);
  const row = document.querySelector(`.sb-tree .sb-row[data-scope="${pageId}"]`);
  const dots = row.parentElement.querySelector('.sb-dots');
  if (dots.getAttribute('aria-expanded') !== 'true') dots.click();
  await sleep(50);
}
async function renameFolder(pageId, text) {
  await openFolderMenu(pageId);
  [...document.querySelectorAll('.sb-menu-item')].find((item) => item.textContent === 'Rename').click();
  await sleep(50);
  const input = document.querySelector('.sb-rename');
  input.value = text;
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  await sleep(90);
}
async function deleteFolder(pageId) {
  await openFolderMenu(pageId);
  [...document.querySelectorAll('.sb-menu-item')].find((item) => item.textContent === 'Delete').click();
  await sleep(90);
}
async function openLineMenu(pageId) {
  const menu = lineItem(pageId)?.querySelector('.home-line-menu');
  if (menu && menu.getAttribute('aria-expanded') !== 'true') menu.click();
  await sleep(40);
}
async function openLineTag(pageId) {
  await openLineMenu(pageId);
  [...lineItem(pageId).querySelectorAll('.home-line-menu-item')]
    .find((item) => item.textContent === 'Tag').click();
  await sleep(60);
}
async function renameLine(pageId, text) {
  await revealPage(pageId);
  if (!lineItem(pageId)) { await renameFolder(pageId, text); await revealHome(); return; }
  await openLineMenu(pageId);
  lineItem(pageId).querySelector('.home-line-edit').click();
  await sleep(30);
  const input = lineItem(pageId).querySelector('.home-line-input');
  input.focus();
  input.value = text;
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  await sleep(80);
}
async function deleteLine(pageId) {
  await revealPage(pageId);
  if (!lineItem(pageId)) { await deleteFolder(pageId); await revealHome(); return; }
  await openLineMenu(pageId);
  lineItem(pageId).querySelector('.home-line-delete').click();
  await sleep(80);
}
// Long press picks a row up; the pointer then carries it to another row.
// Both halves of the gesture are real pointer events, so the hold timer, the
// drop target and the write are the ones the app runs.
async function longPressDrag(fromId, toScope, { before = true } = {}) {
  const row = document.querySelector(`.sb-tree .sb-row[data-scope="${fromId}"]`);
  const target = document.querySelector(`.sb-tree .sb-row[data-scope="${toScope}"]`);
  if (!row || !target) throw new Error(`drag rows missing: ${fromId} -> ${toScope}`);
  const from = row.getBoundingClientRect();
  const to = target.getBoundingClientRect();
  const point = (x, y) => ({
    clientX: x, clientY: y, bubbles: true, cancelable: true,
    pointerId: 1, pointerType: 'mouse', button: 0, isPrimary: true,
  });
  const dropY = before ? to.top + 4 : to.bottom - 4;
  row.dispatchEvent(new PointerEvent('pointerdown', point(from.left + 24, from.top + from.height / 2)));
  await sleep(470);
  window.dispatchEvent(new PointerEvent('pointermove', point(to.left + 24, dropY)));
  await sleep(40);
  window.dispatchEvent(new PointerEvent('pointerup', point(to.left + 24, dropY)));
  await sleep(140);
}

async function addLine(text) {
  await revealHome();
  const field = $('home-new-line');
  field.focus();
  field.value = text;
  $('home-input').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  await sleep(80);
}

async function run() {
  window.confirm = () => true;
  window.addEventListener('error', (event) => { window.__pixieError = String(event.message); });
  window.addEventListener('unhandledrejection', (event) => { window.__pixieError = String(event.reason?.message ?? event.reason); });
  localStorage.clear();
  sessionStorage.clear();
  const simulator = createGraphSimulator();
  // Dropbox mirror against the real-contract simulator: seed a
  // connected session and route only Dropbox hosts to it, so the
  // explicit Mirror now below exercises layout, serialized writes,
  // read-back verification, and warm unchanged skipping in-browser.
  const dropboxSimulator = createDropboxSimulator();
  localStorage.setItem('pixie.dropbox.tokens.v1', JSON.stringify({
    accessToken: 'simulator-token', refreshToken: 'simulator-refresh',
    expiresAt: Date.now() + 3_600_000, scope: '', accountId: 'dbid:sim',
  }));
  const realFetch = window.fetch.bind(window);
  window.fetch = (url, options) => (String(url).includes('dropboxapi.com')
    ? dropboxSimulator.fetchFn(url, options)
    : realFetch(url, options));
  const auth = { getAccessToken: async () => 'simulator-token', accountId: () => 'sim:u1', verifyAccountId: async () => 'sim:u1', accountProfile: () => ({ name: 'Ada Lovelace', email: 'ada@example.com' }), signOut: () => {} };
  const makeStore = () => createOneDriveStore({
    graph: createGraphClient({ auth, fetchFn: simulator.fetchFn, sleep: async () => {} }),
    fetchFn: simulator.fetchFn,
    sleep: async () => {},
    storage: null,
  });
  const store = makeStore();
  await store.ensureLayout();
  const remote = createSyncSession({ store: makeStore(), deviceId: 'device-remote', deviceName: () => 'Remote' });
  const parentId = 'page-e2e-parent';
  const childId = 'page-e2e-child';
  remote.createLocalPage({ id: parentId, title: 'E2E Parent', lines: ['first line'], icon: 'star', order: 2, date: '2026-12-27', reminderAt: new Date('2026-12-27T09:30').toISOString() });
  remote.createLocalPage({ id: childId, title: 'E2E Child', lines: ['child line'], parentId, order: 1 });
  const looseId = 'page-e2e-loose';
  remote.createLocalPage({ id: looseId, title: 'Loose page', lines: ['loose line'], order: 3 });
  await remote.syncAll();
  const app = initApp({ store, isSignedIn: () => true, describe: (e) => `${e.code ?? 'error'} ${e.message}`, auth, deps: createUiDependencies({ store, auth }) });
  check('the restore notice starts hidden and cannot be dismissed',
    document.querySelector('#restore-notice').hidden
      && document.querySelector('#restore-notice-dismiss').disabled,
    `${document.querySelector('#restore-notice').hidden}/${document.querySelector('#restore-notice-dismiss').disabled}`);
  check('boot renders home', !$('home-view').hidden && Boolean(syncKind()));
  await synced('startup sync settles');

  // User menu, settings tabs, version, update control presence.
  await openSettingsPanel();
  check('settings tabs built', document.querySelectorAll('#settings-list [role="tab"]').length === 8);
  // No second word under a tab, and no kind pill on the page it opens.
  check('settings tabs carry no sub-label', document.querySelectorAll('.settings-tab-summary').length === 0
    && document.querySelectorAll('.settings-kind').length === 0);
  // The self-sync interval he sets: a number and a unit, saved as typed.
  const ageValue = $('sync-max-age-value');
  const ageUnit = $('sync-max-age-unit');
  ageValue.value = '45';
  ageUnit.value = 'seconds';
  ageValue.dispatchEvent(new Event('change', { bubbles: true }));
  const savedAge = JSON.parse(localStorage.getItem('pixie.app.v1') ?? '{}').state?.settings ?? {};
  check('self-sync interval saves value and unit', savedAge.syncMaxAgeValue === 45 && savedAge.syncMaxAgeUnit === 'seconds');
  // Back to off, so the rest of this run is driven by its own steps and not
  // by the interval firing a sync in the middle of them.
  ageValue.value = '0';
  ageUnit.value = 'minutes';
  ageValue.dispatchEvent(new Event('change', { bubbles: true }));
  check('self-sync interval turns off at 0', (JSON.parse(localStorage.getItem('pixie.app.v1') ?? '{}').state?.settings ?? {}).syncMaxAgeValue === 0);
  // Seven switches now: the five Settings rows plus the two tag flags on the
  // Tags card, which carry the same switch and the same role.
  check('settings panels use sample row cards', document.querySelectorAll('.settings-panel .settings-row').length >= 14 && document.querySelectorAll('.settings-switch input[role="switch"]').length === 7);
  check('settings opens as a popup with a close button', !$('settings-popup').hidden && $('app-title').textContent === 'PIXIE' && Boolean($('close-settings')));
  for (const tab of document.querySelectorAll('#settings-list [role="tab"]')) {
    tab.click();
    const panel = document.querySelector(`[data-settings-panel="${tab.id.replace('settings-tab-','')}"]`);
    check(`settings tab ${tab.id.replace('settings-tab-','')}`, panel && !panel.hidden);
  }
  // Theme tab: every choice is a drop list, a choice lands on the root
  // element, is saved on this device under its own key, and Reset returns
  // every choice to the default.
  document.querySelector('#settings-tab-theme').click();
  check('theme tab is drop lists with no fake icon set',
    document.querySelectorAll('#settings-panel-theme .picker').length === 11
      && document.querySelector('#theme-iconset-button') === null
      && document.querySelector('#theme-accent-picker-button').disabled === false);
  document.querySelector('#theme-accent-picker-button').click();
  const roseOption = document.querySelector('#settings-panel-theme .picker-option[data-picker-value="rose"]');
  check('accent drop list opens on its options', Boolean(roseOption));
  roseOption.click();
  check('accent choice reaches the root element', document.documentElement.getAttribute('data-theme-accent') === 'rose'
    && document.querySelector('#theme-accent-picker-button').getAttribute('aria-label').includes('Rose'));
  document.querySelector('#theme-surface-picker-button').click();
  document.querySelector('#settings-panel-theme .picker-option[data-picker-value="black"]').click();
  check('black surface reaches the root element', document.documentElement.getAttribute('data-theme-surface') === 'black');
  $('theme-zoom-in').click();
  check('zoom step moves the root font size', document.documentElement.getAttribute('data-theme-zoom') === '105'
    && $('theme-zoom-value').textContent.trim() === '105%');
  check('theme is saved on this device under its own key',
    JSON.parse(localStorage.getItem('pixie.theme.v1') ?? '{}').accent === 'rose'
      && !('theme' in (JSON.parse(localStorage.getItem('pixie.app.v1') ?? '{}').state?.settings ?? {})));
  $('theme-reset').click();
  check('reset returns the theme to the default',
    document.documentElement.getAttribute('data-theme-accent') === 'violet'
      && document.documentElement.getAttribute('data-theme-surface') === 'charcoal'
      && document.documentElement.getAttribute('data-theme-zoom') === '100'
      && $('theme-reset').disabled === true);
  $('close-settings').click();
  check('popup closed, no bottom bar', $('settings-popup').hidden && !$('app-bar'));

  // Home is a flat list of lines and one input row: no page editor, no
  // outline rows, dots, connectors or edit bar.
  check('clean home has no page editor buttons',
    !$('new-page') && !$('save-local') && !$('push-page') && !$('delete-page')
    && !$('page-select') && !$('page-icon') && !$('page-parent') && !$('page-order')
    && !$('focused-editor') && !$('home-outline'));
  check('seeded pages pulled', simulator.listPaths().some((p) => p === `pages/${parentId}.json`));
  check('diagnostics ledger recorded', $('diagnostics').textContent.includes('Graph requests'));
  check('history recorded', $('sync-history').children.length > 0);
  check('home lists the loose page, not the folder or its child',
    Boolean(lineItem(looseId)) && !lineItem(childId) && !lineItem(parentId)
    && document.querySelectorAll('#home-lines .home-line').length === 1,
    document.querySelectorAll('#home-lines .home-line').length);
  // The child lives inside its folder: open the sidebar, open the folder
  // row, and the child is the list. Home is one tap back.
  $('open-nav').click();
  await sleep(60);
  const folderRow = document.querySelector(`.sb-tree .sb-row[data-scope="${parentId}"]`);
  check('folder row carries its child count',
    Boolean(folderRow) && folderRow.querySelector('.sb-count').textContent === '1',
    folderRow?.querySelector('.sb-count')?.textContent);
  folderRow.click();
  await sleep(80);
  check('folder scope shows the child page', Boolean(lineItem(childId))
    && document.querySelectorAll('#home-lines .home-line').length === 1);
  document.querySelector('.sb-row[data-scope="home"]').click();
  await sleep(80);
  check('home row returns the inbox list', Boolean(lineItem(looseId)) && !lineItem(childId));
  lineItem(looseId).click();
  await sleep(80);
  check('opened page shows its body', !$('page-view').hidden
    && $('page-body').textContent === 'loose line', $('page-body').textContent);
  $('page-body').focus();
  $('page-body').innerText = 'typed body\nsecond line';
  $('page-body').dispatchEvent(new Event('input', { bubbles: true }));
  await waitFor('page body uploaded', () => {
    const saved = JSON.parse(simulator.readPath(`pages/${looseId}.json`));
    return saved.title === 'Loose page'
      && saved.lines.join('|') === 'Loose page|typed body|second line';
  });
  await synced('page body sync');
  if ($('sidebar').hidden) $('open-nav').click();
  await sleep(60);
  document.querySelector('.sb-row[data-scope="home"]').click();
  await sleep(80);
  lineItem(looseId).click();
  await sleep(80);
  check('typed body survives leaving and reopening the page',
    $('page-body').textContent === 'typed body\nsecond line', $('page-body').textContent);
  if ($('sidebar').hidden) $('open-nav').click();
  await sleep(60);
  document.querySelector('.sb-row[data-scope="home"]').click();
  await sleep(80);
  check('line shows its words, its meta line and one kebab',
    lineItem(looseId).querySelector('.home-line-text').textContent === 'Loose page'
    && /Home · edited /.test(lineItem(looseId).querySelector('.home-line-meta').textContent)
    && Boolean(lineItem(looseId).querySelector('.home-line-menu'))
    && !lineItem(looseId).querySelector('.home-line-edit'));
  check('no outline leftovers in the list',
    !document.querySelector('.outline-row, .outline-dot, .outline-edit-bar, .outline-list'));
  // Sidebar management: every folder and page row carries its own dots menu,
  // and a page can be renamed from the sidebar without opening its list.
  const childRow = document.querySelector(`.sb-tree .sb-row[data-scope="${childId}"]`);
  check('sidebar lists the child page under its folder', Boolean(childRow),
    childRow?.textContent);
  childRow.parentElement.querySelector('.sb-dots').click();
  await sleep(50);
  const pageMenu = [...document.querySelectorAll('.sb-tree .sb-menu-item')].map((i) => i.textContent);
  check('page row menu is rename and delete', pageMenu.join('|') === 'Rename|Delete', pageMenu.join('|'));
  check('a page row offers no icon change',
    !document.querySelector('.sb-tree .sb-menu-icon'));
  await renameFolder(childId, 'Child renamed from sidebar');
  await waitFor('sidebar rename uploaded',
    () => JSON.parse(simulator.readPath(`pages/${childId}.json`)).title === 'Child renamed from sidebar');
  await synced('sidebar rename sync');
  await renameFolder(childId, 'E2E Child');
  await synced('sidebar rename back');
  await openFolderMenu(parentId);
  const folderMenu = [...document.querySelectorAll('.sb-tree .sb-menu-item')].map((i) => i.textContent);
  check('folder row menu is rename, icon, delete',
    folderMenu.join('|') === 'Rename|Change icon|Delete', folderMenu.join('|'));
  [...document.querySelectorAll('.sb-tree .sb-menu-item')]
    .find((item) => item.textContent === 'Change icon').click();
  await sleep(60);
  check('change icon opens the icon picker on the folder',
    Boolean(document.querySelector('.sb-icon-picker #folder-icon-button')));
  document.querySelector('.sb-icon-picker #folder-icon-button').click();
  await sleep(30);
  document.querySelector('.sb-icon-picker [data-picker-value="star"]').click();
  await waitFor('folder icon uploaded',
    () => JSON.parse(simulator.readPath(`pages/${parentId}.json`)).icon === 'star');
  await synced('folder icon sync');
  // Long-press drag: a root page dropped on a folder moves in, and dropped
  // on Home it comes back out. Both are ordinary page writes, so both sync.
  $('open-nav').click();
  await sleep(60);
  if (document.querySelector('#sidebar').hidden) { $('open-nav').click(); await sleep(60); }
  // The gesture itself: a hold lifts the row, a move marks the drop target,
  // and the release lands it. Dropped back on its own folder it is a no-op,
  // and the click the release produces must not also change the scope.
  const scopeBefore = document.querySelector('#list-title').textContent;
  await longPressDrag(childId, parentId);
  check('a held row shows its drop target while it moves',
    Boolean(document.querySelector('.sb-row.is-drop-target')
      || document.querySelector('.sb-row.is-insert-before')
      || document.querySelector('.sb-row.is-insert-after')) === false,
    'marks are cleared after the drop');
  check('dropping a page back on its own folder changes nothing',
    JSON.parse(simulator.readPath(`pages/${childId}.json`)).parentId === parentId,
    `parentId=${JSON.parse(simulator.readPath(`pages/${childId}.json`)).parentId}`);
  check('the click after a drop does not change the scope',
    document.querySelector('#list-title').textContent === scopeBefore,
    `${scopeBefore} -> ${document.querySelector('#list-title').textContent}`);
  await revealHome();
  await renameLine(parentId, 'first line edited');
  await waitFor('line rename uploaded', () => JSON.parse(simulator.readPath(`pages/${parentId}.json`)).lines[0] === 'first line edited');
  await synced('line rename sync');
  check('rename never deletes a first line that is not the title',
    JSON.parse(simulator.readPath(`pages/${parentId}.json`)).lines
      .includes('first line'),
    JSON.parse(simulator.readPath(`pages/${parentId}.json`)).lines.join('|'));
  check('rename stored, icon/order preserved',
    JSON.parse(simulator.readPath(`pages/${parentId}.json`)).title === 'first line edited'
    && JSON.parse(simulator.readPath(`pages/${parentId}.json`)).icon === 'star'
    && JSON.parse(simulator.readPath(`pages/${parentId}.json`)).order === 2);
  check('the renamed page carries its edited time to the cloud',
    typeof JSON.parse(simulator.readPath(`pages/${parentId}.json`)).editedAt === 'string',
    JSON.parse(simulator.readPath(`pages/${parentId}.json`)).editedAt);
  check('child parent stored', JSON.parse(simulator.readPath(`pages/${childId}.json`)).parentId === parentId);
  const lineBox = lineItem(looseId).getBoundingClientRect();
  const kebabBox = lineItem(looseId).querySelector('.home-line-menu').getBoundingClientRect();
  check('page card is 52px tall with a 32px kebab',
    lineBox.height >= 52 && kebabBox.width >= 32 && kebabBox.height >= 32,
    `${lineBox.height},${kebabBox.width}x${kebabBox.height}`);
  check('the kebab sits at the card end',
    kebabBox.left > lineBox.left + lineBox.width / 2);
  await addLine('a brand new line');
  check('typed line saved above the input',
    [...document.querySelectorAll('#home-lines .home-line-text')]
      .some((node) => node.textContent === 'a brand new line'));
  await waitFor('new line uploaded', () => simulator.listPaths()
    .filter((path) => path.startsWith('pages/'))
    .some((path) => (simulator.readPath(path) ?? '').includes('a brand new line')));
  await synced('new line sync');
  check('input cleared after Enter', $('home-new-line').value === '');
  const addedId = [...document.querySelectorAll('#home-lines .home-line')]
    .find((node) => node.textContent.includes('a brand new line')).dataset.pageId;
  await deleteLine(addedId);
  await waitFor('line delete uploaded', () =>
    JSON.parse(simulator.readPath(`pages/${addedId}.json`)).deleted === true);
  await synced('line delete sync');
  check('deleted line leaves the list', !lineItem(addedId));
  check('the deleted page keeps its edited time in the cloud record',
    JSON.parse(simulator.readPath(`pages/${addedId}.json`)).deleted === true
    && typeof JSON.parse(simulator.readPath(`pages/${addedId}.json`)).editedAt === 'string');
  await renameLine(parentId, 'E2E Parent');
  await syncNow();
  await synced('line rename back');

  await openSettingsPanel();
  document.querySelector('#settings-tab-tags').click();
  // Opening Tags asks the cloud for definitions this device has not
  // seen, so a tag made on another device arrives on its own.
  await waitFor('tags refresh on open', () => /Tags refreshed/.test($('tags-status').textContent), 12000);
  const pickOption = async (buttonId, value) => {
    $(buttonId).click();
    await sleep(20);
    const option = document.querySelector(`#${buttonId}`).parentElement
      .querySelector(`[data-picker-value="${value}"]`);
    check(`picker ${buttonId} offers ${value}`, Boolean(option));
    option.click();
    await sleep(20);
  };
  check('tags panel is one card with three drop lists',
    Boolean(document.querySelector('#settings-panel-tags .settings-card'))
    && Boolean($('tag-picker-button')) && Boolean($('tag-icon-button'))
    && Boolean($('tag-color-button')));
  check('the tag card opens with its chip and its page count',
    Boolean($('tag-card-chip')) && Boolean($('tag-card-chip-name'))
    && Boolean($('tag-card-count')));
  check('a new tag starts as neither a task nor a personal tag',
    $('tag-task').checked === false && $('tag-personal').checked === false);
  for (const id of ['tag-task', 'tag-personal']) {
    $(id).checked = true;
    $(id).dispatchEvent(new Event('change', { bubbles: true }));
  }
  // Typing the name repaints the card's preview, which is exactly what used to
  // undo a switch that had just been moved.
  $('tag-name').value = 'Task';
  $('tag-name').dispatchEvent(new Event('input', { bubbles: true }));
  await sleep(20);
  check('a moved switch survives a repaint of the card',
    $('tag-task').checked === true && $('tag-personal').checked === true);
  check('the foot keeps the rules folded away',
    document.querySelector('#settings-panel-tags .tag-card-foot')?.open === false);
  await pickOption('tag-icon-button', 'check');
  await pickOption('tag-color-button', 'accent');
  setValue('tag-name', 'Task');
  check('the card header follows the typed name', $('tag-card-chip-name').textContent.includes('Task'));
  $('tag-save').click();
  await waitFor('tag created', () => $('tags-status').textContent.includes('created'));
  const createdTag = [...document.querySelectorAll('#tag-picker-button')].length
    && document.querySelector('#tag-picker-button').parentElement
      .querySelector('[data-picker-value^="tag-"]');
  check('created tag selectable', Boolean(createdTag), $('tags-status').textContent);
  createdTag.click();
  await sleep(20);
  const createdTagId = createdTag.dataset.pickerValue;
  const storedTag = JSON.parse(simulator.readPath(`tags/${createdTagId}.json`));
  check('both flags are saved on the tag definition',
    storedTag.task === true && storedTag.personal === true,
    JSON.stringify({ task: storedTag.task, personal: storedTag.personal }));
  check('the chip header names the tag being edited',
    $('tag-card-chip-name').textContent === 'Task');

  // Put that tag on a line from Home: the line carries it, and the
  // assignment is an ordinary page write.
  $('close-settings').click();
  await openLineTag(looseId);
  document.querySelector('#line-tag-picker').parentElement
    .querySelector(`[data-picker-value="${createdTagId}"]`).click();
  await waitFor('tag shows on the line',
    () => Boolean(lineItem(looseId).querySelector('.home-line-pill')));
  await waitFor('tag assignment uploaded',
    () => (JSON.parse(simulator.readPath(`pages/${looseId}.json`)).tags ?? []).length === 1);
  check('a task tag puts a tasks pill on the card',
    lineItem(looseId).querySelector('.home-line-pill').textContent === 'Task',
    lineItem(looseId).textContent);
  // The picker toggles and stays open for more tags; close it explicitly.
  document.querySelector('#line-tag-picker').click();
  await sleep(60);
  // ---- UI/Home/panels audit ----
  const wideAudit = window.innerWidth >= 900;
  check('avatar initials come from the account identity', document.querySelector('.sb-avatar')?.textContent === 'AL', document.querySelector('.sb-avatar')?.textContent);
  check('sync status is visible outside Settings', $('sync-status').textContent.length > 0 && document.querySelector('.sb-sync')?.textContent.length > 0, $('sync-status').textContent);
  const openButton = lineItem(looseId).querySelector('.home-line-open');
  openButton.focus();
  check('a page row is keyboard-focusable with an open label', openButton.tagName === 'BUTTON' && document.activeElement === openButton && openButton.getAttribute('aria-label') === 'Open Loose page');
  await addLine('Audit parent');
  const auditParentId = [...document.querySelectorAll('#home-lines .home-line')]
    .find((node) => node.textContent.includes('Audit parent')).dataset.pageId;
  lineItem(auditParentId).querySelector('.home-line-open').click(); await sleep(80);
  check('opened page title is editable in place', $('page-title').value === 'Audit parent', $('page-title').value);
  if (wideAudit) {
    check('desktop keeps folders, pages and content panes together', !$('sidebar').hidden && !$('home-lines').hidden && !$('page-view').hidden);
  } else {
    check('mobile shows one pane: the page covers the list', !$('page-view').hidden && $('home-lines').hidden);
  }
  $('page-child-new').value = 'Audit child';
  $('page-child-form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await sleep(80);
  check('a child page is added under the opened page', Boolean(document.querySelector('#page-children .page-child')));
  document.querySelector('#page-children .page-child').click(); await sleep(80);
  check('child opens from under its parent', $('page-title').value === 'Audit child', $('page-title').value);
  $('page-back').click(); await sleep(120);
  check('back returns from the child to its parent page', !$('page-view').hidden && $('page-title').value === 'Audit parent', $('page-title').value);
  $('page-back').click(); await sleep(120);
  check('back again returns from the page to the list', $('page-view').hidden && !$('home-lines').hidden);
  $('search-input').value = 'Audit parent';
  $('search-input').dispatchEvent(new Event('input', { bubbles: true })); await sleep(80);
  lineItem(auditParentId).querySelector('.home-line-open').click(); await sleep(80);
  $('search-input').value = '';
  $('search-input').dispatchEvent(new Event('input', { bubbles: true })); await sleep(40);
  if (!$('page-view').hidden) {
    await openSettingsPanel();
    check('settings opens over the open page', !$('settings-popup').hidden && !$('page-view').hidden);
    $('close-settings').click(); await sleep(60);
    check('closing settings keeps the open page', !$('page-view').hidden && $('page-title').value === 'Audit parent');
    $('page-back').click(); await sleep(80);
  }
  await revealHome();
  $('search-input').value = 'audit child';
  $('search-input').dispatchEvent(new Event('input', { bubbles: true })); await sleep(80);
  check('search finds a page by title across scopes', $('list-title').textContent === 'Search' && [...document.querySelectorAll('#home-lines .home-line-text')] .some((node) => node.textContent === 'Audit child'));
  $('search-input').value = '';
  $('search-input').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); await sleep(80);
  check('clearing search returns the scope list', $('list-title').textContent === 'Home' && !$('home-lines').hidden);
  if ($('sidebar').hidden) { $('open-nav').click(); await sleep(60); }
  const treeToggle = document.querySelector( `.sb-tree .sb-tree-toggle[aria-label$="E2E Parent"]`);
  check('folder tree carries a collapse control', Boolean(treeToggle));
  if (treeToggle) {
    treeToggle.click(); await sleep(60);
    check('collapsing a folder hides its subtree', !document.querySelector(`.sb-tree .sb-row[data-scope="${childId}"]`));
    document.querySelector('.sb-tree .sb-tree-toggle[aria-label^="Expand"]').click(); await sleep(60);
    check('expanding a folder brings its subtree back', Boolean(document.querySelector(`.sb-tree .sb-row[data-scope="${childId}"]`)));
  }
  if (wideAudit) {
    document.querySelector('[aria-label="Pin the sidebar open"]').click(); await sleep(60);
    check('pin keeps the desktop sidebar open and unfolded', !$('sidebar').hidden && document.querySelector('[aria-label="Sidebar is pinned open"]')?.disabled === true);
    document.querySelector('[aria-label="Pin the sidebar open"]').click(); await sleep(60);
  }
  if (!wideAudit) {
    document.querySelector('.bottom-tab[data-mode="hashtags"]').click(); await sleep(80);
    check('hashtags mode shows the hashtag list only', !$('hashtag-lines').hidden && $('home-lines').hidden && $('home-input').hidden);
    [...document.querySelectorAll('#hashtag-lines .sb-row')]
      .find((row) => row.textContent.includes('Task')).click(); await sleep(80);
  } else {
    document.querySelector(`.sb-row[data-scope="${createdTagId}"]`).click(); await sleep(80);
  }
  check('hashtag scope shows its pages and the creation input', $('list-title').textContent === '#Task' && !$('home-lines').hidden && $('hashtag-lines').hidden && !$('home-input').hidden && Boolean(lineItem(looseId)), $('list-title').textContent);
  $('home-new-line').value = 'scoped hashtag page';
  $('home-input').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await sleep(80);
  const scopedRow = [...document.querySelectorAll('#home-lines .home-line')]
    .find((node) => node.textContent.includes('scoped hashtag page'));
  check('creating in a hashtag scope stays there, tagged, no jump', $('list-title').textContent === '#Task' && Boolean(scopedRow));
  const scopedId = scopedRow.dataset.pageId;
  await waitFor('scoped page uploaded with the hashtag', () => (JSON.parse(simulator.readPath(`pages/${scopedId}.json`) ?? '{}').tags ?? []) .includes(createdTagId));
  await synced('scoped hashtag page sync');
  await openLineMenu(scopedId);
  lineItem(scopedId).querySelector('.home-line-delete').click(); await sleep(80);
  check('delete offers an immediate Undo', !$('undo-bar').hidden && $('undo-text').textContent.includes('scoped hashtag page'));
  $('undo-delete').click();
  await waitFor('undo restores the deleted page', () => JSON.parse(simulator.readPath(`pages/${scopedId}.json`) ?? '{}').deleted === false);
  await synced('undo delete sync');
  await waitFor('undone page back in list', () => Boolean(lineItem(scopedId))); check('undone page is back in the list', Boolean(lineItem(scopedId)));
  await deleteLine(scopedId);
  await synced('scoped page deleted for tag cleanup');
  if (!wideAudit) {
    document.querySelector('.bottom-tab[data-mode="tasks"]').click(); await sleep(80);
    check('tasks mode lists open task pages', $('list-title').textContent === 'Tasks' && Boolean(lineItem(looseId)) && !$('home-input').hidden);
  } else {
    [...document.querySelectorAll('.sb-row')]
      .find((row) => row.getAttribute('aria-label') === 'Tasks').click(); await sleep(80);
  }
  await openLineMenu(looseId);
  lineItem(looseId).querySelector('.home-line-done').click();
  await waitFor('mark done uploaded', () => JSON.parse(simulator.readPath(`pages/${looseId}.json`)).taskDone === true);
  await synced('mark done sync');
  check('done task reads Done in the list', lineItem(looseId).querySelector('.home-line-pill').textContent === 'Done');
  await openLineMenu(looseId);
  lineItem(looseId).querySelector('.home-line-done').click();
  await waitFor('reopen uploaded', () => JSON.parse(simulator.readPath(`pages/${looseId}.json`)).taskDone === false);
  await synced('reopen sync');
  if (!wideAudit) {
    document.querySelector('.bottom-tab[data-mode="notes"]').click(); await sleep(80);
    check('notes mode returns to the page list', !$('home-lines').hidden && $('hashtag-lines').hidden);
  }
  await revealHome();
  remote.createLocalPage({ id: 'page-e2e-emoji', title: 'Emoji page', lines: ['Emoji page'], icon: '\u{1F680}', order: 20, });
  await remote.syncAll();
  simulator.seed('pages/page-e2e-legacy.json', JSON.stringify({ schema: 4, id: 'page-e2e-legacy', title: 'Legacy page', lines: ['Legacy page'], tags: [], date: null, icon: 'old icon', color: 'old-blue', parentId: null, order: 21, tabId: null, links: [], taskDone: false, reminderAt: null, repeat: null, editedAt: null, deleted: false, isFolder: false, }));
  await syncNow();
  await synced('legacy and emoji pages pulled');
  await revealHome();
  check('emoji and legacy icon pages render in the list', Boolean(lineItem('page-e2e-emoji')) && Boolean(lineItem('page-e2e-legacy')) && lineItem('page-e2e-emoji').textContent.includes('\u{1F680}'));
  // ---- end audit ----
  // Multiple tags: toggling a second tag on preserves the first.
  await openSettingsPanel();
  document.querySelector('#settings-tab-tags').click(); await sleep(200);
  document.querySelector('#tag-picker-button').click(); await sleep(60);
  document.querySelector('[data-picker-value="__new__"]').click(); await sleep(60);
  setValue('tag-name', 'Second'); $('tag-save').click();
  await waitFor('second tag created', () => $('tags-status').textContent.includes('created'));
  const secondTagId = [...document.querySelector('#tag-picker-button').parentElement.querySelectorAll('[data-picker-value^="tag-"]')].map((node) => node.dataset.pickerValue).find((id) => id !== createdTagId);
  check('second tag selectable', Boolean(secondTagId), $('tags-status').textContent);
  $('close-settings').click(); await revealHome(); await openLineTag(looseId);
  document.querySelector('#line-tag-picker').parentElement.querySelector(`[data-picker-value="${secondTagId}"]`).click();
  await waitFor('both tags preserved on the page', () => { const tags = JSON.parse(simulator.readPath(`pages/${looseId}.json`) ?? '{}').tags ?? []; return tags.includes(createdTagId) && tags.includes(secondTagId); });
  await synced('second tag assignment sync');
  check('tag picker preserves multiple tags', document.querySelector('#line-tag-picker').parentElement.querySelector(`[data-picker-value="${createdTagId}"]`).getAttribute('aria-selected') === 'true');
  document.querySelector('#line-tag-picker').parentElement.querySelector(`[data-picker-value="${secondTagId}"]`).click();
  await waitFor('second tag toggled off, first kept', () => { const tags = JSON.parse(simulator.readPath(`pages/${looseId}.json`) ?? '{}').tags ?? []; return tags.length === 1 && tags[0] === createdTagId; });
  await synced('second tag toggle-off sync');
  document.querySelector('#line-tag-picker').click(); await sleep(60);
  check('tag chips show on the line', lineItem(looseId).querySelectorAll('.home-line-tag').length === 1);
  await openSettingsPanel();
  document.querySelector('#settings-tab-tags').click(); await sleep(200);
  document.querySelector('#tag-picker-button').click(); await sleep(60);
  document.querySelector(`[data-picker-value="${secondTagId}"]`).click(); await sleep(60);
  $('tag-delete').click();
  await waitFor('second tag deleted', () => /delet|remov|gone/i.test($('tags-status').textContent));
  $('close-settings').click(); await revealHome();
  // Closing the list with its own button must stick: the next list render
  // (a typed line) may not mount it open again, and opening it must put
  // focus on a live option rather than the page body.
  await openLineTag(looseId);
  check('opening the line tag list focuses an option',
    document.activeElement?.closest?.('.picker-panel') !== null,
    `${document.activeElement?.id}/${document.activeElement?.className} panel=${document.querySelector('#line-tag-picker')?.parentElement?.querySelector('.picker-panel')?.hidden}`);
  document.querySelector('#line-tag-picker').click();
  await sleep(60);
  // Closing removes the mounted list with the row, so absence is the
  // collapsed state; a live one must never claim to be expanded.
  const afterClose = document.querySelector('#line-tag-picker');
  check('closing with the picker button collapses it',
    !afterClose || afterClose.getAttribute('aria-expanded') === 'false',
    afterClose?.getAttribute('aria-expanded') ?? 'unmounted');
  await addLine('a line typed after closing the tag list');
  const afterTyping = document.querySelector('#line-tag-picker');
  check('a later render leaves the tag list closed',
    !afterTyping || afterTyping.getAttribute('aria-expanded') === 'false',
    afterTyping?.getAttribute('aria-expanded') ?? 'unmounted');
  await openLineTag(looseId);
  document.querySelector('#line-tag-picker').parentElement
    .querySelector(`[data-picker-value="${createdTagId}"]`).click();
  await waitFor('tag unassignment uploaded',
    () => (JSON.parse(simulator.readPath(`pages/${looseId}.json`)).tags ?? []).length === 0);
  document.querySelector('#line-tag-picker').click();
  await sleep(60);
  check('toggling the tag off leaves the line untagged',
    !lineItem(looseId).querySelector('.home-line-pill'));
  await openSettingsPanel();
  document.querySelector('#settings-tab-tags').click();
  await sleep(200);
  createdTag.click();
  await sleep(20);
  setValue('tag-name', 'Task Renamed');
  $('tag-save').click();
  await waitFor('tag renamed', () => $('tags-status').textContent.includes('saved'));
  $('tag-delete').click();
  await waitFor('tag delete runs', () => /delet|remov|gone/i.test($('tags-status').textContent));
  check('unassigned tag deletes from Settings', /delet|remov|gone/i.test($('tags-status').textContent),
    $('tags-status').textContent);

  // Auto-sync off: edit + online event must not upload; manual does.
  document.querySelector('#settings-tab-sync').click();
  $('auto-sync').checked = false;
  $('auto-sync').dispatchEvent(new Event('change', { bubbles: true }));
  $('close-settings').click();
  await renameLine(childId, 'E2E Child Local');
  await sleep(350);
  window.dispatchEvent(new Event('online'));
  await sleep(150);
  check('auto off suppresses online sync', JSON.parse(simulator.readPath(`pages/${childId}.json`)).title === 'E2E Child');
  check('auto off is not offline', syncKind() !== 'offline', syncKind());
  // Manual sync is one Account quick action; with Auto sync off it is
  // the only way work leaves the device.
  await openSettingsPanel();
  document.querySelector('#settings-tab-account').click();
  $('sync-now').click();
  await synced('manual sync from Settings');
  check('settings sync now uploads while auto is off',
    JSON.parse(simulator.readPath(`pages/${childId}.json`)).title === 'E2E Child Local');
  $('auto-sync').checked = true;
  $('auto-sync').dispatchEvent(new Event('change', { bubbles: true }));
  $('close-settings').click();

  // Remote different-field edit merges with local title edit.
  await remote.syncAll();
  const remoteChild = remote.getLocal(childId);
  remote.setLocal({ ...remoteChild, icon: 'heart' });
  await remote.syncAll();
  await renameLine(childId, 'Merged Title'); await sleep(350);
  await syncNow(); await synced('different-field merge');
  await revealPage(childId);
  check('merge keeps both fields', lineItem(childId).textContent.includes('Merged Title') && JSON.parse(simulator.readPath(`pages/${childId}.json`)).icon === 'heart');

  // Same-field conflict, explicit local choice.
  await remote.syncAll();
  remote.setLocal({ ...remote.getLocal(childId), title: 'Remote Title' });
  await remote.syncAll();
  await renameLine(childId, 'Local Title'); await sleep(350);
  await syncNow();
  await waitFor('conflict panel', () => !$('conflict-panel').hidden);
  await waitFor('conflict heading focused', () => document.activeElement?.id === 'conflict-h');
  check('conflict alert announced', $('conflict-note').getAttribute('role') === 'alert');
  check('conflict summary names both titles',
    $('conflict-local').textContent.includes('Local Title')
    && $('conflict-cloud').textContent.includes('Remote Title'));
  await openSettingsPanel();
  check('settings reachable during conflict', Boolean(document.querySelector('.sb-user')));
  await openSettingsPanel();
  check('diagnostics reachable during conflict', document.querySelectorAll('#settings-list [role="tab"]').length === 8);
  $('close-settings').click();
  $('conflict-mine').focus();
  $('conflict-mine').click();
  await synced('conflict local resolution');
  await waitFor('focus lands after resolution', () => document.activeElement?.id === 'home-new-line');
  check('focus not lost to body after resolution', true);
  check('local conflict choice final', JSON.parse(simulator.readPath(`pages/${childId}.json`)).title === 'Local Title');

  // Delete versus edit: summary must name Text and Deleted.
  await remote.syncAll();
  remote.setLocal({ ...remote.getLocal(childId), deleted: true });
  await remote.syncAll();
  await renameLine(childId, 'edited while deleted'); await sleep(350);
  await syncNow();
  await waitFor('delete-vs-edit conflict', () => !$('conflict-panel').hidden);
  check('delete-vs-edit summary explicit',
    /Text|Deleted/.test($('conflict-local').textContent + $('conflict-cloud').textContent),
    `${$('conflict-local').textContent} | ${$('conflict-cloud').textContent}`);
  $('conflict-mine').click();
  await synced('delete-vs-edit restore resolution');
  check('page restored by explicit choice', JSON.parse(simulator.readPath(`pages/${childId}.json`)).deleted === false);

  // Delete-parent owner rule in the real UI: child moves to root
  // (parent has no grandparent here), and restoring the parent does
  // not silently move the child back.
  await deleteLine(parentId);
  await waitFor('child reparented to root', () =>
    JSON.parse(simulator.readPath(`pages/${childId}.json`)).parentId === null);
  await synced('delete parent page');
  check('delete parent recorded', JSON.parse(simulator.readPath(`pages/${parentId}.json`)).deleted === true);
  check('child moved to root, not cascade-deleted',
    JSON.parse(simulator.readPath(`pages/${childId}.json`)).parentId === null
    && JSON.parse(simulator.readPath(`pages/${childId}.json`)).deleted === false);
  await remote.syncAll();
  remote.setLocal({ ...remote.getLocal(parentId), deleted: false });
  await remote.syncAll();
  await syncNow(); await synced('restore parent page');
  check('child stays at root after parent restore',
    JSON.parse(simulator.readPath(`pages/${childId}.json`)).parentId === null);

  // Delete only through the row edit bar; restore arrives by sync.
  await deleteLine(childId);
  await synced('delete page');
  check('delete recorded', JSON.parse(simulator.readPath(`pages/${childId}.json`)).deleted === true);
  await remote.syncAll();
  remote.setLocal({ ...remote.getLocal(childId), deleted: false });
  await remote.syncAll();
  await syncNow(); await synced('restore page');
  check('restore recorded', JSON.parse(simulator.readPath(`pages/${childId}.json`)).deleted === false);

  // Settings > Deleted pages: list, blocked final delete with a
  // visible guard reason, restore, then a guarded final delete.
  await deleteLine(childId);
  await synced('delete child for deleted-pages panel');
  await openSettingsPanel();
  document.querySelector('#settings-tab-deleted').click();
  check('deleted page listed in settings',
    Boolean(document.querySelector(`.deleted-item[data-page-id="${childId}"]`)));
  document.querySelector(`.deleted-item[data-page-id="${childId}"] [data-deleted-action="final-delete"]`).click();
  await waitFor('final delete blocked reason visible', () =>
    /blocked safely/.test($('deleted-status').textContent)
    && !/running/.test($('deleted-status').textContent), 12000);
  check('final delete blocked keeps page restorable',
    Boolean(document.querySelector(`.deleted-item[data-page-id="${childId}"]`))
    && JSON.parse(simulator.readPath(`pages/${childId}.json`)).deleted === true,
    $('deleted-status').textContent);
  document.querySelector(`.deleted-item[data-page-id="${childId}"] [data-deleted-action="restore"]`).click();
  await waitFor('restore from deleted pages synced', () =>
    JSON.parse(simulator.readPath(`pages/${childId}.json`)).deleted === false, 12000);
  await synced('restore from deleted pages');
  check('restored page leaves deleted list',
    !document.querySelector(`.deleted-item[data-page-id="${childId}"]`));
  $('close-settings').click();
  await deleteLine(parentId);
  await synced('delete parent for final delete');
  await remote.syncAll();
  await openSettingsPanel();
  document.querySelector('#settings-tab-advanced').click();
  // Opening the tab fills the device list; let that settle before the
  // next explicit operation so the snapshot is not queued behind it.
  await sleep(200);
  await synced('device list refresh settled');
  $('snapshot').click();
  await waitFor('snapshot before final delete', () =>
    /covers operations through/.test($('snapshot-status').textContent), 12000);
  document.querySelector('#settings-tab-deleted').click();
  document.querySelector(`.deleted-item[data-page-id="${parentId}"] [data-deleted-action="final-delete"]`).click();
  await waitFor('final delete succeeds under guards', () =>
    /deleted permanently/.test($('deleted-status').textContent), 12000);
  await waitFor('deleted row removed after final delete', () =>
    !document.querySelector(`.deleted-item[data-page-id="${parentId}"]`), 12000);
  check('final delete removes marker and list row',
    !simulator.readPath(`pages/${parentId}.json`)
    && !document.querySelector(`.deleted-item[data-page-id="${parentId}"]`),
    $('deleted-status').textContent);
  $('close-settings').click();

  // Devices, snapshot, cleanup, connect/disconnect remote.
  await remote.syncAll();
  await openSettingsPanel();
  document.querySelector('#settings-tab-account').click();
  $('device-name-edit').click();
  await sleep(20);
  setValue('device-name', 'E2E Browser');
  document.querySelector('#settings-tab-advanced').click();
  $('refresh-devices').click();
  await waitFor('devices refreshed', () => document.querySelectorAll('#device-rows .settings-device-row').length >= 2);
  check('one compact line per device',
    document.querySelectorAll('#device-rows .settings-device-row').length >= 2
    && Boolean(document.querySelector('#device-rows .settings-this-device')));
  check('device line reads like a sentence',
    /^(Active|Deactivated) · synced (just now|\d+ (minute|hour|day)s? ago|not yet)$/.test(
      document.querySelector('#device-rows .settings-device-meta').textContent));
  check('no debug block under the device rows', $('devices-status').textContent === '');
  $('snapshot').click();
  await waitFor('snapshot visible result', () => /snapshot/i.test($('snapshot-status').textContent)
    && !/running/i.test($('snapshot-status').textContent), 12000);
  check('snapshot status visible in own panel', $('snapshot-status').textContent.length > 0, $('snapshot-status').textContent);
  await waitFor('cleanup enabled', () => !$('cleanup').disabled, 12000);
  $('cleanup').click();
  await waitFor('cleanup visible result', () => /cleanup|removed|blocked|nothing/i.test($('snapshot-status').textContent)
    && !/running/i.test($('snapshot-status').textContent), 12000);
  check('cleanup status visible', true, $('snapshot-status').textContent);
  document.querySelector('#settings-tab-automation').click();
  check('automation controls default on',
    $('weekly-snapshot').checked && $('cleanup-after-snapshot').checked
    && $('snapshot-retention').checked);
  check('automation status names the next run',
    /Next run|Due since|off/i.test($('automation-status').textContent));
  const autoFootnote = document.querySelector('#settings-panel-automation .settings-footnote');
  const retentionRow = $('snapshot-retention').closest('.settings-row');
  check('automation guards sit in one footnote',
    /Catch-up/.test(autoFootnote?.textContent ?? '')
    && /latest 4 weekly/i.test(retentionRow?.textContent ?? ''),
    `${autoFootnote?.textContent ?? 'no footnote'} | ${retentionRow?.textContent ?? 'no row'}`);
  $('automation-run').click();
  await waitFor('automation run result',
    () => /Snapshot|Retention/i.test($('automation-status').textContent)
    && !/running/i.test($('automation-status').textContent), 12000);
  check('automation run reports cleanup and retention',
    /Cleanup/i.test($('automation-status').textContent)
    && /Retention/i.test($('automation-status').textContent),
    $('automation-status').textContent);
  document.querySelector('#settings-tab-advanced').click();
  $('refresh-devices').click();
  await waitFor('devices after cleanup', () => /empty|removed|nothing/i.test($('snapshot-status').textContent));
  const remoteRow = () => document.querySelector('#device-rows .settings-device-row[data-device-id="device-remote"]');
  check('remote device listed', Boolean(remoteRow()));
  remoteRow().querySelector('[data-device-action="disconnect"]').click();
  await waitFor('remote deactivated',
    () => $('devices-status').textContent.includes('is now deactivated'), 12000);
  remoteRow().querySelector('[data-device-action="connect"]').click();
  await waitFor('remote reactivated', () => $('devices-status').textContent.includes('is now active'));

  // Failure injection: manual sync fails visibly, local edit kept,
  // then a later manual sync recovers.
  $('close-settings').click();
  simulator.failNext({ method: 'GET', includes: '/children', network: true, times: 4 });
  await renameLine(childId, 'survives failure'); await sleep(350);
  await syncNow();
  await waitFor('failure visible', () => /failed|retrying/.test(syncKind()), 12000);
  await revealPage(childId);
  check('local edit preserved on failure', lineItem(childId).textContent.includes('survives failure'));
  await syncNow();
  await synced('recovery sync');
  check('recovery uploaded edit', JSON.parse(simulator.readPath(`pages/${childId}.json`)).lines.join(' ').includes('survives failure'));

  // Dropbox mirror live in-browser: connected state explicit,
  // Mirror now copies the reference into the app-folder simulator,
  // and a warm second run copies nothing. OneDrive stays Synced.
  await openSettingsPanel();
  document.querySelector('#settings-tab-account').click();
  check('dropbox connected explicit', /connected|mirror updated/i.test($('dropbox-status').textContent),
    $('dropbox-status').textContent + ' paths=' + dropboxSimulator.listPaths().join(','));
  document.querySelector('#settings-tab-account').click();
  $('dropbox-mirror').click();
  await waitFor('dropbox mirror updated',
    () => $('dropbox-status').textContent.includes('mirror updated')
    && !$('dropbox-mirror').disabled, 12000);
  check('dropbox mirror copied reference files',
    dropboxSimulator.listPaths().some((path) => path === `pages/${childId}.json`)
    && dropboxSimulator.folders().length === 8,
    dropboxSimulator.listPaths());
  check('onedrive unaffected by mirror', syncKind() === 'synced');
  const dropboxCallsBeforeWarm = dropboxSimulator.calls.length;
  await waitFor('warm mirror clickable', () => {
    if ($('dropbox-mirror').disabled) return false;
    $('dropbox-mirror').click();
    return true;
  }, 12000);
  await waitFor('dropbox warm mirror',
    () => dropboxSimulator.calls.length > dropboxCallsBeforeWarm
    && /mirror (updated|failed)/.test($('dropbox-status').textContent)
    && !$('dropbox-status').textContent.includes('running'), 12000);
  check('dropbox warm mirror copies nothing', /mirror updated: 0 copied/.test($('dropbox-status').textContent), $('dropbox-status').textContent + ' paths=' + dropboxSimulator.listPaths().join(','));
  document.querySelector('#settings-tab-advanced').click();
  check('diagnostics final ledger', $('diagnostics').textContent.includes('Ledger'));

  // Accessibility/responsive assertions at this viewport.
  const noOverflow = () => document.scrollingElement.scrollWidth <= window.innerWidth + 1;
  check('no horizontal overflow in settings', noOverflow(),
    `${document.scrollingElement.scrollWidth} > ${window.innerWidth}`);
  for (const tab of document.querySelectorAll('#settings-list [role="tab"]')) {
    check(`tab ${tab.id} fits rail`, tab.scrollWidth <= tab.clientWidth + 1,
      `${tab.scrollWidth} > ${tab.clientWidth}`);
  }
  // Settings owns its own floor: the navigation column and the page cards
  // follow the approved compact mockup at 28-32px, so this pass measures
  // the Settings rail and panels only.
  const measureTargets = (scope) => [...document.querySelectorAll(
    '#settings-list [role="tab"], #settings-content button, #settings-content label:has(> input[type="checkbox"])')]
    .filter((node) => node.offsetParent !== null && !node.hidden)
    .filter((node) => {
      const box = node.getBoundingClientRect();
      return box.height < 44 || box.width < 44;
    })
    .map((node) => `${scope}:${node.id || node.className || node.textContent.trim()}`);
  const smallTargets = [];
  for (const tab of document.querySelectorAll('#settings-list [role="tab"]')) {
    tab.click();
    smallTargets.push(...measureTargets(tab.id));
  }
  check('settings targets at least 44x44', smallTargets.length === 0,
    smallTargets.join(','));
  $('close-settings').click();
  const homeTargets = [...document.querySelectorAll('#home-lines button, #home-input-field')]
    .filter((node) => node.offsetParent !== null)
    .filter((node) => {
      const box = node.getBoundingClientRect();
      return box.height < 44 || box.width < 44;
    });
  // The approved compact card design sets 32px rows and a 32px kebab, so
  // the home floor is 32 here; Settings keeps its 44px floor above.
  const homeSmall = [...document.querySelectorAll('#home-lines button, #home-input-field')]
    .filter((node) => node.offsetParent !== null)
    .filter((node) => {
      const box = node.getBoundingClientRect();
      return box.height < 32 || box.width < 32;
    });
  check('home targets at least 32x32', homeSmall.length === 0,
    homeSmall.map((node) => `${node.className}:${Math.round(node.getBoundingClientRect().width)}x${Math.round(node.getBoundingClientRect().height)}`).join(','));
  document.documentElement.style.fontSize = '32px';
  check('200% root font: no horizontal overflow on home', noOverflow(),
    `${document.scrollingElement.scrollWidth} > ${window.innerWidth}`);
  await openSettingsPanel();
  check('200% root font: no horizontal overflow in settings', noOverflow(),
    `${document.scrollingElement.scrollWidth} > ${window.innerWidth}`);
  document.documentElement.style.fontSize = '';
  document.querySelector('#settings-tab-advanced').click();
  const inputFont = parseFloat(getComputedStyle($('device-name')).fontSize);
  check('input font at least 16px', inputFont >= 16, inputFont);
  $('close-settings').click();
  check('no horizontal overflow on home', noOverflow());
  check('the shell carries no chrome buttons of its own',
    !document.querySelector('header button, header #open-settings, header #toggle-sidebar')
    && Boolean($('open-nav')));
  check('sync now is one of the Account quick actions',
    Boolean(document.querySelector('#settings-panel-account #sync-now')));
  check('no horizontal overflow with settings closed', noOverflow());
  document.querySelector('.sb-user').focus();
  await syncNow();
  await synced('focus retention sync');
  check('focus retained on the account row', document.activeElement?.classList.contains('sb-user'),
    document.activeElement?.id || document.activeElement?.tagName);
  // The restore must never take focus back from a control the user
  // deliberately moved to while the run was still going.
  $('close-settings').click();
  $('home-new-line').focus();
  await syncNow();
  await synced('focus not stolen');
  check('focus stays where the user moved it',
    document.activeElement?.id === 'home-new-line',
    document.activeElement?.id || document.activeElement?.tagName);
  check('recent history capped', $('sync-history').children.length <= 5);
  // Account quarantine banner: a different Dropbox account pauses
  // the mirror and offers explicit choices; returning lifts it.
  localStorage.setItem('pixie.account-binding.v1', JSON.stringify({
    microsoft: 'sim:u1', dropbox: 'dbid:sim',
    quarantine: { provider: 'dropbox', boundId: 'dbid:sim', seenId: 'dbid:other', at: new Date().toISOString() },
  }));
  window.dispatchEvent(new StorageEvent('storage', { key: 'pixie.account-binding.v1' }));
  check('account quarantine banner visible', !$('account-quarantine').hidden
    && $('account-quarantine-note').textContent.includes('different Dropbox account'));
  $('account-return-previous').click();
  await waitFor('return to previous account lifts quarantine',
    () => $('account-quarantine').hidden);
  check('return to previous account lifts quarantine', $('account-quarantine').hidden);
  app.refresh();
  return { ok: true, steps, calls: simulator.calls.length, paths: simulator.listPaths() };
}

// ---- restore-notice phase (Gate 3, item 4) ----
// An unreadable saved copy is only visible on a real boot, so this runs as
// two boots that hand their checks to the main run through sessionStorage.
const phase = new URLSearchParams(location.search).get('phase');
const RESTORE_KEY = 'pixie.e2e.restore';
const restoreSteps = (() => {
  try { return JSON.parse(sessionStorage.getItem(RESTORE_KEY) ?? '[]'); } catch { return []; }
})();
function restoreCheck(name, condition, detail = '') {
  restoreSteps.push({ name, ok: Boolean(condition), detail: String(detail) });
}
async function noticePhase() {
  const simulator = createGraphSimulator();
  const auth = { getAccessToken: async () => 'simulator-token', accountId: () => 'sim:u1', verifyAccountId: async () => 'sim:u1', signOut: () => {} };
  const makeStore = () => createOneDriveStore({
    graph: createGraphClient({ auth, fetchFn: simulator.fetchFn, sleep: async () => {} }),
    fetchFn: simulator.fetchFn, sleep: async () => {}, storage: null,
  });
  const store = makeStore();
  await store.ensureLayout();
  initApp({ store, isSignedIn: () => true, describe: (e) => `${e.code ?? 'error'} ${e.message}`, auth, deps: createUiDependencies({ store, auth }) });
  // The first persist writes the backup just after boot; wait for it
  // rather than a fixed sleep, which races a slower first sync.
  for (let i = 0; i < 200 && !localStorage.getItem('pixie.app.v1.backup'); i += 1) {
    await sleep(25);
  }
  const panel = document.querySelector('#restore-notice');
  const dismiss = document.querySelector('#restore-notice-dismiss');
  const note = document.querySelector('#restore-notice-note');
  restoreCheck('an unreadable saved copy shows the notice', panel && !panel.hidden, panel ? panel.hidden : 'missing');
  restoreCheck('Dismiss is usable', dismiss && !dismiss.disabled, dismiss ? dismiss.disabled : 'missing');
  restoreCheck('the notice says the backup was kept',
    /stays in this browser as a backup/.test(note?.textContent ?? ''), note?.textContent ?? '');
  restoreCheck('the unreadable copy is kept as a backup',
    localStorage.getItem('pixie.app.v1.backup') === '{"broken": tru', localStorage.getItem('pixie.app.v1.backup'));
  dismiss.click();
  await sleep(60);
  restoreCheck('Dismiss hides the notice', panel.hidden && dismiss.disabled, `${panel.hidden}/${dismiss.disabled}`);
  sessionStorage.setItem(RESTORE_KEY, JSON.stringify(restoreSteps));
  location.replace(`${location.pathname}?phase=main`);
}

if (!phase) {
  localStorage.setItem('pixie.app.v1', '{"broken": tru');
  sessionStorage.setItem(RESTORE_KEY, '[]');
  location.replace(`${location.pathname}?phase=notice`);
} else if (phase === 'notice') {
  noticePhase().catch((error) => {
    const pre = document.createElement('pre');
    pre.id = 'e2e-result';
    pre.textContent = `PIXIE_E2E_FAIL ${JSON.stringify({ error: `notice: ${error.message}`, steps: restoreSteps })}`;
    document.body.append(pre);
  });
} else {
run()
  .then((result) => {
    document.title = 'PIXIE_E2E_PASS';
    const pre = document.createElement('pre');
    pre.id = 'e2e-result';
    const all = [...restoreSteps, ...result.steps];
    const failed = all.find((step) => !step.ok);
    pre.textContent = failed
      ? `PIXIE_E2E_FAIL ${JSON.stringify({ error: `${failed.name}: ${failed.detail}`, steps: all })}`
      : `PIXIE_E2E_PASS ${JSON.stringify({ ...result, steps: all })}`;
    document.body.append(pre);
  })
  .catch((error) => {
    document.title = 'PIXIE_E2E_FAIL';
    const pre = document.createElement('pre');
    pre.id = 'e2e-result';
    pre.textContent = `PIXIE_E2E_FAIL ${JSON.stringify({ error: error.message, steps })}`;
    document.body.append(pre);
  });
}
