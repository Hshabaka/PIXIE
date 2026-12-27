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
export const DROPBOX_TOKEN_TIMEOUT_MS = 6_000;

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
  lockManager = globalThis.navigator?.locks ?? null,
  tokenTimeoutMs = DROPBOX_TOKEN_TIMEOUT_MS,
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
  let refreshInFlight = null; // { epoch, generation, promise }
  // Persisted monotonic session epoch, bumped on every sign-out
  // and every fresh sign-in and never removed. A tombstone that
  // sign-in clears has an ABA hole: refresh A in flight, another
  // tab disconnects and reconnects as B, then A's renewal lands
  // labelled as B. The epoch only moves forward, so a completion
  // bound to an older epoch can never match the newer session.
  const EPOCH_KEY = 'pixie.dropbox.session-epoch.v1';
  const readEpoch = () => {
    try {
      const value = Number(storage?.getItem(EPOCH_KEY));
      return Number.isSafeInteger(value) && value > 0 ? value : 0;
    } catch { return 0; }
  };
  const bumpEpoch = () => {
    const next = readEpoch() + 1;
    try { storage?.setItem(EPOCH_KEY, String(next)); } catch { /* account binding still guards */ }
    return next;
  };
  // Kept written on sign-out (never cleared) so a tab still
  // running the previous build also refuses to resurrect.
  const SIGNED_OUT_KEY = 'pixie.dropbox.signed-out.v1';
  async function tokenRequest(body, generation = sessionGeneration) {
    requireConfigured();
    // Bind this request to the exact session it started for:
    // epoch, the refresh token being redeemed, and that session's
    // account. Fallbacks come from this start snapshot, never
    // from whatever session is stored at completion time.
    const epochAtStart = readEpoch();
    const isRefresh = body.grant_type === 'refresh_token';
    const startTokens = readTokens();
    const boundRefreshToken = isRefresh ? body.refresh_token : null;
    const boundAccountId = isRefresh && startTokens?.refreshToken === boundRefreshToken
      ? startTokens?.accountId ?? null : null;
    const boundScope = isRefresh && startTokens?.refreshToken === boundRefreshToken
      ? startTokens?.scope ?? '' : '';
    const epochCurrent = () => generation === sessionGeneration && readEpoch() === epochAtStart;
    const exactBoundSession = () => epochCurrent()
      && readTokens()?.refreshToken === boundRefreshToken;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), tokenTimeoutMs);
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
        throw new DropboxAuthError('timeout', `Dropbox sign-in did not answer within ${tokenTimeoutMs} ms.`);
      }
      throw new DropboxAuthError('network', `Could not reach Dropbox sign-in: ${error.message}`);
    }
    const payload = await response.json().catch(() => ({}));
    clearTimeout(timer);
    if (!response.ok || !payload.access_token) {
      const code = payload.error ?? `http-${response.status}`;
      // invalid_grant ends only the exact session whose refresh
      // token was rejected; a newer session (reconnect, or this
      // account already rotated by another tab) must survive it.
      if (code === 'invalid_grant' && isRefresh && exactBoundSession()) {
        storage.removeItem(TOKEN_KEY);
        bumpEpoch();
      }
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
    const payloadAccountId = typeof payload.account_id === 'string' && payload.account_id
      ? payload.account_id : null;
    if (body.grant_type === 'authorization_code' && !payloadAccountId) {
      throw new DropboxAuthError('missing-identity',
        'Dropbox did not identify the account, so PIXIE cannot bind the mirror safely. Connect again.');
    }
    // A renewal must come back for the account it started for.
    if (isRefresh && boundAccountId && payloadAccountId && payloadAccountId !== boundAccountId) {
      throw new DropboxAuthError('sign-in-required', 'Disconnected on this device.');
    }
    const accountId = payloadAccountId ?? boundAccountId;
    const tokens = {
      accessToken: payload.access_token,
      // An initial exchange inherits nothing from any previous
      // session; a renewal falls back only to its own bound token.
      refreshToken: payload.refresh_token ?? boundRefreshToken ?? null,
      expiresAt: now() + Number(payload.expires_in ?? 14400) * 1000,
      scope: payload.scope ?? boundScope,
      accountId,
    };
    if (!isRefresh) {
      // Fresh sign-in: only the latest epoch may land, and landing
      // bumps the epoch so every older in-flight request is bound
      // to a dead epoch.
      if (!epochCurrent()) {
        throw new DropboxAuthError('sign-in-required', 'Disconnected on this device.');
      }
      bumpEpoch();
      storage.setItem(TOKEN_KEY, JSON.stringify(tokens));
      return tokens;
    }
    if (exactBoundSession()) {
      storage.setItem(TOKEN_KEY, JSON.stringify(tokens));
      return tokens;
    }
    // Same epoch but the stored token already rotated: another tab
    // renewed this same account first; adopt its stored session
    // instead of overwriting it with this parallel renewal.
    const current = readTokens();
    if (epochCurrent() && current?.accessToken && current.accountId
      && current.accountId === accountId) {
      return current;
    }
    throw new DropboxAuthError('sign-in-required', 'Disconnected on this device.');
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
  const freshEnough = (tokens) => Boolean(
    tokens?.accessToken && tokens.expiresAt - EXPIRY_SKEW_MS > now(),
  );
  async function renewLocked(staleAccessToken) {
    // Re-read inside the cross-tab lock: another tab may already
    // have renewed, and parallel renewals redeeming the same
    // refresh token can rotate it out from under each other.
    const tokens = readTokens();
    if (!tokens?.accessToken && !tokens?.refreshToken) {
      throw new DropboxAuthError('sign-in-required', 'Connect Dropbox first.');
    }
    if (freshEnough(tokens)
      && (!staleAccessToken || tokens.accessToken !== staleAccessToken)) {
      return tokens.accessToken;
    }
    if (!tokens.refreshToken) {
      storage.removeItem(TOKEN_KEY);
      bumpEpoch();
      throw new DropboxAuthError('sign-in-required', 'Dropbox session expired. Connect Dropbox again.');
    }
    const refreshed = await tokenRequest({
      client_id: config.clientId,
      grant_type: 'refresh_token',
      refresh_token: tokens.refreshToken,
    }, sessionGeneration);
    return refreshed.accessToken;
  }
  async function getAccessToken(forceRefresh = false, staleAccessToken = null) {
    requireConfigured();
    const tokens = readTokens();
    if (!tokens?.accessToken && !tokens?.refreshToken) {
      throw new DropboxAuthError('sign-in-required', 'Connect Dropbox first.');
    }
    // A 401 force-refresh renews unless another tab already
    // replaced exactly the rejected token.
    const stale = forceRefresh ? staleAccessToken ?? tokens.accessToken ?? null : null;
    if (freshEnough(tokens) && (!stale || tokens.accessToken !== stale)) {
      return tokens.accessToken;
    }
    // One renewal per tab instance (parallel mirror calls join
    // it); the Web Lock extends that across tabs. A flight from a
    // dead epoch/generation is never joined, so a reconnected
    // session renews on its own instead of inheriting the old
    // flight's rejection.
    const epoch = readEpoch();
    const generation = sessionGeneration;
    if (refreshInFlight?.epoch === epoch && refreshInFlight.generation === generation) {
      // Joining is safe for ordinary callers and for a forced
      // caller rejecting the same token the flight is replacing.
      // A forced caller rejecting a different token must not be
      // handed that same token back by the flight: chain behind
      // it and renew again if it returns the rejected token.
      if (!stale || refreshInFlight.stale === stale) return refreshInFlight.promise;
      const joined = await refreshInFlight.promise.catch(() => null);
      if (joined && joined !== stale) return joined;
      return getAccessToken(forceRefresh, staleAccessToken);
    }
    const flight = { epoch, generation, stale, promise: null };
    flight.promise = (async () => {
      if (lockManager?.request) {
        return lockManager.request('pixie.dropbox.refresh', () => renewLocked(stale));
      }
      return renewLocked(stale);
    })().finally(() => { if (refreshInFlight === flight) refreshInFlight = null; });
    refreshInFlight = flight;
    return flight.promise;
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
      const epochAtStart = readEpoch();
      const generation = sessionGeneration;
      const accessToken = await getAccessToken();
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), tokenTimeoutMs);
      let response;
      try {
        response = await fetchFn('https://api.dropboxapi.com/2/users/get_current_account', {
          method: 'POST',
          headers: { Authorization: `Bearer ${accessToken}` },
          signal: controller.signal,
        });
      } catch (error) {
        if (error?.name === 'AbortError' || controller.signal.aborted) {
          throw new DropboxAuthError('timeout',
            `Dropbox did not identify the account within ${tokenTimeoutMs} ms.`);
        }
        throw new DropboxAuthError('network', `Could not identify the Dropbox account: ${error.message}`);
      } finally { clearTimeout(timer); }
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || typeof payload.account_id !== 'string' || !payload.account_id) {
        throw new DropboxAuthError('missing-identity',
          'Dropbox did not identify the account, so the mirror stays paused. Connect again.');
      }
      // Stamp only the exact token that was identified, in the
      // same epoch it was verified in. If another tab disconnected
      // and reconnected (or rotated the token) meanwhile, this
      // identity belongs to the old session and must never be
      // written onto the newer stored token.
      const tokens = readTokens();
      if (generation !== sessionGeneration || readEpoch() !== epochAtStart
        || !tokens || tokens.accessToken !== accessToken
        || (tokens.accountId && tokens.accountId !== payload.account_id)) {
        throw new DropboxAuthError('sign-in-required', 'Disconnected on this device.');
      }
      if (!tokens.accountId) {
        storage.setItem(TOKEN_KEY, JSON.stringify({ ...tokens, accountId: payload.account_id }));
      }
      return payload.account_id;
    },
    signOut: () => {
      sessionGeneration += 1;
      bumpEpoch();
      storage?.removeItem(TOKEN_KEY);
      try { storage?.setItem(SIGNED_OUT_KEY, String(now())); } catch { /* ignore */ }
      pendingStorage?.removeItem(PENDING_KEY);
    },
  };
}
