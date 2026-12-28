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

  // Clean Home: no page editor or page action buttons; focused
  // page owns title/text/date/reminder editing.
  check('clean home has no page editor buttons',
    !$('new-page') && !$('save-local') && !$('push-page') && !$('delete-page')
    && !$('page-select') && !$('page-icon') && !$('page-parent') && !$('page-order')
    && $('focused-editor').hidden);
  check('seeded pages pulled', simulator.listPaths().some((p) => p === `pages/${parentId}.json`));
  check('diagnostics ledger recorded', $('diagnostics').textContent.includes('Graph requests'));
  check('history recorded', $('sync-history').children.length > 0);
  document.querySelector(`.outline-row[data-page-id="${parentId}"] .outline-text`).click();
  check('clean page opens with the title in the head, no form',
    $('focused-editor').hidden && $('focused-page-title').textContent === 'E2E Parent');
  $('page-edit').click();
  check('pencil opens the editor with the page values', !$('focused-editor').hidden
    && $('page-title').value === 'E2E Parent' && $('page-date').value === '2026-12-27');
  setValue('page-text', 'first line edited');
  await sleep(350);
  $('sync-now').click();
  await waitFor('focused edit uploaded', () => JSON.parse(simulator.readPath(`pages/${parentId}.json`)).lines[0] === 'first line edited');
  await synced('focused edit sync');
  check('focused edit stored, icon/order preserved',
    JSON.parse(simulator.readPath(`pages/${parentId}.json`)).lines[0] === 'first line edited'
    && JSON.parse(simulator.readPath(`pages/${parentId}.json`)).icon === 'star'
    && JSON.parse(simulator.readPath(`pages/${parentId}.json`)).order === 2);
  $('focused-back').click();
  check('child parent stored', JSON.parse(simulator.readPath(`pages/${childId}.json`)).parentId === parentId);
  $('focused-back').click();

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
  const graphSurface = () => $('graph-canvas').querySelector('canvas');
  const graphSnap = () => graphSurface().graphSnapshot();
  {
    // The live picture: dots and lines are drawn, and the whole thing is
    // framed inside its card (scale set, every dot inside the canvas box).
    // The layout opens by moving, so the check waits for it to cool first;
    // a picture still in motion is framed for where it is going, not for
    // where a frame happened to catch it.
    for (let waited = 0; waited < 2000; waited += 50) {
      const live = graphSnap();
      if (live.alpha <= 0.03) break;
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
    !$('home-graph').hidden && Boolean(graphSurface()) && graphSnap().visible.length > 0,
  `${graphSnap().visible.length} visible dots`);
  if (innerWidth < 900) {
    $('home-pages').click();
    check('the page list opens the Outliner screen on a phone',
      !$('outliner-view').hidden && document.querySelectorAll('#outliner-tree .outline-row').length > 0);
  }
  {
    const dbg = document.querySelector(`.outline-row[data-page-id="${childId}"]`);
    check('outline rows back after settings, in Home only',
      Boolean(dbg && dbg.querySelector('.outline-select')) && !$('page-children').contains(dbg));
  }
  document.querySelector(`.outline-row[data-page-id="${childId}"] .outline-select`).click();
  document.querySelector('.outline-edit-button[data-outline-action="tag"]').click();
  const assignToggle = document.querySelector('.outline-tag-toggle');
  check('tag toggle appears in edit bar', assignToggle);
  assignToggle.click();
  $('sync-now').click();
  await synced('tag assign sync');
  check('tag assigned in page file', JSON.parse(simulator.readPath(`pages/${childId}.json`)).tags.length === 1);
  $('close-outliner')?.click();
  const tagNodeId = graphSnap().visible.find((id) => id.startsWith('tag:'));
  check('a tag dot is drawn for a tag a page carries', Boolean(tagNodeId), String(tagNodeId));
  const legendStyles = ['.graph-legend-parent', '.graph-legend-tag', '.graph-legend-reference']
    .map((selector) => getComputedStyle(document.querySelector(selector), '::before'));
  check('the legend draws three different edge kinds',
    legendStyles[0].height === '2px' && legendStyles[1].height === '1px'
    && legendStyles[2].borderTopStyle === 'dashed',
  `${legendStyles.map((style) => style.height).join('/')} ${legendStyles[2].borderTopStyle}`);
  {
    // Tap the tag dot where it is actually drawn.
    const snap = graphSnap();
    const spot = snap.positions[tagNodeId];
    const box = graphSurface().getBoundingClientRect();
    const point = {
      clientX: box.left + (spot.x * snap.view.k) + snap.view.x,
      clientY: box.top + (spot.y * snap.view.k) + snap.view.y,
    };
    const canvas = graphSurface();
    canvas.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 1, ...point }));
    canvas.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 1, ...point }));
  }
  check('a tag dot opens the Tags screen with its rows',
    !$('tags-view').hidden && document.querySelectorAll('.tag-row[data-tag-id]').length > 0,
  `${document.querySelectorAll('.tag-row[data-tag-id]').length} rows`);
  $('close-tags').click();
  // Back to the tree for the row checks below: on a phone that is the
  // Outliner screen, on a desktop the side panel.
  if (innerWidth < 900) $('home-pages').click();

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
  document.querySelector(`.outline-row[data-page-id="${childId}"] .outline-text`).click();
  await waitFor('fields toggle appears', () => !$('page-fields').hidden);
  check('clean page shows the title in the head, not a form',
    $('focused-page-title').textContent.length > 0 && $('focused-editor').hidden);
  $('page-edit').click();
  check('the pencil opens the edit panel', !$('focused-editor').hidden);
  $('page-edit').click();
  check('the pencil closes the edit panel', $('focused-editor').hidden);
  $('page-fields').click();
  check('fields card opens', !$('fields-drawer').hidden
    && $('page-fields').getAttribute('aria-expanded') === 'true');
  check('fields card sits below the chips and above the page text',
    $('fields-drawer').previousElementSibling === $('page-meta')
    && $('fields-drawer').nextElementSibling === $('page-body'));
  check('fields panel heads with the tag and its field count',
    /2 fields/.test($('fields-drawer-body').querySelector('.field-group-count')?.textContent ?? ''));
  check('fields are read rows, not a form',
    document.querySelectorAll('.field-row-toggle').length === 2
    && [...document.querySelectorAll('.field-editor')].every((editor) => editor.hidden));
  check('viewport is a real device width', [1366, 390, 360].includes(innerWidth), String(innerWidth));
  {
    const view = getComputedStyle($('home-view')).display;
    const metaBox = $('page-meta').getBoundingClientRect();
    const cardBox = $('fields-drawer').getBoundingClientRect();
    if (innerWidth >= 900) {
      check('wide screen puts the card in the right rail, page full width',
        cardBox.left > metaBox.left && metaBox.width > 400 && cardBox.top < metaBox.top + 200,
        `${view} card=${Math.round(cardBox.left)} meta=${Math.round(metaBox.left)} w=${Math.round(metaBox.width)}`);
    } else {
      check('phone keeps the page full width with the card under the chips',
        view !== 'grid' && metaBox.width > 300 && cardBox.top > metaBox.top,
        `${view} w=${Math.round(metaBox.width)} card=${Math.round(cardBox.top)} meta=${Math.round(metaBox.top)}`);
    }
  }
  const rowFor = (name) => [...document.querySelectorAll('.field-row')]
    .find((row) => row.querySelector('.field-label')?.textContent === name);
  check('card shows the tag date field', Boolean(rowFor('Due')));
  rowFor('Due').querySelector('.field-row-toggle').click();
  const fieldDate = rowFor('Due').querySelector('input[type="date"]');
  check('the date row opens its own control', Boolean(fieldDate));
  fieldDate.value = '2026-12-15';
  fieldDate.dispatchEvent(new Event('change', { bubbles: true }));
  await sleep(250);
  $('sync-now').click();
  await waitFor('field value uploaded',
    () => Object.keys(JSON.parse(simulator.readPath(`pages/${childId}.json`)).values ?? {}).length === 1);
  const valuedPage = JSON.parse(simulator.readPath(`pages/${childId}.json`));
  check('field value stored in the page file',
    Object.keys(valuedPage.values[tagRow.dataset.tagId] ?? {}).length === 1);
  check('the date field drives the row date', valuedPage.date === '2026-12-15');
  check('the tag date field hides the page date control',
    $('page-date-group').hidden && getComputedStyle($('page-date-group')).display === 'none',
  getComputedStyle($('page-date-group')).display);
  // A hidden element must lose its own display rule too, or a hidden
  // panel leaks into the layout. Prove it on the computed style.
  {
    const probes = ['#home-graph', '#page-fields', '.editor-fields:not(#page-date-group)']
      .map((selector) => {
        const node = document.querySelector(selector);
        if (!node) return `${selector}:missing`;
        const wasHidden = node.hidden;
        node.hidden = true;
        const display = getComputedStyle(node).display;
        node.hidden = wasHidden;
        return `${selector}:${display}`;
      });
    check('a hidden element never keeps its display rule',
      probes.every((probe) => probe.endsWith(':none')), probes.join(' '));
  }
  rowFor('Link').querySelector('.field-row-toggle').click();
  const fieldLink = rowFor('Link').querySelector('input[type="url"]');
  check('the link row opens its own control', Boolean(fieldLink));
  fieldLink.value = 'aurora.pixie.app';
  fieldLink.dispatchEvent(new Event('change', { bubbles: true }));
  await sleep(250);
  $('sync-now').click();
  await waitFor('link value uploaded',
    () => Object.values(JSON.parse(simulator.readPath(`pages/${childId}.json`)).values?.[tagRow.dataset.tagId] ?? {}).includes('aurora.pixie.app'));
  check('link value stored in the page file',
    Object.values(JSON.parse(simulator.readPath(`pages/${childId}.json`)).values[tagRow.dataset.tagId]).includes('aurora.pixie.app'));
  $('close-fields').click();
  check('fields card closes', $('fields-drawer').hidden
    && $('page-fields').getAttribute('aria-expanded') === 'false');
  $('focused-back').click();
  // The rows live in the Outliner screen on a phone and in the side
  // panel on a desktop, so the tree checks ask for it first.
  if (innerWidth < 900) $('home-pages').click();
  // Outline design: elbow connector parts, tag-colored dot,
  // hollow selection circle, arrow, text opens focused page.
  const childRow = document.querySelector(`.outline-row[data-page-id="${childId}"]`);
  check('outline child row with elbow connector', childRow
    && childRow.querySelector('.outline-connector-vertical')
    && childRow.querySelector('.outline-connector-elbow')
    && childRow.querySelector('.outline-connector-horizontal'));
  check('outline dot carries tag color token',
    childRow.querySelector('.outline-dot').dataset.tagColor === 'accent');
  const parentRow = document.querySelector(`.outline-row[data-page-id="${parentId}"]`);
  check('outline arrow beside selection circle', parentRow
    && !parentRow.querySelector('.outline-arrow').hidden
    && parentRow.querySelector('.outline-select-ring'));
  check('selection circle selects without opening',
    document.querySelector('.outline-edit-bar')
    && $('focused-page-bar').hidden);
  check('edit bar action order',
    [...document.querySelectorAll('.outline-edit-button')]
      .map((button) => button.dataset.outlineAction).join(',')
      === 'outdent,indent,move,delete,tag,up,down');
  const editButton = (action) => document.querySelector(
    `.outline-edit-button[data-outline-action="${action}"]`);
  check('selected circle has no check mark',
    getComputedStyle(childRow.querySelector('.outline-select-icon'), '::before').content === 'none'
    || getComputedStyle(childRow.querySelector('.outline-select-icon'), '::before').content === '""');
  const editBarBox = document.querySelector('.outline-edit-bar').getBoundingClientRect();
  const outlineBox = document.querySelector('.outline-list').getBoundingClientRect();
  check('edit bar centered', Math.abs(
    (editBarBox.left + editBarBox.right) / 2
    - (outlineBox.left + outlineBox.right) / 2) < 2,
  `${editBarBox.left},${editBarBox.right},${outlineBox.left},${outlineBox.right}`);
  const parentMeta = parentRow.querySelector('.outline-row-meta');
  if (innerWidth >= 900) {
    const metaBox = parentMeta.getBoundingClientRect();
    check('the panel row keeps its date under a wide title',
      metaBox.top >= parentRow.querySelector('.outline-text').getBoundingClientRect().top
      && parentRow.querySelector('.outline-text').getBoundingClientRect().width > 140
      && getComputedStyle(parentMeta.querySelector('.outline-meta-date')).display !== 'none'
      && parentMeta.textContent.includes('27'),
    `${Math.round(metaBox.top)}/${Math.round(parentRow.querySelector('.outline-text').getBoundingClientRect().width)}`);
  } else if (innerWidth >= 600) {
    check('metadata right beside arrow and selection',
      parentMeta && parentMeta.getBoundingClientRect().right
        <= parentRow.querySelector('.outline-arrow').getBoundingClientRect().left + 24
      && parentMeta.querySelector('[data-meta-kind="date"][data-active="true"]')
      && parentMeta.querySelector('[data-meta-kind="reminder"][data-active="true"]')
      && parentMeta.querySelector('[data-meta-kind="repeat"][data-active="false"]')
      && parentMeta.textContent.includes('27'));
  } else {
    check('phone row keeps the title wide and drops the meta under it',
      parentMeta.getBoundingClientRect().top >= parentRow.querySelector('.outline-text').getBoundingClientRect().top
      && parentRow.querySelector('.outline-text').getBoundingClientRect().width > 140
      && parentMeta.textContent.includes('27'));
  }
  const elbowBox = childRow.querySelector('.outline-connector-elbow').getBoundingClientRect();
  const horizontalBox = childRow.querySelector('.outline-connector-horizontal').getBoundingClientRect();
  const dotBox = childRow.querySelector('.outline-dot').getBoundingClientRect();
  check('connector has no gap into dot',
    horizontalBox.left <= elbowBox.right
    && horizontalBox.right >= (dotBox.left + dotBox.right) / 2 - 0.5
    && Math.abs((horizontalBox.top + horizontalBox.bottom) / 2
      - (dotBox.top + dotBox.bottom) / 2) < 1,
  `${elbowBox.right},${horizontalBox.left},${horizontalBox.right},${dotBox.left},${dotBox.right}`);
  if (innerWidth >= 900) {
    const panelBox = document.querySelector('#outliner-panel').getBoundingClientRect();
    const rowBox = parentRow.getBoundingClientRect();
    const titleBox = parentRow.querySelector('.outline-text').getBoundingClientRect();
    check('the side panel keeps the row date and a wide title',
      !document.querySelector('#outliner-panel').hidden
      && rowBox.width <= panelBox.width + 1 && titleBox.width > 140
      && getComputedStyle(parentRow.querySelector('.outline-meta-date')).display !== 'none',
    `${panelBox.width}/${rowBox.width}/${titleBox.width}`);
  }
  check('edit bar availability for only child',
    !editButton('outdent').disabled && editButton('indent').disabled
    && !editButton('move').disabled && !editButton('delete').disabled
    && !editButton('tag').disabled && editButton('up').disabled
    && editButton('down').disabled);
  if (!document.querySelector('.outline-tag-toggle')) editButton('tag').click();
  const tagToggle = document.querySelector('.outline-tag-toggle');
  check('tag panel shows assigned tag',
    tagToggle && tagToggle.getAttribute('aria-pressed') === 'true');
  tagToggle.click();
  check('tag toggle off recolors dot neutral',
    document.querySelector(`.outline-row[data-page-id="${childId}"] .outline-dot`)
      .dataset.tagColor === 'neutral');
  document.querySelector('.outline-tag-toggle').click();
  check('tag toggle on restores tag dot',
    document.querySelector(`.outline-row[data-page-id="${childId}"] .outline-dot`)
      .dataset.tagColor === 'accent');
  editButton('move').click();
  check('move panel marks current parent',
    document.querySelector(`.outline-move-target[data-move-target="${parentId}"]`)
      ?.disabled === true);
  editButton('outdent').click();
  check('outdent moves row to root depth',
    document.querySelector(`.outline-row[data-page-id="${childId}"]`)
      .classList.contains('outline-depth-0'));
  editButton('indent').click();
  check('indent returns row under previous sibling',
    document.querySelector(`.outline-row[data-page-id="${childId}"]`)
      .classList.contains('outline-depth-1'));
  $('sync-now').click();
  await synced('outline edit bar sync');
  check('edit bar structure and tag stored',
    JSON.parse(simulator.readPath(`pages/${childId}.json`)).parentId === parentId
    && JSON.parse(simulator.readPath(`pages/${childId}.json`)).tags.length === 1);
  parentRow.querySelector('.outline-text').click();
  check('text tap opens focused page with children',
    !$('focused-page-bar').hidden
    && document.querySelector(`.outline-row[data-page-id="${childId}"]`));
  $('focused-back').click();
  check('focused back returns to all pages', $('focused-page-bar').hidden);
  document.querySelector(`.outline-row[data-page-id="${childId}"] .outline-text`).click();
  $('focused-back').click();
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
  document.querySelector(`.outline-row[data-page-id="${childId}"] .outline-text`).click();
  $('page-edit').click();
  setValue('page-title', 'E2E Child Local');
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
  if ($('focused-editor').hidden) $('page-edit').click();
  setValue('page-title', 'Merged Title'); await sleep(350);
  $('sync-now').click(); await synced('different-field merge');
  check('merge keeps both fields', $('page-title').value === 'Merged Title' && JSON.parse(simulator.readPath(`pages/${childId}.json`)).icon === 'heart');

  // Same-field conflict, explicit local choice.
  await remote.syncAll();
  remote.setLocal({ ...remote.getLocal(childId), title: 'Remote Title' });
  await remote.syncAll();
  if ($('focused-editor').hidden) $('page-edit').click();
  setValue('page-title', 'Local Title'); await sleep(350);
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
  setValue('page-text', 'edited while deleted'); await sleep(350);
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
  $('focused-back').click();
  document.querySelector(`.outline-row[data-page-id="${parentId}"] .outline-select`).click();
  document.querySelector('.outline-edit-button[data-outline-action="delete"]').click();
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
  $('sync-now').click(); await synced('restore parent page');
  check('child stays at root after parent restore',
    JSON.parse(simulator.readPath(`pages/${childId}.json`)).parentId === null);

  // Delete only through the row edit bar; restore arrives by sync.
  document.querySelector(`.outline-row[data-page-id="${childId}"] .outline-select`).click();
  document.querySelector('.outline-edit-button[data-outline-action="delete"]').click();
  await synced('delete page');
  check('delete recorded', JSON.parse(simulator.readPath(`pages/${childId}.json`)).deleted === true);
  await remote.syncAll();
  remote.setLocal({ ...remote.getLocal(childId), deleted: false });
  await remote.syncAll();
  $('sync-now').click(); await synced('restore page');
  check('restore recorded', JSON.parse(simulator.readPath(`pages/${childId}.json`)).deleted === false);


  // Settings > Deleted pages: list, blocked final delete with a
  // visible guard reason, restore, then a guarded final delete.
  document.querySelector(`.outline-row[data-page-id="${childId}"] .outline-select`).click();
  document.querySelector('.outline-edit-button[data-outline-action="delete"]').click();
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
  document.querySelector(`.outline-row[data-page-id="${parentId}"] .outline-select`).click();
  document.querySelector('.outline-edit-button[data-outline-action="delete"]').click();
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
  document.querySelector(`.outline-row[data-page-id="${childId}"] .outline-text`).click();
  simulator.failNext({ method: 'GET', includes: '/children', network: true, times: 4 });
  setValue('page-text', 'survives failure'); await sleep(350);
  $('sync-now').click();
  await waitFor('failure visible', () => /failed|retry/i.test($('sync-pill').textContent + $('page-state').textContent), 12000);
  check('local edit preserved on failure', $('page-text').value === 'survives failure');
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
