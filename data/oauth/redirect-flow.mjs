// PIXIE data/oauth/redirect-flow: starting a sign-in (PKCE, state, the authorize URL) and completing the redirect that comes back.
// Extracted from auth-common.mjs. The pending store, the crypto, the clock and
// the token request are passed in.
import { base64Url } from './encoding.mjs';
import { createPkce, pendingMatches } from './flow.mjs';

export function createRedirectFlow({
  config, cryptoObj, pendingStorage, pendingKey, now, tokenRequest,
  ErrorClass, requireConfigured, authorizeUrl, authorizeParams,
  providerErrorMessage, missingCodeMessage, stateMismatchMessage,
}) {
  async function beginSignIn() {
    requireConfigured();
    const { verifier, challenge, state } = await createPkce({ cryptoObj, base64Url });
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
    if (!pendingMatches(pending, state, now())) {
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

  return { beginSignIn, handleRedirect };
}
