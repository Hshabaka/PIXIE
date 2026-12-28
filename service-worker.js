// PIXIE service worker: offline app shell only.
// Private OneDrive/Dropbox data, auth responses, and API calls are
// never cached here. Page data lives in local app state and in the
// user's OneDrive app folder, not in Cache Storage.
const CACHE = 'pixie-shell-v0.6.64';
const SHELL = [
  './',
  './index.html',
  './auth-redirect.html',
  './dropbox-redirect.html',
  './manifest.webmanifest',
  './assets/pixie-icon.svg',
  './theme/pixie-theme.css',
  './app/sign-in.mjs', './app/frame-guard.mjs',
  './app/auth-warmup.mjs', './app/connection-actions.mjs',
  './app/registry.mjs',
  './ui/app.mjs',
  './ui/app/persistence.mjs', './ui/app/status.mjs', './ui/app/settings-render.mjs', './ui/app/home-render.mjs', './ui/app/sync-operations.mjs', './ui/app/sync/scheduling.mjs', './ui/app/sync/outline.mjs', './ui/app/sync/mirror.mjs', './ui/app/sync/run.mjs', './ui/app/sync/events.mjs', './ui/app/settings-actions.mjs', './ui/app/settings-device-actions.mjs', './ui/app/settings-deleted-actions.mjs', './ui/app/settings-automation-actions.mjs', './ui/app/settings-advanced-actions.mjs', './ui/app/settings-tags-render.mjs', './ui/app/tag-actions.mjs', './ui/app/settings-events.mjs', './ui/app/quarantine.mjs', './ui/app/update.mjs', './ui/app/external-state.mjs',
  './ui/app/tags-screen-actions.mjs', './ui/app/fields-drawer-actions.mjs',
  './ui/app/graph-actions.mjs', './ui/graph/graph-view.mjs',
  './core/page-title.mjs', './core/tag-color.mjs',
  './features/graph/graph-edges.mjs', './features/graph/graph-forces.mjs',
  './ui/graph/graph-canvas.mjs', './ui/graph/graph-colors.mjs', './ui/graph/graph-draw.mjs',
  './ui/graph/graph-hit.mjs', './ui/graph/graph-isolate.mjs', './ui/graph/graph-keys.mjs',
  './ui/graph/graph-loop.mjs', './ui/graph/graph-snapshot.mjs',
  './ui/graph/graph-input.mjs', './ui/graph/graph-surface.mjs',
  './features/graph/graph-sim.mjs', './features/graph/graph-isolation.mjs',
  './features/graph/graph-fit.mjs', './features/graph/graph-root.mjs',
  './features/graph/graph-tap.mjs', './features/graph/graph-size.mjs',
  './features/graph/graph-isolate-control.mjs',
  './features/pages/child-page.mjs',
  './ui/outline/home-outline.mjs', './ui/outline/outline-row.mjs',
  './ui/outline/connector.mjs', './ui/outline/row-dot.mjs',
  './ui/outline/row-arrow.mjs', './ui/outline/selection-circle.mjs',
  './ui/icons.mjs', './ui/tags/tags-screen.mjs', './ui/tags/tag-detail.mjs',
  './ui/tags/tag-field-editor.mjs', './ui/tags/tag-visuals.mjs', './ui/tags/field-types.mjs',
  './ui/page/fields-drawer.mjs',
  './ui/page/field-row.mjs',
  './ui/page/page-view.mjs',
  './ui/page/page-children.mjs',
  './ui/app/page-view-actions.mjs', './ui/page/field-controls.mjs', './ui/outline/row-tag.mjs', './ui/outline/row-meta.mjs', './ui/outline/edit-bar.mjs',
  './features/pages/outline-model.mjs', './features/pages/outline-actions.mjs',
  './features/pages/deleted-pages-model.mjs', './ui/settings/deleted-pages.mjs',
  './app/redirect.mjs',
  './app/dropbox-redirect.mjs',
  './features/account/account-binding.mjs',
  './app/app-version.mjs',
  './features/pages/page-library.mjs', './features/pages/field-values.mjs',
  './features/pages/sync-session.mjs', './features/pages/sync-status.mjs',
  './features/pages/sync/metrics.mjs', './features/pages/sync/session-state.mjs',
  './features/pages/sync/relations.mjs', './features/pages/sync/background.mjs',
  './features/pages/sync/presence-guard.mjs', './features/pages/sync/version-guard.mjs',
  './features/pages/sync/transitions.mjs',
  './features/pages/sync/push-guards.mjs', './features/pages/sync/push-review.mjs',
  './features/pages/sync/push-write.mjs',
  './features/pages/sync/pull.mjs', './features/pages/sync/pull-pending.mjs',
  './features/pages/sync/pull-watermark.mjs', './features/pages/sync/pull-ack.mjs',
  './features/pages/sync/push.mjs',
  './features/pages/sync/operations.mjs', './features/pages/sync/maintenance.mjs',
  './features/pages/sync-history.mjs', './features/pages/conflict-summary.mjs',
  './features/pages/operation-lock.mjs',
  './features/settings/settings-model.mjs',
  './features/settings/automation-controller.mjs',
  './features/local-state/local-state.mjs',
  './features/tags/tag-session.mjs', './features/tags/session/fields.mjs', './features/tags/tag-options.mjs', './features/tags/session/state.mjs', './features/tags/session/refresh.mjs', './features/tags/session/write.mjs', './features/tags/session/delete.mjs', './features/tags/session/api.mjs',
  './core/schema-registry.mjs',
  './core/page.mjs', './core/field-value.mjs', './core/page-values.mjs', './core/bounded-map.mjs', './core/visual-tokens.mjs',
  './core/page-tree.mjs',
  './core/tag.mjs', './core/tag-field.mjs', './core/field-merge.mjs',
  './core/merge.mjs', './core/version-fence.mjs',
  './core/deletion-log.mjs',
  './core/lifecycle.mjs',
  './core/lifecycle/records.mjs', './core/lifecycle/cache-io.mjs',
  './core/lifecycle/presence.mjs', './core/lifecycle/watermark.mjs',
  './core/lifecycle/operations.mjs', './core/lifecycle/snapshots-read.mjs',
  './core/lifecycle/snapshot-create.mjs', './core/lifecycle/retention.mjs',
  './core/lifecycle/cleanup.mjs', './core/lifecycle/cleanup-evidence.mjs',
  './core/lifecycle/cleanup-markers.mjs', './core/lifecycle/cleanup-removals.mjs',
  './core/lifecycle/seeds.mjs',
  './core/sync-engine.mjs', './core/sync/state.mjs', './core/sync/pull.mjs', './core/sync/push.mjs', './core/sync/api.mjs',
  './core/mirror.mjs',
  './data/provider-contract.mjs',
  './data/auth-common.mjs', './data/microsoft-auth.mjs',
  './data/graph-client.mjs',
  './data/onedrive-store.mjs',
  './data/onedrive/paths.mjs', './data/onedrive/layout.mjs',
  './data/onedrive/read.mjs', './data/onedrive/upload.mjs',
  './data/onedrive/write-small.mjs', './data/onedrive/write.mjs',
  './data/onedrive/remove.mjs',
  './data/dropbox-auth.mjs',
  './data/dropbox-store.mjs', './data/update-client.mjs',
];

