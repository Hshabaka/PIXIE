// PIXIE data/oauth/token-store: where an OAuth session's tokens live, and when they are still fresh enough to use.
// Extracted from auth-common.mjs. Storage, the key and the clock are passed
// in, so the store has no other knowledge of the session.
export function createTokenStore({ storage, tokenKey, now }) {
  const readTokens = () => {
    try { return JSON.parse(storage?.getItem(tokenKey) ?? 'null'); } catch { return null; }
  };
  const saveTokens = (tokens) => storage.setItem(tokenKey, JSON.stringify(tokens));
  const clearTokens = () => storage?.removeItem(tokenKey);
  const freshEnough = (tokens, withinMs) => Boolean(
    tokens?.accessToken && tokens.expiresAt - withinMs > now(),
  );
  const msUntilRefresh = (tokens, leadMs) => {
    if (!tokens?.accessToken || !Number.isFinite(tokens.expiresAt)) return null;
    return Math.max(0, tokens.expiresAt - leadMs - now());
  };
  return { readTokens, saveTokens, clearTokens, freshEnough, msUntilRefresh };
}
