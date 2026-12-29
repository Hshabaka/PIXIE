// PIXIE data/oauth/renew: keeping the access token fresh - one shared renewal per epoch and generation, behind the lock manager when the browser has one.
// Extracted from auth-common.mjs. The store, the token request, the epoch and
// the clock are passed in; the single flight lives here.
export function createRenewal({
  store, tokenRequest, requireConfigured, readEpoch, getGeneration,
  lockManager, lockName, skewMs, clientId, bumpEpoch, ErrorClass,
  signInRequiredMessage, expiredMessage,
}) {
  const { readTokens, clearTokens, freshEnough } = store;
  let refreshInFlight = null;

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
      client_id: clientId,
      grant_type: 'refresh_token',
      refresh_token: tokens.refreshToken,
    }, getGeneration());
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
    const generation = getGeneration();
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
      return ensureFresh(skewMs, staleAccessToken ?? readTokens()?.accessToken ?? null);
    }
    return ensureFresh(skewMs);
  }

  return { ensureFresh, getAccessToken };
}