self.addEventListener('install', (event) => {
  // Bypass the HTTP cache so one version's shell is installed
  // atomically instead of mixing old and new modules.
  // No skipWaiting on install: activation is explicit-only via
  // Check for updates (SKIP_WAITING message below). A first-ever
  // install has no controller and activates on its own.
  event.waitUntil(caches.open(CACHE)
    .then((cache) => cache.addAll(SHELL.map((path) => new Request(path, { cache: 'reload' })))));
});
self.addEventListener('message', (event) => {
  if (event.data?.type === 'SKIP_WAITING'
    && event.source?.url?.startsWith(self.registration.scope)) {
    void self.skipWaiting();
  }
});
self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys
      .filter((key) => key.startsWith('pixie-shell-') && key !== CACHE)
      .map((key) => caches.delete(key))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  // Explicit update checks must reach the deployment, never this
  // shell cache, so a lagging server is reported honestly.
  if (url.searchParams.has('pixie-update-check')) return;
  if (event.request.method !== 'GET' || url.origin !== self.location.origin) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const cached = await cache.match(event.request, { ignoreSearch: true });
    if (cached) return cached;
    if (event.request.mode === 'navigate') {
      const shell = await cache.match('./index.html');
      if (shell) return shell;
    }
    // Cache miss goes to network without writing into this
    // version's cache: background writes previously mixed a
    // newer module into an older shell (blank conflict versions,
    // missing Settings tabs). Updates arrive as a whole new
    // versioned shell via install + activation.
    return fetch(event.request);
  })());
});
