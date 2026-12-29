// PIXIE data/graph/http-error: the one error shape a failed Graph response produces, with the provider detail sanitized and the token kept internal.
// Extracted from attempt.mjs. Every value is passed in; nothing is captured.
import { GraphError } from './errors.mjs';
import { sanitize, parseRetryAfter } from './sanitize.mjs';

export function graphHttpError({ response, now, method, ledgerReason, attemptNumber, requestStarted, tokenUsed }) {
  const payload = response.jsonBody ?? null;
  const provider = payload?.error ?? {};
  const httpError = new GraphError({
    status: response.status,
    code: sanitize(provider.code ?? `http-${response.status}`, 80) || `http-${response.status}`,
    message: sanitize(provider.message ?? response.statusText ?? 'Microsoft Graph request failed.'),
    requestId: sanitize(provider.innerError?.['request-id'] ?? response.headers?.get?.('request-id') ?? '', 80) || null,
    retryAfterMs: parseRetryAfter(response.headers?.get?.('retry-after'), now()),
    reason: ledgerReason,
    method,
    durationMs: Math.max(0, now() - requestStarted),
    attempts: attemptNumber,
  });
  // Internal only: lets a 401 renewal prove whether another tab already
  // replaced this exact token. Never described, logged or put in the ledger.
  Object.defineProperty(httpError, 'accessTokenUsed', { value: tokenUsed });
  return httpError;
}

// The error a transport failure or a timeout produces: same shape as an HTTP
// error, with the timeout message when the bound fired.
export function graphNetworkError({ timedOut, message, timeoutMs, now, method, ledgerReason, attemptNumber, requestStarted }) {
  return new GraphError({
    status: 0,
    code: timedOut ? 'timeout' : 'network',
    message: timedOut
      ? `Microsoft Graph did not answer within ${timeoutMs} ms.`
      : sanitize(message),
    reason: ledgerReason,
    method,
    durationMs: Math.max(0, now() - requestStarted),
    attempts: attemptNumber,
  });
}
