// PIXIE data: Dropbox sign-in for the backup mirror.
// OAuth authorization code flow with PKCE (S256), public client, no
// secret. The configured app key is public configuration for the
// owner's scoped App-folder Dropbox app (PIXIE_Sync); it is not a
// credential and grants nothing without the user's OAuth consent.
// Tokens live only in device storage and never sync or log.
// Session machinery is shared in auth-common.mjs; this file owns
// Dropbox config/scope/identity.
import { createOAuthSession, defaultStorage } from './auth-common.mjs';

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

export const DROPBOX_TOKEN_TIMEOUT_MS = 6_000;

export class DropboxAuthError extends Error {
  constructor(code, message) { super(message); this.code = code; }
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
  function validateScope(scopeText, { initial = false } = {}) {
    if (!scopeText) {
      if (initial) throw new DropboxAuthError('missing-scope', 'Dropbox did not return its granted scope.');
      return;
    }
    const granted = scopeText.split(/\s+/).filter(Boolean);
    const excess = granted.find((scope) => !config.scopes.includes(scope));
    if (excess) {
      throw new DropboxAuthError('excess-scope',
        `Dropbox granted broader access than PIXIE allows (${excess}). Disconnect and reconnect the scoped app.`);
    }
  }
  const session = createOAuthSession({
    config, storage, pendingStorage, fetchFn, now, cryptoObj,
    lockManager, tokenTimeoutMs, ErrorClass: DropboxAuthError,
    providerLabel: 'Dropbox',
    tokenKey: 'pixie.dropbox.tokens.v1',
    pendingKey: 'pixie.dropbox.pending.v1',
    epochKey: 'pixie.dropbox.session-epoch.v1',
    signedOutKey: 'pixie.dropbox.signed-out.v1',
    lockName: 'pixie.dropbox.refresh',
    tokenUrl: config.tokenUrl,
    authorizeUrl: config.authorizeUrl,
    authorizeParams: { token_access_type: 'offline' },
    validateScope,
    accountIdFromPayload: (payload) => (
      typeof payload.account_id === 'string' && payload.account_id
        ? payload.account_id : null),
    defaultExpiresIn: 14400,
    requireConfigured,
    signedOutMessage: 'Disconnected on this device.',
    signInRequiredMessage: 'Connect Dropbox first.',
    expiredMessage: 'Dropbox session expired. Connect Dropbox again.',
    missingIdentityMessage: 'Dropbox did not identify the account, so PIXIE cannot bind the mirror safely. Connect again.',
    providerErrorMessage: 'Dropbox connection did not complete. Start again from PIXIE.',
    missingCodeMessage: 'Dropbox returned without an authorization code. Start again.',
    stateMismatchMessage: 'Dropbox sign-in state did not match. Start again from PIXIE.',
  });
  return {
    configured,
    beginSignIn: session.beginSignIn,
    handleRedirect: session.handleRedirect,
    getAccessToken: session.getAccessToken,
    isSignedIn: () => configured && session.isSignedIn(),
    accountId: session.accountId,
    // Sessions stored before account binding have no identity;
    // ask Dropbox who this token belongs to before any mirror.
    async verifyAccountId() {
      const known = session.readTokens()?.accountId ?? null;
      if (known) return known;
      const epochAtStart = session.epoch();
      const generation = session.generation();
      const accessToken = await session.getAccessToken();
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
      // same epoch it was verified in.
      const tokens = session.readTokens();
      if (generation !== session.generation() || session.epoch() !== epochAtStart
        || !tokens || tokens.accessToken !== accessToken
        || (tokens.accountId && tokens.accountId !== payload.account_id)) {
        throw new DropboxAuthError('sign-in-required', 'Disconnected on this device.');
      }
      if (!tokens.accountId) {
        session.saveTokens({ ...tokens, accountId: payload.account_id });
      }
      return payload.account_id;
    },
    signOut: session.signOut,
  };
}
