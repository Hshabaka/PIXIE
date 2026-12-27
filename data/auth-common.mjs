// PIXIE data/auth-common: shared OAuth/PKCE session machinery.
// Base64url, browser-storage lookup, the persisted monotonic
// session epoch, and the one token-request/renewal/redirect
// implementation both providers use so a stale renewal can never
// resurrect or relabel a newer session. Provider rules (scopes,
// identity extraction, endpoints, messages) stay in
// microsoft-auth.mjs and dropbox-auth.mjs as explicit hooks.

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

const EXPIRY_SKEW_MS = 60_000;

// One OAuth authorization-code + PKCE session. The epoch only
// ever moves forward (bumped on sign-out and fresh sign-in), so
// a completion bound to an older epoch can never match a newer
// session; a boolean/timestamp tombstone would have an ABA hole
// when another tab signs out and back in during a renewal.
export function createOAuthSession({
  config, storage, pendingStorage, fetchFn, now, cryptoObj,
  lockManager, tokenTimeoutMs, ErrorClass, providerLabel,
  tokenKey, pendingKey, epochKey, signedOutKey, lockName,
  tokenUrl, authorizeUrl, authorizeParams = {}, tokenParams = {},
  validateScope, accountIdFromPayload, defaultExpiresIn,
  requireConfigured = () => {}, signedOutMessage,
  signInRequiredMessage, expiredMessage, missingIdentityMessage,
  providerErrorMessage, missingCodeMessage, stateMismatchMessage,
}) {
  let sessionGeneration = 0;
  let refreshInFlight = null;
  const { readEpoch, bumpEpoch } = createSessionEpoch(storage, epochKey);
  const readTokens = () => {
    try { return JSON.parse(storage?.getItem(tokenKey) ?? 'null'); } catch { return null; }
  };
  const saveTokens = (tokens) => storage.setItem(tokenKey, JSON.stringify(tokens));
  const clearTokens = () => storage?.removeItem(tokenKey);

  async function tokenRequest(body, generation = sessionGeneration) {
    requireConfigured();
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
      response = await fetchFn(tokenUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ ...body, ...tokenParams }).toString(),
        signal: controller.signal,
      });
    } catch (error) {
      clearTimeout(timer);
      if (error?.name === 'AbortError' || controller.signal.aborted) {
        throw new ErrorClass('timeout', `${providerLabel} sign-in did not answer within ${tokenTimeoutMs} ms.`);
      }
      throw new ErrorClass('network', `Could not reach ${providerLabel} sign-in: ${error.message}`);
    }
    const payload = await response.json().catch(() => ({}));
    clearTimeout(timer);
    if (!response.ok || !payload.access_token) {
      const code = payload.error ?? `http-${response.status}`;
      if (code === 'invalid_grant' && isRefresh && exactBoundSession()) {
        clearTokens();
        bumpEpoch();
      }
      throw new ErrorClass(code,
        String(payload.error_description ?? `${providerLabel} did not return an access token.`).slice(0, 300));
    }
    validateScope(payload.scope, { initial: body.grant_type === 'authorization_code' });
    if (typeof payload.access_token !== 'string' || !payload.access_token
        || (payload.token_type && String(payload.token_type).toLowerCase() !== 'bearer')
        || !Number.isFinite(Number(payload.expires_in ?? defaultExpiresIn))
        || Number(payload.expires_in ?? defaultExpiresIn) <= 0) {
      throw new ErrorClass('malformed-token', `${providerLabel} returned a malformed token response.`);
    }
    const payloadAccountId = accountIdFromPayload(payload);
    if (body.grant_type === 'authorization_code' && !payloadAccountId) {
      throw new ErrorClass('missing-identity', missingIdentityMessage);
    }
    if (isRefresh && boundAccountId && payloadAccountId && payloadAccountId !== boundAccountId) {
      throw new ErrorClass('sign-in-required', signedOutMessage);
    }
    const accountId = payloadAccountId ?? boundAccountId;
    const tokens = {
      accessToken: payload.access_token,
      refreshToken: payload.refresh_token ?? boundRefreshToken ?? null,
      expiresAt: now() + Number(payload.expires_in ?? defaultExpiresIn) * 1000,
      scope: payload.scope ?? boundScope,
      accountId,
    };
    if (!isRefresh) {
      if (!epochCurrent()) throw new ErrorClass('sign-in-required', signedOutMessage);
      bumpEpoch();
      saveTokens(tokens);
      return tokens;
    }
    if (exactBoundSession()) {
      saveTokens(tokens);
      return tokens;
    }
    const current = readTokens();
    if (epochCurrent() && current?.accessToken && current.accountId
      && current.accountId === accountId) {
      return current;
    }
    throw new ErrorClass('sign-in-required', signedOutMessage);
  }

  async function beginSignIn() {
    requireConfigured();
    const verifier = base64Url(cryptoObj.getRandomValues(new Uint8Array(48)));
    const digest = await cryptoObj.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
    const challenge = base64Url(new Uint8Array(digest));
    const state = base64Url(cryptoObj.getRandomValues(new Uint8Array(24)));
    pendingStorage.setItem(pendingKey, JSON.stringify({ state, verifier, createdAt: now() }));
    const params = new URLSearchParams({
      client_id: config.clientId,
      response_type: 'code',
      redirect_uri: config.redirectUri,
      scope: config.scopes.join(' '),
      state,
      code_challenge: challenge,
      code_challenge_method: 'S256',
      ...authorizeParams,
    });
    return `${authorizeUrl}?${params}`;
  }

  async function handleRedirect(inputUrl) {
    requireConfigured();
    const url = new URL(inputUrl);
    const code = url.searchParams.get('code');
    const state = url.searchParams.get('state');
    let pending = null;
    try { pending = JSON.parse(pendingStorage.getItem(pendingKey) ?? 'null'); } catch { pending = null; }
    if (!pending || pending.state !== state
      || !Number.isFinite(pending.createdAt) || now() - pending.createdAt > 600_000
      || pending.createdAt - now() > 60_000) {
      pendingStorage.removeItem(pendingKey);
      throw new ErrorClass('state-mismatch', stateMismatchMessage);
    }
    if (url.searchParams.get('error')) {
      pendingStorage.removeItem(pendingKey);
      throw new ErrorClass('provider-error', providerErrorMessage);
    }
    if (!code) {
      pendingStorage.removeItem(pendingKey);
      throw new ErrorClass('missing-code', missingCodeMessage);
    }
    pendingStorage.removeItem(pendingKey);
    await tokenRequest({
      client_id: config.clientId,
      grant_type: 'authorization_code',
      code,
      redirect_uri: config.redirectUri,
      code_verifier: pending.verifier,
    });
    return { signedIn: true };
  }

  const freshEnough = (tokens, withinMs) => Boolean(
    tokens?.accessToken && tokens.expiresAt - withinMs > now(),
  );

  async function renewLocked(withinMs, staleAccessToken) {
    const tokens = readTokens();
    if (!tokens?.accessToken && !tokens?.refreshToken) {
      throw new ErrorClass('sign-in-required', signInRequiredMessage);
    }
    if (freshEnough(tokens, withinMs)
      && (!staleAccessToken || tokens.accessToken !== staleAccessToken)) {
      return tokens.accessToken;
    }
    if (!tokens.refreshToken) {
      clearTokens();
      bumpEpoch();
      throw new ErrorClass('sign-in-required', expiredMessage);
    }
    const refreshed = await tokenRequest({
      client_id: config.clientId,
      grant_type: 'refresh_token',
      refresh_token: tokens.refreshToken,
    }, sessionGeneration);
    return refreshed.accessToken;
  }

  function ensureFresh(withinMs, staleAccessToken = null) {
    requireConfigured();
    const tokens = readTokens();
    if (freshEnough(tokens, withinMs)
      && (!staleAccessToken || tokens.accessToken !== staleAccessToken)) {
      return Promise.resolve(tokens.accessToken);
    }
    const epoch = readEpoch();
    const generation = sessionGeneration;
    if (refreshInFlight?.epoch === epoch && refreshInFlight.generation === generation) {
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
        return lockManager.request(lockName, () => renewLocked(withinMs, staleAccessToken));
      }
      return renewLocked(withinMs, staleAccessToken);
    })().finally(() => { if (refreshInFlight === flight) refreshInFlight = null; });
    refreshInFlight = flight;
    return flight.promise;
  }

  async function getAccessToken(forceRefresh = false, staleAccessToken = null) {
    requireConfigured();
    if (forceRefresh) {
      return ensureFresh(EXPIRY_SKEW_MS, staleAccessToken ?? readTokens()?.accessToken ?? null);
    }
    return ensureFresh(EXPIRY_SKEW_MS);
  }

  return {
    beginSignIn,
    handleRedirect,
    getAccessToken,
    tokenRequest,
    readTokens,
    saveTokens,
    epoch: readEpoch,
    generation: () => sessionGeneration,
    isSignedIn: () => Boolean(readTokens()?.accessToken || readTokens()?.refreshToken),
    accountId: () => readTokens()?.accountId ?? null,
    async refreshIfNeeded(leadMs) {
      if (!readTokens()?.refreshToken && !readTokens()?.accessToken) return false;
      await ensureFresh(leadMs);
      return true;
    },
    msUntilRefresh(leadMs) {
      const tokens = readTokens();
      if (!tokens?.accessToken || !Number.isFinite(tokens.expiresAt)) return null;
      return Math.max(0, tokens.expiresAt - leadMs - now());
    },
    signOut() {
      sessionGeneration += 1;
      bumpEpoch();
      clearTokens();
      try { storage?.setItem(signedOutKey, String(now())); } catch { /* ignore */ }
      pendingStorage?.removeItem(pendingKey);
    },
  };
}
