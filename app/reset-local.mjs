// PIXIE app/reset-local: clears this device's PIXIE data and nothing else.
// The origin is shared with other apps, so every deletion is scoped: keys that
// start with `pixie.`, caches that start with `pixie-shell-`, and only the
// service worker whose scope contains this page. It runs only when the address
// carries `?reset=pixie`, shows what it will delete, and waits for a press.
const RESET_PARAM = 'reset';
const RESET_VALUE = 'pixie';
const KEY_PREFIX = 'pixie.';
const CACHE_PREFIX = 'pixie-shell-';

export function isResetRequest(search) {
  return new URLSearchParams(search ?? '').get(RESET_PARAM) === RESET_VALUE;
}

export function ownsKey(key) {
  return typeof key === 'string' && key.startsWith(KEY_PREFIX);
}

export function ownsCache(name) {
  return typeof name === 'string' && name.startsWith(CACHE_PREFIX);
}

// The worker that serves this page, not every worker on the origin: a scope is
// a path prefix, so the page's own path has to start with it.
export function ownsScope(scopePath, pagePath) {
  if (typeof scopePath !== 'string' || typeof pagePath !== 'string') return false;
  return scopePath.length > 0 && pagePath.startsWith(scopePath);
}

export async function clearPixieLocalData({
  localStorage, sessionStorage, caches, serviceWorker, pagePath,
}) {
  const keys = Object.keys(localStorage).filter(ownsKey);
  keys.forEach((key) => localStorage.removeItem(key));
  const session = Object.keys(sessionStorage).filter(ownsKey);
  session.forEach((key) => sessionStorage.removeItem(key));
  const cachesGone = (await caches.keys()).filter(ownsCache);
  await Promise.all(cachesGone.map((name) => caches.delete(name)));
  const swGone = [];
  for (const registration of await serviceWorker.getRegistrations()) {
    const scopePath = new URL(registration.scope).pathname;
    if (ownsScope(scopePath, pagePath)) {
      await registration.unregister();
      swGone.push(scopePath);
    }
  }
  return { keys, session, cachesGone, swGone };
}

// The panel is static markup in the page; this only reveals it and wires the
// one press, so nothing else runs on a reset visit: no store, no sync, no
// render, and no request before the person confirms.
export function installResetIfRequested() {
  if (!isResetRequest(location.search)) return false;
  const panel = document.getElementById('reset-panel');
  const main = document.querySelector('main');
  const confirm = document.getElementById('reset-confirm');
  const status = document.getElementById('reset-status');
  if (!panel || !confirm) return false;
  if (main) main.hidden = true;
  panel.hidden = false;
  confirm.disabled = false;
  confirm.addEventListener('click', async () => {
    confirm.disabled = true;
    status.textContent = 'Clearing…';
    try {
      const done = await clearPixieLocalData({
        localStorage: window.localStorage,
        sessionStorage: window.sessionStorage,
        caches: window.caches,
        serviceWorker: navigator.serviceWorker,
        pagePath: location.pathname,
      });
      status.textContent = `Cleared ${done.keys.length} keys, ${done.cachesGone.length} `
        + `offline copies and ${done.swGone.length} worker. Reload to start clean.`;
    } catch (error) {
      confirm.disabled = false;
      status.textContent = `Could not clear: ${error?.message ?? String(error)}`;
    }
  });
  return true;
}
