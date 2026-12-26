// PIXIE data: Microsoft sign-in for the OneDrive app folder.
// Authorization code flow with PKCE (S256), public client, no secret.
// Least privilege: Files.ReadWrite.AppFolder plus offline_access so
// the session renews without daily sign-in. Returned scopes are
// checked as a superset: Microsoft may return extra previously
// granted scopes (for example User.Read, openid, profile), and
// rejecting those breaks sign-in, so extras are ignored. Tokens
// live only in the injected storage on this device, never sync,
// and are never logged or shown.
export const MICROSOFT_CONFIG = Object.freeze({
  clientId: 'b80306f2-f224-4cec-8702-f989d0568726',
  redirectUri: 'https://hshabaka.github.io/PIXIE/auth-redirect.html',
  authority: 'https://login.microsoftonline.com/consumers/oauth2/v2.0',
  scopes: Object.freeze([
    'openid',
    'profile',
    'offline_access',
    'https://graph.microsoft.com/Files.ReadWrite.AppFolder',
  ]),
  requiredScope: 'Files.ReadWrite.AppFolder',
});

const TOKEN_KEY = 'pixie.microsoft.tokens.v1';
const PENDING_KEY = 'pixie.microsoft.pending.v1';
const EXPIRY_SKEW_MS = 60_000;

export class AuthError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

function base64Url(bytes) {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}

function defaultStorage(kind) {
  try { return globalThis[kind] ?? null; } catch { return null; }
}

export function createMicrosoftAuth({
  config = MICROSOFT_CONFIG,
  storage = defaultStorage('localStorage'),
  pendingStorage = defaultStorage('sessionStorage'),
  fetchFn = (...args) => globalThis.fetch(...args),
  now = () => Date.now(),
  cryptoObj = globalThis.crypto,
} = {}) {
  if (!storage || !pendingStorage) throw new AuthError('storage-unavailable', 'Browser storage is unavailable for sign-in.');
  let refreshInFlight = null;

  const readTokens = () => {
    try { return JSON.parse(storage.getItem(TOKEN_KEY) ?? 'null'); } catch { return null; }
  };
  const saveTokens = (tokens) => storage.setItem(TOKEN_KEY, JSON.stringify(tokens));
  const clearTokens = () => storage.removeItem(TOKEN_KEY);

  function assertRequiredScope(scopeText) {
    if (!scopeText) return; // Microsoft may omit scope; Graph enforces access.
    const granted = new Set(scopeText.split(/\s+/).map((s) => s.split('/').pop()));
    if (!granted.has(config.requiredScope)) {
      throw new AuthError('missing-scope', `Sign-in did not grant ${config.requiredScope}. Granted: ${scopeText}`);
    }
  }

  async function tokenRequest(body) {
    let response;
    try {
      response = await fetchFn(`${config.authority}/token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams(body).toString(),
      });
    } catch (error) {
      throw new AuthError('network', `Could not reach Microsoft sign-in: ${error.message}`);
    }
    const payload = await response.json().catch(() => ({}));
    if (!response.ok || !payload.access_token) {
      const code = payload.error ?? `http-${response.status}`;
      const detail = String(payload.error_description ?? 'Microsoft did not return an access token.').slice(0, 300);
      if (code === 'invalid_grant') clearTokens();
      throw new AuthError(code, detail);
    }
    assertRequiredScope(payload.scope);
    const previous = readTokens();
    const tokens = {
      accessToken: payload.access_token,
      refreshToken: payload.refresh_token ?? previous?.refreshToken ?? null,
      expiresAt: now() + Number(payload.expires_in ?? 3600) * 1000,
      scope: payload.scope ?? previous?.scope ?? '',
    };
    saveTokens(tokens);
    return tokens;
  }

  async function beginSignIn() {
    const verifier = base64Url(cryptoObj.getRandomValues(new Uint8Array(48)));
    const digest = await cryptoObj.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
    const challenge = base64Url(new Uint8Array(digest));
    const state = base64Url(cryptoObj.getRandomValues(new Uint8Array(24)));
    pendingStorage.setItem(PENDING_KEY, JSON.stringify({ state, verifier, createdAt: now() }));
    const params = new URLSearchParams({
      client_id: config.clientId,
      response_type: 'code',
      redirect_uri: config.redirectUri,
      response_mode: 'query',
      scope: config.scopes.join(' '),
      state,
      code_challenge: challenge,
      code_challenge_method: 'S256',
      prompt: 'select_account',
    });
    return `${config.authority}/authorize?${params}`;
  }

  async function handleRedirect(inputUrl) {
    const url = new URL(inputUrl);
    const error = url.searchParams.get('error');
    if (error) {
      pendingStorage.removeItem(PENDING_KEY);
      const detail = String(url.searchParams.get('error_description') ?? error).slice(0, 300);
      throw new AuthError(error, detail);
    }
    const code = url.searchParams.get('code');
    const state = url.searchParams.get('state');
    let pending = null;
    try { pending = JSON.parse(pendingStorage.getItem(PENDING_KEY) ?? 'null'); } catch { pending = null; }
    if (!code) throw new AuthError('missing-code', 'Microsoft returned without an authorization code. Start sign-in again.');
    if (!pending || pending.state !== state) {
      throw new AuthError('state-mismatch', 'Sign-in state did not match. Start sign-in again from PIXIE.');
    }
    // Codes are single-use and short-lived: burn the attempt before
    // exchanging so a failed exchange is never resubmitted.
    pendingStorage.removeItem(PENDING_KEY);
    await tokenRequest({
      client_id: config.clientId,
      grant_type: 'authorization_code',
      code,
      redirect_uri: config.redirectUri,
      code_verifier: pending.verifier,
      scope: config.scopes.join(' '),
    });
    return { signedIn: true };
  }

  async function getAccessToken(forceRefresh = false) {
    const tokens = readTokens();
    if (!tokens?.accessToken && !tokens?.refreshToken) {
      throw new AuthError('sign-in-required', 'Sign in with Microsoft first.');
    }
    if (!forceRefresh && tokens.accessToken && tokens.expiresAt - EXPIRY_SKEW_MS > now()) {
      return tokens.accessToken;
    }
    if (!tokens.refreshToken) {
      clearTokens();
      throw new AuthError('sign-in-required', 'Microsoft session expired. Sign in again.');
    }
    refreshInFlight ??= tokenRequest({
      client_id: config.clientId,
      grant_type: 'refresh_token',
      refresh_token: tokens.refreshToken,
      scope: config.scopes.join(' '),
    }).finally(() => { refreshInFlight = null; });
    const refreshed = await refreshInFlight;
    return refreshed.accessToken;
  }

  return {
    beginSignIn,
    handleRedirect,
    getAccessToken,
    isSignedIn: () => Boolean(readTokens()?.accessToken || readTokens()?.refreshToken),
    signOut: () => { clearTokens(); pendingStorage.removeItem(PENDING_KEY); },
  };
}
