// PIXIE data: Microsoft sign-in for the OneDrive app folder.
// Authorization code flow with PKCE (S256), public client, no secret.
// Least privilege: Files.ReadWrite.AppFolder plus offline_access so
// the session renews without daily sign-in. Returned scopes are
// checked as a superset: Microsoft may return extra previously
// granted scopes (for example User.Read, openid, profile), and
// rejecting those breaks sign-in, so extras are ignored. Tokens
// live only in the injected storage on this device, never sync,
// and are never logged or shown. Session machinery is shared in
// auth-common.mjs; this file owns Microsoft config/scope/identity.
import { createOAuthSession, defaultStorage } from './auth-common.mjs';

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

// Renew five minutes before expiry while the app is open, and on
// return/first edit after idle, so renewal overlaps the auto-sync
// debounce instead of serializing ahead of the first Graph reads.
export const MICROSOFT_REFRESH_LEAD_MS = 5 * 60_000;
export const MICROSOFT_TOKEN_TIMEOUT_MS = 6_000;

export class AuthError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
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
  // Benign previously-granted extras (User.Read) are tolerated so
  // sign-in does not break, but a token carrying broad file/mail
  // access must never be stored: it would widen the blast radius
  // of any token leak far beyond the PIXIE app folder.
  const ALLOWED_SCOPES = new Set([
    'openid', 'profile', 'email', 'offline_access', 'User.Read',
    'Files.ReadWrite.AppFolder',
  ]);
  function validateScope(scopeText, { initial = false } = {}) {
    if (!scopeText) {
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
  // The same id_token carries the display name and mailbox under the
  // already-granted openid/profile scopes; reading them widens nothing.
  const accountProfileFromPayload = (payload) => {
    const idToken = payload?.id_token;
    if (typeof idToken !== 'string') return null;
    const parts = idToken.split('.');
    if (parts.length !== 3) return null;
    try {
      const json = atob(parts[1].replaceAll('-', '+').replaceAll('_', '/')
        .padEnd(Math.ceil(parts[1].length / 4) * 4, '='));
      const claims = JSON.parse(json);
      const clean = (value) => (typeof value === 'string' && value.trim()
        ? value.trim().slice(0, 120) : null);
      const name = clean(claims.name);
      const email = clean(claims.email) ?? clean(claims.preferred_username);
      return name || email ? { name, email } : null;
    } catch { return null; }
  };
  const session = createOAuthSession({
    config, storage, pendingStorage, fetchFn, now, cryptoObj,
    lockManager, tokenTimeoutMs, ErrorClass: AuthError,
    providerLabel: 'Microsoft',
    tokenKey: 'pixie.microsoft.tokens.v1',
    pendingKey: 'pixie.microsoft.pending.v1',
    epochKey: 'pixie.microsoft.session-epoch.v1',
    signedOutKey: 'pixie.microsoft.signed-out.v1',
    lockName: 'pixie.microsoft.refresh',
    tokenUrl: `${config.authority}/token`,
    authorizeUrl: `${config.authority}/authorize`,
    authorizeParams: { response_mode: 'query', prompt: 'select_account' },
    tokenParams: { scope: config.scopes.join(' ') },
    validateScope,
    accountIdFromPayload: (payload) => microsoftAccountIdFromIdToken(payload.id_token),
    accountProfileFromPayload,
    defaultExpiresIn: 3600,
    signedOutMessage: 'Signed out on this device.',
    signInRequiredMessage: 'Sign in with Microsoft first.',
    expiredMessage: 'Microsoft session expired. Sign in again.',
    missingIdentityMessage: 'Microsoft sign-in did not identify the account, so PIXIE cannot bind local state safely. Sign in again.',
    providerErrorMessage: 'Microsoft sign-in did not complete. Start sign-in again from PIXIE.',
    missingCodeMessage: 'Microsoft returned without an authorization code. Start sign-in again.',
    stateMismatchMessage: 'Sign-in state did not match. Start sign-in again from PIXIE.',
  });
  return {
    beginSignIn: session.beginSignIn,
    handleRedirect: session.handleRedirect,
    getAccessToken: session.getAccessToken,
    refreshIfNeeded: () => session.refreshIfNeeded(MICROSOFT_REFRESH_LEAD_MS),
    msUntilRefresh: () => session.msUntilRefresh(MICROSOFT_REFRESH_LEAD_MS),
    isSignedIn: session.isSignedIn,
    accountId: session.accountId,
    accountProfile: session.accountProfile,
    // Sessions stored before account binding have no identity.
    // One refresh (openid scope returns an id_token) establishes
    // it before any sync may run; failure fails closed.
    async verifyAccountId() {
      const tokens = session.readTokens();
      if (tokens?.accountId) return tokens.accountId;
      if (!tokens?.refreshToken) {
        throw new AuthError('missing-identity', 'Sign in with Microsoft first.');
      }
      const refreshed = await session.tokenRequest({
        client_id: config.clientId,
        grant_type: 'refresh_token',
        refresh_token: tokens.refreshToken,
      });
      if (!refreshed.accountId) {
        throw new AuthError('missing-identity',
          'Microsoft did not identify the account, so sync stays paused. Sign in again.');
      }
      return refreshed.accountId;
    },
    signOut: session.signOut,
  };
}
