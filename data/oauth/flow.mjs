// PIXIE data/oauth/flow: the pure half of the authorization-code flow: the PKCE pair and state, and the rule that decides whether a stored pending sign-in still matches.
// Extracted from auth-common.mjs so the flow rules can be read and tested
// on their own. Nothing here touches storage, the network or a session.
export const PENDING_TTL_MS = 600_000;
export const PENDING_CLOCK_SKEW_MS = 60_000;

export async function createPkce({ cryptoObj, base64Url }) {
  const verifier = base64Url(cryptoObj.getRandomValues(new Uint8Array(48)));
  const digest = await cryptoObj.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  const challenge = base64Url(new Uint8Array(digest));
  const state = base64Url(cryptoObj.getRandomValues(new Uint8Array(24)));
  return { verifier, challenge, state };
}

// A pending sign-in is usable only when it is the same state, not older
// than the TTL, and not stamped in the future beyond ordinary clock skew.
export function pendingMatches(pending, state, now) {
  return Boolean(pending)
    && pending.state === state
    && Number.isFinite(pending.createdAt)
    && now - pending.createdAt <= PENDING_TTL_MS
    && pending.createdAt - now <= PENDING_CLOCK_SKEW_MS;
}
