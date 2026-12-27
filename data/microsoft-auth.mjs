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
// Renew five minutes before expiry while the app is open, and on
// return/first edit after idle, so renewal overlaps the auto-sync
// debounce instead of serializing ahead of the first Graph reads.
// This changes timing only: same refresh token, same device-local
// storage, same scopes, no token is copied anywhere new.
export const MICROSOFT_REFRESH_LEAD_MS = 5 * 60_000;
export const MICROSOFT_TOKEN_TIMEOUT_MS = 6_000;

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

// Account identity comes from the id_token issued by the token
// endpoint over TLS: oid is the stable user id and tid the tenant.
// Local state binds to this pair so a different account signing in
// on the same browser profile can never inherit or upload it.
export function microsoftAccountIdFromIdToken(idToken) {
  if (typeof idToken !== 'string') return null;
  const parts = idToken.split('.');
  if (parts.length !== 3) return null;
  try {
    const json = atob(parts[1].replaceAll('-', '+').replaceAll('_', '/')
      .padEnd(Math.ceil(parts[1].length / 4) * 4, '='));
    const claims = JSON.parse(json);
    if (typeof claims.oid !== 'string' || !claims.oid
      || typeof claims.tid !== 'string' || !claims.tid) return null;
    return `${claims.tid}:${claims.oid}`;
  } catch { return null; }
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
  lockManager = globalThis.navigator?.locks ?? null,
  tokenTimeoutMs = MICROSOFT_TOKEN_TIMEOUT_MS,
} = {}) {
  if (!storage || !pendingStorage) throw new AuthError('storage-unavailable', 'Browser storage is unavailable for sign-in.');
  let refreshInFlight = null; // { epoch, generation, promise }
  // Bumped on sign-out so a renewal already in flight can never
  // resurrect a session the user just ended on this device.
  let sessionGeneration = 0;
  // Persisted monotonic session epoch, bumped on every sign-out
  // and every fresh sign-in and never removed. A boolean/timestamp
  // tombstone has an ABA hole: refresh A in flight, another tab
  // signs out and signs in as B (clearing the tombstone), then A's
  // renewal completes and is saved labelled as B. The epoch only
  // ever moves forward, so a completion bound to an older epoch
  // can never match the newer session.
  const EPOCH_KEY = 'pixie.microsoft.session-epoch.v1';
  const readEpoch = () => {
    try {
      const value = Number(storage.getItem(EPOCH_KEY));
      return Number.isSafeInteger(value) && value > 0 ? value : 0;
    } catch { return 0; }
  };
  const bumpEpoch = () => {
    const next = readEpoch() + 1;
    try { storage.setItem(EPOCH_KEY, String(next)); } catch { /* account binding still guards */ }
    return next;
  };

  const readTokens = () => {
    try { return JSON.parse(storage.getItem(TOKEN_KEY) ?? 'null'); } catch { return null; }
  };
  const saveTokens = (tokens) => storage.setItem(TOKEN_KEY, JSON.stringify(tokens));
  const clearTokens = () => storage.removeItem(TOKEN_KEY);

  // Benign previously-granted extras (User.Read) are tolerated so
  // sign-in does not break, but a token carrying broad file/mail
  // access must never be stored: it would widen the blast radius
  // of any token leak far beyond the PIXIE app folder.
  const ALLOWED_SCOPES = new Set([
    'openid', 'profile', 'email', 'offline_access', 'User.Read',
    'Files.ReadWrite.AppFolder',
  ]);
  function assertRequiredScope(scopeText, { initial = false } = {}) {
    if (!scopeText) {
      // Refresh may omit scope (previously validated scope is
      // kept); an initial exchange without scope fails closed.
      if (initial) {
        throw new AuthError('missing-scope', 'Sign-in did not return its granted scope.');
      }
      return;
    }
    const granted = new Set(scopeText.split(/\s+/).map((s) => s.split('/').pop()));
    const dangerous = [...granted].find((scope) => !ALLOWED_SCOPES.has(scope));
    if (dangerous) {
      throw new AuthError('excess-scope',
        `Sign-in granted broader access than PIXIE allows (${dangerous}). Revoke PIXIE consent and sign in again.`);
    }
    if (!granted.has(config.requiredScope)) {
      throw new AuthError('missing-scope', `Sign-in did not grant ${config.requiredScope}.`);
    }
  }

  // Kept written on sign-out (never cleared) so a tab still
  // running the previous build also refuses to resurrect.
  const SIGNED_OUT_KEY = 'pixie.microsoft.signed-out.v1';
  async function tokenRequest(body, generation = sessionGeneration) {
    // Bind this request to the exact session it started for:
    // epoch, the refresh token being redeemed, and that session's
    // account. Fallbacks below come from this start snapshot,
    // never from whatever session is stored at completion time.
    const epochAtStart = readEpoch();
    const isRefresh = body.grant_type === 'refresh_token';
    const startTokens = readTokens();
    const boundRefreshToken = isRefresh ? body.refresh_token : null;
    const boundAccountId = isRefresh && startTokens?.refreshToken === boundRefreshToken
      ? startTokens?.accountId ?? null : null;
    const boundScope = isRefresh && startTokens?.refreshToken === boundRefreshToken
      ? startTokens?.scope ?? '' : '';
    const epochCurrent = () => generation === sessionGeneration && readEpoch() === epochAtStart;
    // Exact bound session still stored: the only state in which
    // this request may save tokens or clear the session.
    const exactBoundSession = () => epochCurrent()
      && readTokens()?.refreshToken === boundRefreshToken;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), tokenTimeoutMs);
    let response;
    try {
      response = await fetchFn(`${config.authority}/token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams(body).toString(),
        signal: controller.signal,
      });
    } catch (error) {
      clearTimeout(timer);
      if (error?.name === 'AbortError' || controller.signal.aborted) {
        throw new AuthError('timeout', `Microsoft sign-in did not answer within ${tokenTimeoutMs} ms.`);
      }
      throw new AuthError('network', `Could not reach Microsoft sign-in: ${error.message}`);
    }
    const payload = await response.json().catch(() => ({}));
    clearTimeout(timer);
    if (!response.ok || !payload.access_token) {
      const code = payload.error ?? `http-${response.status}`;
      const detail = String(payload.error_description ?? 'Microsoft did not return an access token.').slice(0, 300);
      // invalid_grant ends only the exact session whose refresh
      // token was rejected. If another tab already signed in
      // again (or rotated this account's token), that newer
      // session must survive this stale failure.
      if (code === 'invalid_grant' && isRefresh && exactBoundSession()) {
        clearTokens();
        bumpEpoch();
      }
      throw new AuthError(code, detail);
    }
    assertRequiredScope(payload.scope, { initial: body.grant_type === 'authorization_code' });
    if (typeof payload.access_token !== 'string' || !payload.access_token
        || (payload.token_type && String(payload.token_type).toLowerCase() !== 'bearer')
        || !Number.isFinite(Number(payload.expires_in ?? 3600))
        || Number(payload.expires_in ?? 3600) <= 0) {
      throw new AuthError('malformed-token', 'Microsoft returned a malformed token response.');
    }
    const payloadAccountId = microsoftAccountIdFromIdToken(payload.id_token);
    if (body.grant_type === 'authorization_code' && !payloadAccountId) {
      throw new AuthError('missing-identity',
        'Microsoft sign-in did not identify the account, so PIXIE cannot bind local state safely. Sign in again.');
    }
    // A renewal must come back for the account it started for; a
    // different identity is never saved over the bound session.
    if (isRefresh && boundAccountId && payloadAccountId && payloadAccountId !== boundAccountId) {
      throw new AuthError('sign-in-required', 'Signed out on this device.');
    }
    const accountId = payloadAccountId ?? boundAccountId;
    const tokens = {
      accessToken: payload.access_token,
      // An initial exchange inherits nothing from any previous
      // session; a renewal falls back only to its own bound token.
      refreshToken: payload.refresh_token ?? boundRefreshToken ?? null,
      expiresAt: now() + Number(payload.expires_in ?? 3600) * 1000,
      scope: payload.scope ?? boundScope,
      accountId,
    };
    if (!isRefresh) {
      // Fresh sign-in: only the latest epoch may land, and landing
      // bumps the epoch so every older in-flight request (a prior
      // account's renewal included) is bound to a dead epoch.
      if (!epochCurrent()) {
        throw new AuthError('sign-in-required', 'Signed out on this device.');
      }
      bumpEpoch();
      saveTokens(tokens);
      return tokens;
    }
    if (exactBoundSession()) {
      saveTokens(tokens);
      return tokens;
    }
    // Same epoch but the stored token already rotated: another tab
    // renewed this same account first. Adopt its stored session
    // instead of overwriting it with this parallel renewal.
    const current = readTokens();
    if (epochCurrent() && current?.accessToken && current.accountId
      && current.accountId === accountId) {
      return current;
    }
    throw new AuthError('sign-in-required', 'Signed out on this device.');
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
    const code = url.searchParams.get('code');
    const state = url.searchParams.get('state');
    let pending = null;
    try { pending = JSON.parse(pendingStorage.getItem(PENDING_KEY) ?? 'null'); } catch { pending = null; }
    // State is validated before anything else acts: a crafted
    // error link must not burn a legitimate in-flight sign-in,
    // and URL error text is never echoed. Every terminal outcome
    // burns the pending attempt; stale attempts expire.
    if (!pending || pending.state !== state
      || !Number.isFinite(pending.createdAt) || now() - pending.createdAt > 600_000
      || pending.createdAt - now() > 60_000) {
      pendingStorage.removeItem(PENDING_KEY);
      throw new AuthError('state-mismatch', 'Sign-in state did not match. Start sign-in again from PIXIE.');
    }
    const error = url.searchParams.get('error');
    if (error) {
      pendingStorage.removeItem(PENDING_KEY);
      throw new AuthError('provider-error', 'Microsoft sign-in did not complete. Start sign-in again from PIXIE.');
    }
    if (!code) {
      pendingStorage.removeItem(PENDING_KEY);
      throw new AuthError('missing-code', 'Microsoft returned without an authorization code. Start sign-in again.');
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

  const freshEnough = (tokens, withinMs) => Boolean(
    tokens?.accessToken && tokens.expiresAt - withinMs > now(),
  );

  async function renewLocked(withinMs, staleAccessToken) {
    // Re-read inside the cross-tab lock: another tab may already
    // have renewed (refresh tokens rotate, so a second parallel
    // renewal with the old token is wasteful and can fail).
    const tokens = readTokens();
    if (!tokens?.accessToken && !tokens?.refreshToken) {
      throw new AuthError('sign-in-required', 'Sign in with Microsoft first.');
    }
    if (freshEnough(tokens, withinMs)
      && (!staleAccessToken || tokens.accessToken !== staleAccessToken)) {
      return tokens.accessToken;
    }
    if (!tokens.refreshToken) {
      clearTokens();
      bumpEpoch();
      throw new AuthError('sign-in-required', 'Microsoft session expired. Sign in again.');
    }
    const generation = sessionGeneration;
    const refreshed = await tokenRequest({
      client_id: config.clientId,
      grant_type: 'refresh_token',
      refresh_token: tokens.refreshToken,
      scope: config.scopes.join(' '),
    }, generation);
    return refreshed.accessToken;
  }

  function ensureFresh(withinMs, staleAccessToken = null) {
    const tokens = readTokens();
    if (freshEnough(tokens, withinMs)
      && (!staleAccessToken || tokens.accessToken !== staleAccessToken)) {
      return Promise.resolve(tokens.accessToken);
    }
    // One renewal per tab instance; parallel Graph reads join it
    // instead of each paying a token request. The Web Lock (when
    // available) extends the same guarantee across tabs. A flight
    // from a dead epoch/generation (sign-out + sign-in since it
    // started) is never joined: the new session renews on its own
    // instead of inheriting the old flight's rejection.
    const epoch = readEpoch();
    const generation = sessionGeneration;
    if (refreshInFlight?.epoch === epoch && refreshInFlight.generation === generation) {
      // A forced caller rejecting a token other than the one this
      // flight is replacing must not be handed that token back:
      // chain behind the flight and renew again if it returns it.
      if (!staleAccessToken || refreshInFlight.stale === staleAccessToken) {
        return refreshInFlight.promise;
      }
      return refreshInFlight.promise.catch(() => null).then((joined) => (
        joined && joined !== staleAccessToken
          ? joined
          : ensureFresh(withinMs, staleAccessToken)
      ));
    }
    const flight = { epoch, generation, stale: staleAccessToken, promise: null };
    flight.promise = (async () => {
      if (lockManager?.request) {
        return lockManager.request('pixie.microsoft.refresh', () => renewLocked(withinMs, staleAccessToken));
      }
      return renewLocked(withinMs, staleAccessToken);
    })().finally(() => { if (refreshInFlight === flight) refreshInFlight = null; });
    refreshInFlight = flight;
    return flight.promise;
  }

  async function getAccessToken(forceRefresh = false, staleAccessToken = null) {
    if (forceRefresh) {
      // A 401 means the token we used is rejected even if its
      // clock expiry looks fine; renew unless another tab already
      // replaced exactly that token.
      return ensureFresh(EXPIRY_SKEW_MS, staleAccessToken ?? readTokens()?.accessToken ?? null);
    }
    return ensureFresh(EXPIRY_SKEW_MS);
  }

  // Background warm-up: renew only inside the lead window, never
  // a token request on every keystroke/focus. Returns whether a
  // usable session exists; failures stay visible to the caller.
  async function refreshIfNeeded() {
    if (!readTokens()?.refreshToken && !readTokens()?.accessToken) return false;
    await ensureFresh(MICROSOFT_REFRESH_LEAD_MS);
    return true;
  }

  function msUntilRefresh() {
    const tokens = readTokens();
    if (!tokens?.accessToken || !Number.isFinite(tokens.expiresAt)) return null;
    return Math.max(0, tokens.expiresAt - MICROSOFT_REFRESH_LEAD_MS - now());
  }

  return {
    beginSignIn,
    handleRedirect,
    getAccessToken,
    refreshIfNeeded,
    msUntilRefresh,
    isSignedIn: () => Boolean(readTokens()?.accessToken || readTokens()?.refreshToken),
    accountId: () => readTokens()?.accountId ?? null,
    // Sessions stored before account binding have no identity.
    // One refresh (openid scope returns an id_token) establishes
    // it before any sync may run; failure fails closed.
    async verifyAccountId() {
      const tokens = readTokens();
      if (tokens?.accountId) return tokens.accountId;
      if (!tokens?.refreshToken) {
        throw new AuthError('missing-identity', 'Sign in with Microsoft first.');
      }
      // Return the identity bound to this renewal itself, never a
      // re-read that a newer session could have replaced.
      const refreshed = await tokenRequest({
        client_id: config.clientId,
        grant_type: 'refresh_token',
        refresh_token: tokens.refreshToken,
        scope: config.scopes.join(' '),
      });
      if (!refreshed.accountId) {
        throw new AuthError('missing-identity',
          'Microsoft did not identify the account, so sync stays paused. Sign in again.');
      }
      return refreshed.accountId;
    },
    signOut: () => {
      sessionGeneration += 1;
      bumpEpoch();
      clearTokens();
      try { storage.setItem(SIGNED_OUT_KEY, String(now())); } catch { /* ignore */ }
      pendingStorage.removeItem(PENDING_KEY);
    },
  };
}
