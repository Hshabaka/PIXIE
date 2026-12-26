// PIXIE service worker: offline app shell only.
// Private OneDrive/Dropbox data, auth responses, and API calls are
// never cached here. Page data lives in local app state and in the
// user's OneDrive app folder, not in Cache Storage.
const CACHE = 'pixie-shell-v0.6.7';
const SHELL = [
  './',
  './index.html',
  './auth-redirect.html',
  './dropbox-redirect.html',
  './manifest.webmanifest',
  './assets/pixie-icon.svg',
  './theme/pixie-theme.css',
  './ui/sign-in.mjs',
  './ui/app.mjs',
  './ui/redirect.mjs',
  './ui/dropbox-redirect.mjs',
  './features/app-version.mjs',
  './features/pages/page-library.mjs',
  './features/pages/sync-session.mjs', './features/pages/sync-status.mjs',
  './features/pages/sync-history.mjs', './features/pages/conflict-summary.mjs',
  './features/pages/operation-lock.mjs',
  './features/settings/settings-model.mjs',
  './features/tags/tag-session.mjs',
  './core/page.mjs',
  './core/page-tree.mjs',
  './core/tag.mjs',
  './core/merge.mjs',
  './core/deletion-log.mjs',
  './core/lifecycle.mjs',
  './core/sync-engine.mjs',
  './core/mirror.mjs',
  './data/provider-contract.mjs',
  './data/microsoft-auth.mjs',
  './data/graph-client.mjs',
  './data/onedrive-store.mjs',
  './data/dropbox-auth.mjs',
  './data/dropbox-store.mjs',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (url.search.includes('code=') || url.search.includes('state=')) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const cached = await cache.match(event.request, { ignoreSearch: true });
    const network = fetch(event.request).then((response) => {
      if (response.ok) cache.put(event.request, response.clone());
      return response;
    }).catch(() => cached);
    return cached ?? network;
  })());
});
