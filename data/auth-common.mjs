// PIXIE data/auth-common: one OAuth authorization-code + PKCE session, composed from the modules that own each part.
// The token store, the token request, the renewal with its single flight and
// the redirect flow live in data/oauth/; this file keeps the session epoch,
// the generation, sign-out and the public surface both providers use.
import { createSessionEpoch } from './oauth/epoch.mjs';
import { createTokenRequest } from './oauth/token-request.mjs';
import { createRenewal } from './oauth/renew.mjs';
import { createRedirectFlow } from './oauth/redirect-flow.mjs';

export { defaultStorage } from './oauth/storage.mjs';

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
  accountProfileFromPayload,
  requireConfigured = () => {}, signedOutMessage,
  signInRequiredMessage, expiredMessage, missingIdentityMessage,
  providerErrorMessage, missingCodeMessage, stateMismatchMessage,
}) {
  let sessionGeneration = 0;
  const getGeneration = () => sessionGeneration;
  const { readEpoch, bumpEpoch } = createSessionEpoch(storage, epochKey);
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
  const store = { readTokens, saveTokens, clearTokens, freshEnough };

  const tokenRequest = createTokenRequest({
    store, requireConfigured, readEpoch, bumpEpoch, getGeneration,
    fetchFn, now, tokenUrl, tokenParams, tokenTimeoutMs,
    ErrorClass, providerLabel, validateScope, accountIdFromPayload, defaultExpiresIn,
    accountProfileFromPayload,
    signedOutMessage, missingIdentityMessage,
  });

  const { beginSignIn, handleRedirect } = createRedirectFlow({
    config, cryptoObj, pendingStorage, pendingKey, now, tokenRequest,
    ErrorClass, requireConfigured, authorizeUrl, authorizeParams,
    providerErrorMessage, missingCodeMessage, stateMismatchMessage,
  });

  const { ensureFresh, getAccessToken } = createRenewal({
    store, tokenRequest, requireConfigured, readEpoch, getGeneration,
    lockManager, lockName, skewMs: EXPIRY_SKEW_MS, clientId: config.clientId,
    bumpEpoch, ErrorClass, signInRequiredMessage, expiredMessage,
  });

  return {
    beginSignIn,
    handleRedirect,
    getAccessToken,
    tokenRequest,
    readTokens,
    saveTokens,
    epoch: readEpoch,
    generation: getGeneration,
    isSignedIn: () => Boolean(readTokens()?.accessToken || readTokens()?.refreshToken),
    accountId: () => readTokens()?.accountId ?? null,
    accountProfile: () => readTokens()?.accountProfile ?? null,
    async refreshIfNeeded(leadMs) {
      if (!readTokens()?.refreshToken && !readTokens()?.accessToken) return false;
      await ensureFresh(leadMs);
      return true;
    },
    msUntilRefresh(leadMs) {
      return msUntilRefresh(readTokens(), leadMs);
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
