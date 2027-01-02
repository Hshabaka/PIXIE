// PIXIE tests: capture harness. Boots the real app over the local Graph
// simulator with a seeded library (two folders, pages, hashtags and tasks)
// and exposes the three view switches the capture tool drives before a
// shot. Nothing here is production code; it exists so the screenshots show
// the same UI a person gets.
import { createGraphClient } from '../../data/graph-client.mjs';
import { createOneDriveStore } from '../../data/onedrive-store.mjs';
import { createSyncSession, createUiDependencies } from '../../app/registry.mjs';
import { initApp } from '../../ui/app.mjs';
import { createGraphSimulator } from '../simulator/graph-simulator.mjs';
import { createTag, serializeTag, tagPath } from '../../core/tag.mjs';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const TAGS = [
  { id: 'tag-pixie', name: 'pixie', color: 'accent', task: false },
  { id: 'tag-design', name: 'design', color: 'rose', task: false },
  { id: 'tag-release', name: 'release', color: 'green', task: true },
  { id: 'tag-sync', name: 'sync', color: 'amber', task: true },
  { id: 'tag-deutsch', name: 'deutsch', color: 'blue', task: false },
  { id: 'tag-reading', name: 'reading', color: 'teal', task: false },
];
const HOUR = 3_600_000;
const ago = (hours) => new Date(Date.now() - hours * HOUR).toISOString();
const FOLDERS = [
  { id: 'page-inbox', title: 'Inbox', icon: 'mail', order: 1, editedAt: ago(30) },
  { id: 'page-projects', title: 'Projects', icon: 'book', order: 2, editedAt: ago(2) },
  { id: 'page-release', title: 'Release 0.6.90', parentId: 'page-projects', icon: 'book', order: 1, editedAt: ago(4) },
  { id: 'page-deutsch', title: 'Deutsch Site', icon: 'book', order: 3, editedAt: ago(50) },
  { id: 'page-ultima', title: 'Ultima', icon: 'book', order: 4, editedAt: ago(70) },
  { id: 'page-reading', title: 'Reading', icon: 'book', order: 5, editedAt: ago(90) },
  { id: 'page-personal', title: 'Personal', icon: 'user', order: 6, editedAt: ago(120) },
];
const LOOSE = [];
const PAGES = [
  { id: 'page-rollout', title: 'PIXIE 0.6.90 rollout', parentId: 'page-inbox', icon: 'book', order: 1, tags: ['tag-pixie', 'tag-release'], editedAt: ago(2) },
  { id: 'page-shell', title: 'Shell direction: compact', parentId: 'page-inbox', icon: 'idea', order: 2, tags: ['tag-pixie', 'tag-design'], editedAt: ago(20) },
  { id: 'page-icons', title: 'Icon set for pages', parentId: 'page-inbox', icon: 'star', order: 3, tags: ['tag-design', 'tag-release'], editedAt: ago(48) },
  { id: 'page-deutsch-flow', title: 'Deutsch Site upload flow', parentId: 'page-deutsch', icon: 'book', order: 1, tags: ['tag-deutsch', 'tag-pixie'], editedAt: ago(72) },
  { id: 'page-queue', title: 'Reading queue', parentId: 'page-reading', icon: 'book', order: 1, tags: ['tag-reading', 'tag-pixie'], editedAt: ago(80) },
  { id: 'page-sync-notes', title: 'Sync notes for Ultima', parentId: 'page-ultima', icon: 'book', order: 1, tags: ['tag-sync'], editedAt: ago(96) },
  { id: 'page-personal-notes', title: 'Personal notes', parentId: 'page-personal', icon: 'heart', order: 1, tags: ['tag-design'], editedAt: ago(110) },
  { id: 'page-release-page', title: 'Ship 0.6.91 navigation', parentId: 'page-release', icon: 'check', order: 1, tags: ['tag-release', 'tag-pixie'], editedAt: ago(3) },
];

