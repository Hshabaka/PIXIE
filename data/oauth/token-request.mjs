// PIXIE data/oauth/token-request: the one token POST both providers use, with the checks that keep a stale renewal from relabelling a newer session.
// Extracted from auth-common.mjs. Every input is passed in: the store, the
// epoch, the fetch, the clock, the provider hooks and the messages.
export function createTokenRequest({
  store, requireConfigured, readEpoch, bumpEpoch, getGeneration,
  fetchFn, now, tokenUrl, tokenParams, tokenTimeoutMs,
  ErrorClass, providerLabel, validateScope, accountIdFromPayload, defaultExpiresIn,
  accountProfileFromPayload = () => null,
  signedOutMessage, missingIdentityMessage,
}) {
  const { readTokens, saveTokens, clearTokens } = store;

  return async function tokenRequest(body, generation = getGeneration()) {
    requireConfigured();
    const epochAtStart = readEpoch();
    const isRefresh = body.grant_type === 'refresh_token';
    const startTokens = readTokens();
    const boundRefreshToken = isRefresh ? body.refresh_token : null;
    const boundAccountId = isRefresh && startTokens?.refreshToken === boundRefreshToken
      ? startTokens?.accountId ?? null : null;
    const boundScope = isRefresh && startTokens?.refreshToken === boundRefreshToken
      ? startTokens?.scope ?? '' : '';
    const boundProfile = isRefresh && startTokens?.refreshToken === boundRefreshToken
      ? startTokens?.accountProfile ?? null : null;
    const epochCurrent = () => generation === getGeneration() && readEpoch() === epochAtStart;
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
    // Display identity only (name/mailbox for the avatar); it never takes
    // part in binding, sync, or any authorization decision.
    const accountProfile = accountProfileFromPayload(payload) ?? boundProfile;
    const tokens = {
      accessToken: payload.access_token,
      refreshToken: payload.refresh_token ?? boundRefreshToken ?? null,
      expiresAt: now() + Number(payload.expires_in ?? defaultExpiresIn) * 1000,
      scope: payload.scope ?? boundScope,
      accountId,
      accountProfile,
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
}
