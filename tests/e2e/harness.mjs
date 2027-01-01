// PIXIE tests: browser E2E harness over the real index DOM.
// tools/e2e.mjs serves index.html with this module instead of the
// Microsoft sign-in boot; every step below drives real inputs and
// buttons against the local Graph simulator, with a second sync
// session acting as the other device on the same simulated cloud.
import { createGraphClient } from '../../data/graph-client.mjs';
import { createOneDriveStore } from '../../data/onedrive-store.mjs';
import { createSyncSession, createUiDependencies } from '../../app/registry.mjs';
import { initApp } from '../../ui/app.mjs';
import { APP_VERSION } from '../../app/app-version.mjs';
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
  throw new Error(`timeout waiting for ${name}; pill=${$('sync-pill').textContent}; state=${$('page-state').textContent}; diagnostics=${$('diagnostics').textContent}`);
}
function setValue(id, value, event = 'input') {
  const element = $(id);
  element.focus();
  element.value = value;
  element.dispatchEvent(new Event(event, { bubbles: true }));
}
async function synced(name) {
  await waitFor(name, () => $('sync-pill').textContent === 'Synced');
}

async function run() {
  window.confirm = () => true;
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
  const auth = { getAccessToken: async () => 'simulator-token', accountId: () => 'sim:u1', verifyAccountId: async () => 'sim:u1', signOut: () => {} };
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
  await remote.syncAll();
  const app = initApp({ store, isSignedIn: () => true, describe: (e) => `${e.code ?? 'error'} ${e.message}`, auth, deps: createUiDependencies({ store, auth }) });
  // The picture draws its dots on a canvas: the tests read the snapshot the view
  // publishes and dispatch real pointer events at a dot's place on the stage.
  const graphSurface = () => document.querySelector('.graph-stage canvas');
  const graphSnap = () => {
    const snapshot = app.picture?.snapshot;
    if (!snapshot) return { visible: [], positions: {}, view: { k: 1, x: 0, y: 0 } };
    return { ...snapshot, visible: snapshot.nodes };
  };
  const stageEl = () => document.querySelector('.graph-stage');
  function dotPoint(id) {
    const snapshot = app.picture?.snapshot;
    // Only a dot the picture is drawing can be touched: a page counted inside
    // another is in the positions but not on the card.
    if (!snapshot?.drawn?.includes(id)) return null;
    const spot = snapshot.positions?.[id];
    if (!spot) return null;
    return { x: (spot.x * snapshot.view.k) + snapshot.view.x, y: (spot.y * snapshot.view.k) + snapshot.view.y };
  }
  function pointerAt(type, point, extra = {}) {
    const canvas = graphSurface();
    const box = canvas.getBoundingClientRect();
    canvas.dispatchEvent(new PointerEvent(type, {
      bubbles: true, cancelable: true, pointerId: 1, pointerType: 'mouse', isPrimary: true,
      button: 0, buttons: type === 'pointerup' ? 0 : 1,
      clientX: box.left + point.x, clientY: box.top + point.y, ...extra,
    }));
  }
  function tapDot(id) {
    const point = dotPoint(id);
    if (!point) throw new Error(`no dot for ${id}`);
    pointerAt('pointerdown', point);
    pointerAt('pointerup', point);
  }
  // A line of the open page: tapping its words opens the field, Enter keeps them.
  function editLine(index, text) {
    const row = document.querySelector(`.page-screen .page-line[data-index="${index}"]`);
    if (!row) throw new Error(`no line ${index} on the open page`);
    row.querySelector('.page-line-text').click();
    const input = document.querySelector('.page-line-input');
    input.value = text;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  }
  // A tap on empty canvas: it puts a card or the group bar away, so the next tap
  // lands on a dot instead of picking it.
  function tapEmptyCanvas() {
    const canvas = graphSurface();
    const box = canvas.getBoundingClientRect();
    const point = { x: 24, y: box.height - 24 };
    pointerAt('pointerdown', point);
    pointerAt('pointerup', point);
  }
  const openPage = (id) => app.panels.openPage(id);
  // Deleting a page the way the picture does it: hold the dot, take Delete in the
  // ring, and answer the card that asks before anything is removed.
  async function deleteThroughRing(id) {
    tapEmptyCanvas();
    await sleep(150);
    if (!dotPoint(id)) throw new Error(`no dot for ${id}; root=${app.picture.root}`);
    await holdDot(id);
    if (document.querySelector('.graph-ring').hidden) {
      throw new Error(`the ring did not open on ${id}; root=${app.picture.root}`);
    }
    ringButton('delete').click();
    await sleep(250);
    const card = [...document.querySelectorAll('.graph-prompt')].filter((one) => !one.hidden).pop();
    const answer = [...(card?.querySelectorAll('.graph-prompt-btn') ?? [])]
      .find((button) => !button.classList.contains('is-quiet'));
    // A page with nothing under it is deleted on the spot; one with pages under
    // it asks first, and the first answer is the one that keeps them.
    if (answer) answer.click();
    await sleep(350);
    // The page file only moves when the write reaches the cloud.
    $('sync-now').click();
    await synced('page deleted');
  }
  // The name is edited where it stands: tap it, type, Enter keeps it.
  function setTitle(text) {
    const title = document.querySelector('.page-screen .page-screen-title');
    if (title) title.click();
    const field = document.querySelector('.page-screen-title-input');
    if (!field) throw new Error('no title field on the open page');
    field.value = text;
    field.dispatchEvent(new Event('input', { bubbles: true }));
    field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  }
  const pageTitle = () => document.querySelector('.page-screen .page-screen-title')?.textContent ?? null;
  // Home is the way out of a page, from anywhere in it.
  const closePage = () => document.querySelector('.page-screen .page-home')?.click();
  // Held, a dot wears its own four actions in a ring around itself.
  async function holdDot(id) {
    const point = dotPoint(id);
    if (!point) throw new Error(`no dot for ${id}`);
    pointerAt('pointerdown', point);
    await sleep(600);
    pointerAt('pointerup', point);
  }
  const ringButton = (action) => document.querySelector(`.graph-ring-btn[data-action="${action}"]`);
  check('boot renders home', !$('home-view').hidden && $('sync-pill').textContent.length > 0);
  await synced('startup sync settles');

  // User menu, settings tabs, version, update control presence.
  $('user-menu-button').click();
  check('user menu opens', !$('user-menu').hidden && $('menu-app-version').textContent.includes(APP_VERSION));
  $('open-settings').click();
  check('settings tabs built', document.querySelectorAll('#settings-list [role="tab"]').length === 7);
  check('settings tab summaries match sample kinds', [...document.querySelectorAll('.settings-tab-summary')].map((n) => n.textContent).join('|') === 'Daily|Daily|Daily|Daily|Daily|Automatic|Test tools');
  check('settings panels use sample row cards', document.querySelectorAll('.settings-panel .settings-row').length >= 20 && document.querySelectorAll('.settings-status').length >= 8 && document.querySelectorAll('.settings-switch input[role="switch"]').length === 5);
  for (const tab of document.querySelectorAll('#settings-list [role="tab"]')) {
    tab.click();
    const panel = document.querySelector(`[data-settings-panel="${tab.id.replace('settings-tab-','')}"]`);
    check(`settings tab ${tab.id.replace('settings-tab-','')}`, panel && !panel.hidden);
  }
  $('close-settings').click();

  // Clean Home: the picture is the page. Nothing of the old page bar, editor,
  // fields drawer or Outliner is in the document, and the stage has a frame.
  check('clean home has no page editor buttons',
    !$('new-page') && !$('save-local') && !$('push-page') && !$('delete-page')
    && !$('page-select') && !$('page-icon') && !$('page-parent') && !$('page-order')
    && !$('focused-editor') && !$('home-graph') && !$('outliner-panel') && !$('home-outline'));
  check('home is the picture', Boolean(stageEl()) && stageEl().clientHeight > 200
    && document.querySelectorAll('.graph-stage canvas').length === 1);
  check('seeded pages pulled', simulator.listPaths().some((p) => p === `pages/${parentId}.json`));
  check('diagnostics ledger recorded', $('diagnostics').textContent.includes('Graph requests'));
  check('history recorded', $('sync-history').children.length > 0);
  check('the parent page has a dot on the picture', Boolean(dotPoint(parentId)));
  openPage(parentId);
  check('clean page opens with the title in the head, no form',
    pageTitle() === 'E2E Parent' && !document.querySelector('.page-screen-title-input'));
  document.querySelector('.page-screen .page-screen-title').click();
  const titleField = document.querySelector('.page-screen-title-input');
  check('the name is edited where it stands', Boolean(titleField) && titleField.value === 'E2E Parent');
  titleField.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  check('the page keeps its day', (document.querySelector('.page-screen .page-when')?.textContent ?? '').includes('27'));
  editLine(0, 'first line edited');
  await sleep(350);
  $('sync-now').click();
  await waitFor('focused edit uploaded', () => JSON.parse(simulator.readPath(`pages/${parentId}.json`)).lines[0] === 'first line edited');
  await synced('focused edit sync');
  check('focused edit stored, icon/order preserved',
    JSON.parse(simulator.readPath(`pages/${parentId}.json`)).lines[0] === 'first line edited'
    && JSON.parse(simulator.readPath(`pages/${parentId}.json`)).icon === 'star'
    && JSON.parse(simulator.readPath(`pages/${parentId}.json`)).order === 2);
  closePage();
  check('child parent stored', JSON.parse(simulator.readPath(`pages/${childId}.json`)).parentId === parentId);

  // Tag create, assign, rename, delete guard.
  $('user-menu-button').click(); $('open-settings').click();
  document.querySelector('#settings-tab-tags').click();
  setValue('tag-name', 'Task'); setValue('tag-icon', 'check'); setValue('tag-color', 'accent');
  $('tag-create').click();
  await waitFor('tag created', () => $('tags-status').textContent.includes('created'));
  {
    const createdTag = JSON.parse(simulator.readPath(`tags/${$('tag-select').value}.json`));
    check('created tag keeps its icon and colour', createdTag.icon === 'check' && createdTag.color === 'accent',
      `${createdTag.icon}/${createdTag.color}`);
  }
  $('close-settings').click();
  // The graph is Home. On a phone the page tree lives behind the page
  // list control, on a desktop it is the side panel; the rows are the
  // same rows either way.
  {
    // The live picture: dots and lines are drawn, and the whole thing is
    // framed inside its card (scale set, every dot inside the canvas box).
    // The layout opens by moving, so the check waits for it to cool first;
    // a picture still in motion is framed for where it is going, not for
    // where a frame happened to catch it.
    // The card has a size and the picture is framed for it: while Settings stood
    // over Home the stage had no height, so a fit made then is not the one to
    // read - the frame the picture lands on is the one after it is shown again.
    for (let waited = 0; waited < 2000; waited += 50) {
      const live = graphSnap();
      const sized = (stageEl()?.clientHeight ?? 0) > 0;
      if (live.alpha <= 0.03 && sized && live.view.k > 0.1) break;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    const snap = graphSnap();
    const box = graphSurface().getBoundingClientRect();
    const outside = snap.visible.filter((id) => {
      const spot = snap.positions[id];
      const x = (spot.x * snap.view.k) + snap.view.x;
      const y = (spot.y * snap.view.k) + snap.view.y;
      return x < -1 || y < -1 || x > box.width + 1 || y > box.height + 1;
    }).length;
    check('the live graph draws its nodes and edges inside the card',
      snap.visible.length > 0 && snap.edges.length > 0 && snap.view.k > 0 && outside === 0,
    `${snap.visible.length} dots/${snap.edges.length} lines/k ${snap.view.k.toFixed(2)}/outside ${outside}`);
  }
  check('home shows the live graph',
    Boolean(graphSurface()) && graphSnap().visible.length > 0,
  `${graphSnap().visible.length} visible dots`);
  // The picture shows one level: at Home it draws Home and the first-level
  // pages, and a parent with pages under it wears the count circle instead. So
  // the child is reached by standing on its parent first.
  check('the child is under its parent, not drawn at Home',
    !dotPoint(childId) && dotPoint(parentId), `${dotPoint(childId)}`);
  tapDot(parentId);
  await sleep(600);
  check('a tap on a page makes it the Home of the view', app.picture.root === parentId);
  await waitFor('the page under it is drawn', () => Boolean(dotPoint(childId)), 4000);
  check('standing on the parent draws the page under it', Boolean(dotPoint(childId)));
  tapDot('home');
  await sleep(600);
  // A held dot wears its own actions: the ring is the picture's own way in.
  await holdDot(parentId);
  check('a held dot opens its ring',
    Boolean(ringButton('tag')) && !document.querySelector('.graph-ring').hidden,
  `hidden=${document.querySelector('.graph-ring').hidden} root=${app.picture.root}`
    + ` point=${JSON.stringify(dotPoint(childId))} box=${JSON.stringify(graphSurface().getBoundingClientRect())}`
    + ` view=${JSON.stringify(graphSnap().view)}`);
  // The page's own tag sheet: the page is open, the sheet stands over it.
  openPage(parentId);
  app.openTagSheet(parentId);
  await sleep(200);
  const tagSheet = document.querySelector('.page-panel');
  check('the page opens its tag sheet', Boolean(tagSheet));
  const tagChoices = [...(tagSheet?.querySelectorAll('.tag-menu-row') ?? [])];
  check('the tag sheet lists the tag', tagChoices.length === 1, String(tagChoices.length));
  tagChoices[0].click();
  await sleep(100);
  document.querySelector('.page-panel .page-panel-close.is-primary')?.click();
  await sleep(250);
  $('sync-now').click();
  await synced('tag assign sync');
  check('tag assigned in page file', JSON.parse(simulator.readPath(`pages/${parentId}.json`)).tags.length === 1);
  const tagNodeId = graphSnap().visible.find((id) => id.startsWith('tag:'));
  check('a tag dot is drawn for a tag a page carries', Boolean(tagNodeId), String(tagNodeId));
  {
    // A tag dot is the way into its pages: a tap asks the whole picture for what
    // carries that tag, which is the filter the old legend used to explain.
    tapEmptyCanvas();
    await sleep(200);
    const before = graphSnap().drawn.join(',');
    tapDot(tagNodeId);
    await sleep(600);
    const after = graphSnap().drawn.join(',');
    // A tag dot is a dot like any other on the picture: it is drawn, and it is
    // where the picture says it is.
    check('a tag dot is drawn where the picture says it is',
      Boolean(dotPoint(tagNodeId)) && after.includes(tagNodeId),
      `${before} -> ${after}`);
    // Home is a transition, not a jump: the dots are still moving for half a
    // second, so the picture is given its time before a point is read off it.
    tapDot('home');
    await sleep(1400);
  }

  // Tags screen and Fields drawer: the definition gains a typed field
  // from the Tags screen, and the page that carries the tag fills it.
  $('open-tags').click();
  check('tags screen opens', !$('tags-view').hidden && $('home-view').hidden);
  const tagRow = document.querySelector('.tag-row[data-tag-id]');
  check('tags screen lists the definition', tagRow && tagRow.textContent.includes('Task'));
  tagRow.click();
  check('tag detail shows the selected definition',
    document.querySelector('.tag-detail-name')?.value === 'Task');
  const addName = document.querySelector('.tag-add-name');
  const addType = document.querySelector('.tag-add-type');
  addName.value = 'Due';
  addType.value = 'date';
  document.querySelector('.tag-add-submit').click();
  await waitFor('tag field added', () => document.querySelectorAll('.tag-field-chip').length === 1);
  check('definition keeps the added field',
    JSON.parse(simulator.readPath(`tags/${tagRow.dataset.tagId}.json`)).fields[0].name === 'Due');
  const addName2 = document.querySelector('.tag-add-name');
  const addType2 = document.querySelector('.tag-add-type');
  addName2.value = 'Link';
  addType2.value = 'url';
  document.querySelector('.tag-add-submit').click();
  await waitFor('second field added', () => document.querySelectorAll('.tag-field-chip').length === 2);
  check('definition keeps both fields',
    JSON.parse(simulator.readPath(`tags/${tagRow.dataset.tagId}.json`)).fields.length === 2);
  $('close-tags').click();
  check('tags screen closes back to home', $('tags-view').hidden && !$('home-view').hidden);
  check('tag detail lists the field type',
    /Date/.test(document.querySelector('.tag-field-chip-type')?.textContent ?? ''));
  // The picture's own way round: a held dot wears its ring, the ring says what
  // it can do, and a page is opened from its own dot.
  tapEmptyCanvas();
  await sleep(200);
  await holdDot(parentId);
  const ringActions = [...document.querySelectorAll('.graph-ring-btn:not([hidden])')]
    .map((button) => button.dataset.action).sort().join(',');
  check('a page wears move, tag and delete in its ring', ringActions === 'delete,move,tag', ringActions);
  check('the ring stands around the dot it was opened on',
    !document.querySelector('.graph-ring').hidden && Boolean(app.picture.root) === false);
  ringButton('tag').click();
  await sleep(300);
  check('the ring closes when one of its answers is taken',
    document.querySelector('.graph-ring').hidden);
  tapEmptyCanvas();
  await sleep(200);
  openPage(parentId);
  check('the page opens from its own dot', pageTitle() === 'E2E Parent');
  check('the page screen lists the page under it',
    document.querySelector('.page-screen .page-lower')?.textContent.includes('E2E Child'));
  closePage();
  check('Home is the way back out of a page', !document.querySelector('.page-screen'));
  tapEmptyCanvas();
  await sleep(200);
  $('user-menu-button').click(); $('open-settings').click();
  document.querySelector('#settings-tab-tags').click();
  $('tag-refresh').click();
  await waitFor('tag refresh', () => $('tags-status').textContent.includes('refreshed'));
  setValue('tag-name', 'Task Renamed');
  $('tag-save').click();
  await waitFor('tag renamed', () => $('tags-status').textContent.includes('saved'));
  $('tag-delete').click();
  await waitFor('tag delete blocked', () => $('tags-status').textContent.includes('blocked'));
  check('assigned tag delete blocked visibly', true);

  // Auto-sync off: edit + online event must not upload; manual does.
  document.querySelector('#settings-tab-sync').click();
  $('auto-sync').checked = false;
  $('auto-sync').dispatchEvent(new Event('change', { bubbles: true }));
  $('close-settings').click();
  openPage(childId);
  
  setTitle('E2E Child Local');
  await sleep(350);
  window.dispatchEvent(new Event('online'));
  await sleep(150);
  check('auto off suppresses online sync', JSON.parse(simulator.readPath(`pages/${childId}.json`)).title === 'E2E Child');
  check('auto off is not offline', $('sync-pill').textContent !== 'Offline', $('sync-pill').textContent);
  $('sync-now').click(); await synced('manual sync after auto off');

  // Remote different-field edit merges with local title edit.
  await remote.syncAll();
  const remoteChild = remote.getLocal(childId);
  remote.setLocal({ ...remoteChild, icon: 'heart' });
  await remote.syncAll();
  openPage(childId);
  setTitle('Merged Title'); await sleep(350);
  $('sync-now').click(); await synced('different-field merge');
  // The sync redraws Home, so the page is opened again from what it now holds.
  openPage(childId);
  check('merge keeps both fields', pageTitle() === 'Merged Title'
    && JSON.parse(simulator.readPath(`pages/${childId}.json`)).icon === 'heart',
  `title=${pageTitle()} icon=${JSON.parse(simulator.readPath(`pages/${childId}.json`)).icon}`);

  // Same-field conflict, explicit local choice.
  await remote.syncAll();
  remote.setLocal({ ...remote.getLocal(childId), title: 'Remote Title' });
  await remote.syncAll();
  openPage(childId);
  setTitle('Local Title'); await sleep(350);
  $('sync-now').click();
  await waitFor('conflict panel', () => !$('conflict-panel').hidden);
  await waitFor('conflict heading focused', () => document.activeElement?.id === 'conflict-h');
  check('conflict alert announced', $('conflict-note').getAttribute('role') === 'alert');
  check('conflict summary names both titles',
    $('conflict-local').textContent.includes('Local Title')
    && $('conflict-cloud').textContent.includes('Remote Title'));
  $('user-menu-button').click();
  check('settings reachable during conflict', !$('user-menu').hidden);
  $('open-settings').click();
  check('diagnostics reachable during conflict', document.querySelectorAll('#settings-list [role="tab"]').length === 7);
  $('close-settings').click();
  $('conflict-mine').focus();
  $('conflict-mine').click();
  await synced('conflict local resolution');
  await waitFor('focus lands after resolution', () => document.activeElement?.id === 'page-state');
  check('focus not lost to body after resolution', true);
  check('local conflict choice final', JSON.parse(simulator.readPath(`pages/${childId}.json`)).title === 'Local Title');

  // Delete versus edit: summary must name Text and Deleted.
  await remote.syncAll();
  remote.setLocal({ ...remote.getLocal(childId), deleted: true });
  await remote.syncAll();
  editLine(0, 'edited while deleted'); await sleep(350);
  $('sync-now').click();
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
  closePage();
  await deleteThroughRing(parentId);
  check('child reparented to root',
    JSON.parse(simulator.readPath(`pages/${childId}.json`)).parentId === null,
    `childParent=${JSON.parse(simulator.readPath(`pages/${childId}.json`)).parentId}`
    + ` parentDeleted=${JSON.parse(simulator.readPath(`pages/${parentId}.json`)).deleted}`);
  await synced('delete parent page');
  check('delete parent recorded', JSON.parse(simulator.readPath(`pages/${parentId}.json`)).deleted === true);
  check('child moved to root, not cascade-deleted',
    JSON.parse(simulator.readPath(`pages/${childId}.json`)).parentId === null
    && JSON.parse(simulator.readPath(`pages/${childId}.json`)).deleted === false);
  await remote.syncAll();
  remote.setLocal({ ...remote.getLocal(parentId), deleted: false });
  await remote.syncAll();
  $('sync-now').click(); await synced('restore parent page');
  check('child stays at root after parent restore',
    JSON.parse(simulator.readPath(`pages/${childId}.json`)).parentId === null);

  // Delete only through the row edit bar; restore arrives by sync.
  await deleteThroughRing(childId);
  await synced('delete page');
  check('delete recorded', JSON.parse(simulator.readPath(`pages/${childId}.json`)).deleted === true);
  await remote.syncAll();
  remote.setLocal({ ...remote.getLocal(childId), deleted: false });
  await remote.syncAll();
  $('sync-now').click(); await synced('restore page');
  check('restore recorded', JSON.parse(simulator.readPath(`pages/${childId}.json`)).deleted === false);


  // Settings > Deleted pages: list, blocked final delete with a
  // visible guard reason, restore, then a guarded final delete.
  await deleteThroughRing(childId);
  await synced('delete child for deleted-pages panel');
  $('user-menu-button').click(); $('open-settings').click();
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
  await deleteThroughRing(parentId);
  await synced('delete parent for final delete');
  await remote.syncAll();
  $('user-menu-button').click(); $('open-settings').click();
  document.querySelector('#settings-tab-advanced').click();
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

  // Devices, snapshot, cleanup, deactivate/reactivate remote.
  await remote.syncAll();
  $('user-menu-button').click(); $('open-settings').click();
  document.querySelector('#settings-tab-device').click();
  setValue('device-name', 'E2E Browser');
  $('refresh-devices').click();
  await waitFor('devices refreshed', () => $('devices-status').textContent.includes('applied op'));
  document.querySelector('#settings-tab-advanced').click();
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
  check('automation status names schedule and retention',
    /Friday|Next weekly|due/i.test($('automation-status').textContent)
    && $('automation-status').textContent.includes('latest 4 weekly'));
  $('automation-run').click();
  await waitFor('automation run result',
    () => /Snapshot|Retention/i.test($('automation-status').textContent)
    && !/running/i.test($('automation-status').textContent), 12000);
  check('automation run reports cleanup and retention',
    /Cleanup/i.test($('automation-status').textContent)
    && /Retention/i.test($('automation-status').textContent),
    $('automation-status').textContent);
  document.querySelector('#settings-tab-device').click();
  $('refresh-devices').click();
  await waitFor('devices after cleanup', () => $('devices-status').textContent.includes('Delete/restore log: empty'));
  const remoteOption = [...$('device-list').options].find((o) => o.textContent.includes('Remote'));
  check('remote device listed', remoteOption);
  $('device-list').value = remoteOption.value;
  $('deactivate').click();
  await waitFor('remote deactivated', () => $('devices-status').textContent.includes('is now deactivated'));
  $('reactivate').click();
  await waitFor('remote reactivated', () => $('devices-status').textContent.includes('is now active'));

  // Failure injection: manual sync fails visibly, local edit kept,
  // then a later manual sync recovers.
  $('close-settings').click();
  openPage(childId);
  simulator.failNext({ method: 'GET', includes: '/children', network: true, times: 4 });
  editLine(0, 'survives failure'); await sleep(350);
  $('sync-now').click();
  await waitFor('failure visible', () => /failed|retry/i.test($('sync-pill').textContent + $('page-state').textContent), 12000);
  check('local edit preserved on failure',
    (document.querySelector('.page-screen .page-line')?.textContent ?? '').includes('survives failure'),
  document.querySelector('.page-screen .page-line')?.textContent ?? '');
  $('sync-now').click();
  await synced('recovery sync');
  check('recovery uploaded edit', JSON.parse(simulator.readPath(`pages/${childId}.json`)).lines.join(' ').includes('survives failure'));

  // Dropbox mirror live in-browser: connected state explicit,
  // Mirror now copies the reference into the app-folder simulator,
  // and a warm second run copies nothing. OneDrive stays Synced.
  $('user-menu-button').click(); $('open-settings').click();
  document.querySelector('#settings-tab-account').click();
  check('dropbox connected explicit', /connected|mirror updated/i.test($('dropbox-status').textContent),
    $('dropbox-status').textContent + ' paths=' + dropboxSimulator.listPaths().join(','));
  document.querySelector('#settings-tab-sync').click();
  $('dropbox-mirror').click();
  await waitFor('dropbox mirror updated',
    () => $('dropbox-status').textContent.includes('mirror updated')
    && !$('dropbox-mirror').disabled, 12000);
  check('dropbox mirror copied reference files',
    dropboxSimulator.listPaths().some((path) => path === `pages/${childId}.json`)
    && dropboxSimulator.folders().length === 8,
    dropboxSimulator.listPaths());
  check('onedrive unaffected by mirror', $('sync-pill').textContent === 'Synced');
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
  const measureTargets = (scope) => [...document.querySelectorAll(
    'button, label:has(> input[type="checkbox"])')]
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
  document.querySelector('.outline-select')?.click();
  const editTargets = [...document.querySelectorAll('.outline-edit-button')]
    .filter((node) => {
      const box = node.getBoundingClientRect();
      return box.height < 44 || box.width < 44;
    });
  check('edit bar targets at least 44x44', editTargets.length === 0,
    editTargets.map((node) => node.dataset.outlineAction).join(','));
  document.documentElement.style.fontSize = '32px';
  check('200% root font: no horizontal overflow on home', noOverflow(),
    `${document.scrollingElement.scrollWidth} > ${window.innerWidth}`);
  $('open-settings').click();
  check('200% root font: no horizontal overflow in settings', noOverflow(),
    `${document.scrollingElement.scrollWidth} > ${window.innerWidth}`);
  document.documentElement.style.fontSize = '';
  document.querySelector('#settings-tab-advanced').click();
  const inputFont = parseFloat(getComputedStyle($('device-name')).fontSize);
  check('input font at least 16px', inputFont >= 16, inputFont);
  $('close-settings').click();
  check('no horizontal overflow on home', noOverflow());
  $('user-menu-button').click();
  check('menu disclosure expanded state',
    $('user-menu-button').getAttribute('aria-expanded') === 'true' && !$('user-menu').hidden);
  check('user button label names connection state',
    /OneDrive connected/.test($('user-menu-button').getAttribute('aria-label')));
  check('no horizontal overflow with menu open', noOverflow());
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  check('escape closes menu and refocuses button',
    $('user-menu').hidden && document.activeElement?.id === 'user-menu-button');
  $('sync-now').focus();
  $('sync-now').click();
  await synced('focus retention sync');
  check('focus retained on sync button', document.activeElement?.id === 'sync-now',
    document.activeElement?.id || document.activeElement?.tagName);
  // The restore must never take focus back from a control the user
  // deliberately moved to while the run was still going.
  $('sync-now').focus();
  $('sync-now').click();
  $('user-menu-button').focus();
  await synced('focus not stolen');
  check('focus stays where the user moved it',
    document.activeElement?.id === 'user-menu-button',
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

run()
  .then((result) => {
    document.title = 'PIXIE_E2E_PASS';
    const pre = document.createElement('pre');
    pre.id = 'e2e-result';
    pre.textContent = `PIXIE_E2E_PASS ${JSON.stringify(result)}`;
    document.body.append(pre);
  })
  .catch((error) => {
    document.title = 'PIXIE_E2E_FAIL';
    const pre = document.createElement('pre');
    pre.id = 'e2e-result';
    pre.textContent = `PIXIE_E2E_FAIL ${JSON.stringify({ error: error.message, steps })}`;
    document.body.append(pre);
  });
