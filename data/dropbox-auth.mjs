// PIXIE data: Dropbox sign-in for the backup mirror.
// OAuth authorization code flow with PKCE (S256), public client, no
// secret. The configured app key is public configuration for the
// owner's scoped App-folder Dropbox app (PIXIE_Sync); it is not a
// credential and grants nothing without the user's OAuth consent.
// Tokens live only in device storage and never sync or log.
export const DROPBOX_CONFIG = Object.freeze({
  clientId: 'cw5d8s8rmti3df0',
  redirectUri: 'https://hshabaka.github.io/PIXIE/dropbox-redirect.html',
  authorizeUrl: 'https://www.dropbox.com/oauth2/authorize',
  tokenUrl: 'https://api.dropbox.com/oauth2/token',
  scopes: Object.freeze([
    'files.metadata.read',
    'files.metadata.write',
    'files.content.read',
    'files.content.write',
  ]),
});

const TOKEN_KEY = 'pixie.dropbox.tokens.v1';
const PENDING_KEY = 'pixie.dropbox.pending.v1';
const EXPIRY_SKEW_MS = 60_000;

export class DropboxAuthError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

function base64Url(bytes) {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}
function defaultStorage(kind) {
  try { return globalThis[kind] ?? null; } catch { return null; }
}

export function createDropboxAuth({
  config = DROPBOX_CONFIG,
  storage = defaultStorage('localStorage'),
  pendingStorage = defaultStorage('sessionStorage'),
  fetchFn = (...args) => globalThis.fetch(...args),
  now = () => Date.now(),
  cryptoObj = globalThis.crypto,
} = {}) {
  const configured = Boolean(config.clientId);
  const readTokens = () => {
    try { return JSON.parse(storage?.getItem(TOKEN_KEY) ?? 'null'); } catch { return null; }
  };
  function requireConfigured() {
    if (!configured) {
      throw new DropboxAuthError(
        'setup-required',
        'Dropbox mirror setup is not finished: register a scoped App-folder Dropbox app, add the PIXIE redirect URI, and provide its public app key.',
      );
    }
    if (!storage || !pendingStorage) {
      throw new DropboxAuthError('storage-unavailable', 'Browser storage is unavailable for Dropbox sign-in.');
    }
  }
  let sessionGeneration = 0;
  const SIGNED_OUT_KEY = 'pixie.dropbox.signed-out.v1';
  const readTombstone = () => {
    try { return storage?.getItem(SIGNED_OUT_KEY) ?? null; } catch { return null; }
  };
  async function tokenRequest(body, generation = sessionGeneration) {
    const tombstoneAtStart = readTombstone();
    requireConfigured();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6_000);
    let response;
    try {
      response = await fetchFn(config.tokenUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams(body).toString(),
        signal: controller.signal,
      });
    } catch (error) {
      clearTimeout(timer);
      if (error?.name === 'AbortError' || controller.signal.aborted) {
        throw new DropboxAuthError('timeout', 'Dropbox sign-in did not answer within 6000 ms.');
      }
      throw new DropboxAuthError('network', `Could not reach Dropbox sign-in: ${error.message}`);
    }
    const payload = await response.json().catch(() => ({}));
    clearTimeout(timer);
    if (!response.ok || !payload.access_token) {
      const code = payload.error ?? `http-${response.status}`;
      if (code === 'invalid_grant') storage.removeItem(TOKEN_KEY);
      throw new DropboxAuthError(code, String(payload.error_description ?? 'Dropbox did not return an access token.').slice(0, 300));
    }
    if (!payload.scope && body.grant_type === 'authorization_code') {
      throw new DropboxAuthError('missing-scope', 'Dropbox did not return its granted scope.');
    }
    if (typeof payload.access_token !== 'string' || !payload.access_token
        || (payload.token_type && String(payload.token_type).toLowerCase() !== 'bearer')
        || !Number.isFinite(Number(payload.expires_in ?? 14400))
        || Number(payload.expires_in ?? 14400) <= 0) {
      throw new DropboxAuthError('malformed-token', 'Dropbox returned a malformed token response.');
    }
    if (payload.scope) {
      const granted = payload.scope.split(/\s+/).filter(Boolean);
      const excess = granted.find((scope) => !config.scopes.includes(scope));
      if (excess) {
        throw new DropboxAuthError('excess-scope',
          `Dropbox granted broader access than PIXIE allows (${excess}). Disconnect and reconnect the scoped app.`);
      }
    }
    if (generation !== sessionGeneration || readTombstone() !== tombstoneAtStart) {
      throw new DropboxAuthError('sign-in-required', 'Disconnected on this device.');
    }
    const previous = readTokens();
    const accountId = typeof payload.account_id === 'string' && payload.account_id
      ? payload.account_id
      : (body.grant_type === 'authorization_code' ? null : previous?.accountId ?? null);
    if (body.grant_type === 'authorization_code' && !accountId) {
      throw new DropboxAuthError('missing-identity',
        'Dropbox did not identify the account, so PIXIE cannot bind the mirror safely. Connect again.');
    }
    const tokens = {
      accessToken: payload.access_token,
      refreshToken: payload.refresh_token ?? previous?.refreshToken ?? null,
      expiresAt: now() + Number(payload.expires_in ?? 14400) * 1000,
      scope: payload.scope ?? previous?.scope ?? '',
      accountId,
    };
    storage.setItem(TOKEN_KEY, JSON.stringify(tokens));
    try { storage.removeItem(SIGNED_OUT_KEY); } catch { /* ignore */ }
    return tokens;
  }
  async function beginSignIn() {
    requireConfigured();
    const verifier = base64Url(cryptoObj.getRandomValues(new Uint8Array(48)));
    const digest = await cryptoObj.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
    const challenge = base64Url(new Uint8Array(digest));
    const state = base64Url(cryptoObj.getRandomValues(new Uint8Array(24)));
    pendingStorage.setItem(PENDING_KEY, JSON.stringify({ state, verifier, createdAt: now() }));
    const params = new URLSearchParams({
      client_id: config.clientId,
      response_type: 'code',
      redirect_uri: config.redirectUri,
      token_access_type: 'offline',
      scope: config.scopes.join(' '),
      state,
      code_challenge: challenge,
      code_challenge_method: 'S256',
    });
    return `${config.authorizeUrl}?${params}`;
  }
  async function handleRedirect(inputUrl) {
    requireConfigured();
    const url = new URL(inputUrl);
    const code = url.searchParams.get('code');
    const state = url.searchParams.get('state');
    let pending = null;
    try { pending = JSON.parse(pendingStorage.getItem(PENDING_KEY) ?? 'null'); } catch { pending = null; }
    if (!pending || pending.state !== state
      || !Number.isFinite(pending.createdAt) || now() - pending.createdAt > 600_000
      || pending.createdAt - now() > 60_000) {
      pendingStorage.removeItem(PENDING_KEY);
      throw new DropboxAuthError('state-mismatch', 'Dropbox sign-in state did not match. Start again from PIXIE.');
    }
    if (url.searchParams.get('error')) {
      pendingStorage.removeItem(PENDING_KEY);
      throw new DropboxAuthError('provider-error', 'Dropbox connection did not complete. Start again from PIXIE.');
    }
    if (!code) {
      pendingStorage.removeItem(PENDING_KEY);
      throw new DropboxAuthError('missing-code', 'Dropbox returned without an authorization code. Start again.');
    }
    pendingStorage.removeItem(PENDING_KEY);
    await tokenRequest({
      client_id: config.clientId,
      grant_type: 'authorization_code',
      code,
      redirect_uri: config.redirectUri,
      code_verifier: pending.verifier,
    });
    return { signedIn: true };
  }
  async function getAccessToken(forceRefresh = false) {
    requireConfigured();
    const tokens = readTokens();
    if (!tokens?.accessToken && !tokens?.refreshToken) {
      throw new DropboxAuthError('sign-in-required', 'Connect Dropbox first.');
    }
    if (!forceRefresh && tokens.accessToken && tokens.expiresAt - EXPIRY_SKEW_MS > now()) return tokens.accessToken;
    if (!tokens.refreshToken) {
      storage.removeItem(TOKEN_KEY);
      throw new DropboxAuthError('sign-in-required', 'Dropbox session expired. Connect Dropbox again.');
    }
    const refreshed = await tokenRequest({
      client_id: config.clientId,
      grant_type: 'refresh_token',
      refresh_token: tokens.refreshToken,
    });
    return refreshed.accessToken;
  }
  return {
    configured,
    beginSignIn,
    handleRedirect,
    getAccessToken,
    isSignedIn: () => configured && Boolean(readTokens()?.accessToken || readTokens()?.refreshToken),
    accountId: () => readTokens()?.accountId ?? null,
    // Sessions stored before account binding have no identity;
    // ask Dropbox who this token belongs to before any mirror.
    async verifyAccountId() {
      const known = readTokens()?.accountId ?? null;
      if (known) return known;
      const accessToken = await getAccessToken();
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 6_000);
      let response;
      try {
        response = await fetchFn('https://api.dropboxapi.com/2/users/get_current_account', {
          method: 'POST',
          headers: { Authorization: `Bearer ${accessToken}` },
          signal: controller.signal,
        });
      } catch (error) {
        throw new DropboxAuthError('network', `Could not identify the Dropbox account: ${error.message}`);
      } finally { clearTimeout(timer); }
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || typeof payload.account_id !== 'string' || !payload.account_id) {
        throw new DropboxAuthError('missing-identity',
          'Dropbox did not identify the account, so the mirror stays paused. Connect again.');
      }
      const tokens = readTokens();
      if (tokens) storage.setItem(TOKEN_KEY, JSON.stringify({ ...tokens, accountId: payload.account_id }));
      return payload.account_id;
    },
    signOut: () => {
      sessionGeneration += 1;
      storage?.removeItem(TOKEN_KEY);
      try { storage?.setItem(SIGNED_OUT_KEY, String(now())); } catch { /* ignore */ }
      pendingStorage?.removeItem(PENDING_KEY);
    },
  };
}
