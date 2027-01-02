// PIXIE features/device/clear-local-data: deletes this device's PIXIE data and
// nothing else. The origin is shared with other apps, so every deletion is
// scoped: keys starting `pixie.`, caches starting `pixie-shell-`, and only the
// worker whose scope contains the page.
const KEY_PREFIX = 'pixie.';
const CACHE_PREFIX = 'pixie-shell-';

export function ownsKey(key) {
  return typeof key === 'string' && key.startsWith(KEY_PREFIX);
}

export function ownsCache(name) {
  return typeof name === 'string' && name.startsWith(CACHE_PREFIX);
}

// A scope is a path prefix, so the page's own path has to start with it.
export function ownsScope(scopePath, pagePath) {
  if (typeof scopePath !== 'string' || typeof pagePath !== 'string') return false;
  return scopePath.length > 0 && pagePath.startsWith(scopePath);
}

// Defaults resolve the device stores here, in the feature that
// owns the erase, so UI never hands raw storage across the layer
// boundary. Tests inject fakes for every part.
export async function clearPixieLocalData({
  localStorage = globalThis.localStorage,
  sessionStorage = globalThis.sessionStorage,
  caches = globalThis.caches,
  serviceWorker = globalThis.navigator?.serviceWorker,
  pagePath = globalThis.location?.pathname ?? '/',
} = {}) {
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
