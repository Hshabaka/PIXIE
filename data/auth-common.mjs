// PIXIE data/auth-common: shared OAuth/PKCE primitives.
// Base64url, browser-storage lookup, and the persisted monotonic
// session epoch both providers use so a stale renewal can never
// resurrect or relabel a newer session. Provider rules stay in
// microsoft-auth.mjs and dropbox-auth.mjs.

export function base64Url(bytes) {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}

export function defaultStorage(kind) {
  try { return globalThis[kind] ?? null; } catch { return null; }
}

export function createSessionEpoch(storage, key) {
  const readEpoch = () => {
    try {
      const value = Number(storage?.getItem(key));
      return Number.isSafeInteger(value) && value > 0 ? value : 0;
    } catch { return 0; }
  };
  const bumpEpoch = () => {
    const next = readEpoch() + 1;
    try { storage?.setItem(key, String(next)); } catch { /* account binding still guards */ }
    return next;
  };
  return { readEpoch, bumpEpoch };
}