async function run() {
  localStorage.clear();
  sessionStorage.clear();
  const simulator = createGraphSimulator();
  const auth = {
    getAccessToken: async () => 'simulator-token',
    accountId: () => 'sim:u1',
    verifyAccountId: async () => 'sim:u1',
    signOut: () => {},
  };
  const makeStore = () => createOneDriveStore({
    graph: createGraphClient({ auth, fetchFn: simulator.fetchFn, sleep: async () => {} }),
    fetchFn: simulator.fetchFn,
    sleep: async () => {},
    storage: null,
  });
  const store = makeStore();
  await store.ensureLayout();
  for (const tag of TAGS) {
    simulator.seed(tagPath(tag.id), serializeTag(createTag(tag)));
  }
  const remote = createSyncSession({
    store: makeStore(), deviceId: 'device-capture', deviceName: () => 'Laptop',
  });
  for (const folder of FOLDERS) {
    remote.createLocalPage({ ...folder, lines: [folder.title] });
  }
  for (const page of LOOSE) {
    remote.createLocalPage({ ...page, lines: [page.title] });
  }
  for (const page of PAGES) {
    remote.createLocalPage({ ...page, lines: [page.title] });
  }
  await remote.syncAll();
  const app = initApp({
    store,
    isSignedIn: () => true,
    describe: (error) => `${error.code ?? 'error'} ${error.message}`,
    auth,
    deps: createUiDependencies({ store, auth }),
  });
  const started = Date.now();
  while (Date.now() - started < 20000) {
    if (document.documentElement.dataset.sync === 'synced') break;
    await sleep(50);
  }
  const el = (id) => document.getElementById(id);
  const wide = () => window.matchMedia('(min-width: 56.25rem)').matches;
  // The shell has no chrome button: the list title opens the drawer on a
  // phone, and on a wide screen the column is open already.
  const openSidebar = () => {
    if (el('sidebar').hidden) el('open-nav').click();
  };
  const closeSidebar = () => {
    if (!el('sidebar').hidden) el('open-nav').click();
  };
  window.__capture = {
    home() {
      if (!wide()) closeSidebar();
      document.querySelector('.sb-row[data-scope="home"]')?.click();
    },
    hashtag(id) {
      openSidebar();
      document.querySelector(`.sb-row[data-scope="${id}"]`)?.click();
    },
    // 0.6.93 states: the Settings popup, the folded rail and an opened page.
    settings(section = 'account') {
      openSidebar();
      document.querySelector('.sb-user')?.click();
      document.querySelector(`#settings-tab-${section}`)?.click();
    },
    themeDrop(which = 'accent') {
      document.querySelector('.sb-user')?.click();
      document.querySelector('#settings-tab-theme')?.click();
      document.querySelector(`#theme-${which}-picker-button`)?.click();
    },
    folded() {
      openSidebar();
      document.querySelector('.sb-icon[aria-label="Collapse the sidebar"]')?.click();
    },
    page(id) {
      openSidebar();
      if (document.querySelector('#sidebar')?.classList.contains('is-folded')) {
        document.querySelector('.sb-icon[aria-label="Collapse the sidebar"]')?.click();
      }
      const row = document.querySelector(`.sb-tree .sb-row[data-scope="${id}"]`)
        ?? document.querySelector('.home-line');
      row?.click();
    },
    // The sidebar row menus and the drag marks, so the proof captures show
    // the real controls rather than a drawing of them.
    menu(scopeId) {
      openSidebar();
      document.querySelector('.sb-dots[aria-expanded="true"]')?.click();
      const row = document.querySelector(`.sb-tree .sb-row[data-scope="${scopeId}"]`);
      const dots = row?.parentElement.querySelector('.sb-dots');
      if (dots && dots.getAttribute('aria-expanded') !== 'true') dots.click();
    },
    async drag(fromId, toScope) {
      openSidebar();
      document.querySelector('.sb-dots[aria-expanded="true"]')?.click();
      const row = document.querySelector(`.sb-tree .sb-row[data-scope="${fromId}"]`);
      const target = document.querySelector(`.sb-tree .sb-row[data-scope="${toScope}"]`);
      if (!row || !target) return;
      const from = row.getBoundingClientRect();
      const to = target.getBoundingClientRect();
      const point = (x, y) => ({
        clientX: x, clientY: y, bubbles: true, cancelable: true,
        pointerId: 1, pointerType: 'mouse', button: 0, isPrimary: true,
      });
      row.dispatchEvent(new PointerEvent('pointerdown', point(from.left + 24, from.top + from.height / 2)));
      await sleep(470);
      window.dispatchEvent(new PointerEvent('pointermove', point(to.left + 24, to.top + 6)));
      await sleep(80);
    },
    mobileDrawer() {
      document.querySelector('.bottom-tab[data-mode="hashtags"]')?.click();
      openSidebar();
    },
    app,
  };
  await sleep(300);
  document.documentElement.dataset.capture = 'ready';
}

await run();
