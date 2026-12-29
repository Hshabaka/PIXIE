// PIXIE data: Microsoft Graph request client.
// One place owns: bearer token, client-request-id, a bounded
// per-request timeout, one forced token refresh after 401, and
// bounded retries only where replay cannot overwrite newer cloud
// state: idempotent reads and conditional PUTs carrying the exact
// same If-Match revision and body. POST/DELETE (folder creation,
// upload-session allocation, delete/restore operation allocation,
// conditional remove) are never replayed here. Retry-After is
// honoured. Every attempt lands in the ledger with reason, method,
// status, duration, and outcome, including the failed attempt.
// Provider detail is capped and sanitized here, never copied raw
// into logs, and tokens are never included.
import { GraphError } from './graph/errors.mjs';
import {
  GRAPH_TIMEOUT_MS, GRAPH_MAX_RETRIES, GRAPH_LEDGER_LIMIT,
} from './graph/limits.mjs';
import { createTokenSource } from './graph/token.mjs';
import { createAttempt } from './graph/attempt.mjs';
import { backoffMs, resolveUrl, retryableError, retryableRequest } from './graph/policy.mjs';

export { GraphError };
export { GRAPH_TIMEOUT_MS, GRAPH_MAX_RETRIES, GRAPH_LEDGER_LIMIT };

export function createGraphClient({
  auth,
  fetchFn = (...args) => globalThis.fetch(...args),
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  now = () => Date.now(),
  timeoutMs = GRAPH_TIMEOUT_MS,
  maxRetries = GRAPH_MAX_RETRIES,
  random = Math.random,
  newRequestId = () => globalThis.crypto.randomUUID(),
} = {}) {
  if (!auth?.getAccessToken) throw new Error('graph client requires auth.getAccessToken');
  const stats = { requests: 0, retries: 0, durationMs: 0, authMs: 0, ledger: [], ledgerSeq: 0, ledgerDropped: 0 };
  const acquireToken = createTokenSource({ auth, stats, now });

  const attempt = createAttempt({
    fetchFn, acquireToken, now, timeoutMs, stats, newRequestId,
  });

  async function request(pathOrUrl, options = {}) {
    const url = resolveUrl(pathOrUrl);
    const method = options.method ?? 'GET';
    const mayRetry = retryableRequest(method, options.headers ?? {});
    let refreshed = false;
    let retries = 0;
    let attemptNumber = 0;
    for (;;) {
      attemptNumber += 1;
      try {
        return await attempt(url, { ...options, method }, attemptNumber);
      } catch (error) {
        if (error.status === 401 && !refreshed) {
          refreshed = true;
          stats.retries += 1;
          let refreshTimer;
          try {
            await Promise.race([
              acquireToken(true, error.accessTokenUsed ?? null),
              new Promise((_, reject) => {
                refreshTimer = setTimeout(() => reject(new GraphError({
                  status: 0, code: 'timeout',
                  message: `Microsoft Graph did not answer within ${timeoutMs} ms.`,
                  reason: options.reason ?? 'graph-request', method,
                  attempts: attemptNumber,
                })), timeoutMs);
              }),
            ]);
          } finally { clearTimeout(refreshTimer); }
          continue;
        }
        if (mayRetry && retryableError(error) && retries < maxRetries) {
          const delay = backoffMs(retries, error.retryAfterMs, random);
          retries += 1;
          stats.retries += 1;
          await sleep(delay);
          continue;
        }
        error.attempts = attemptNumber;
        throw error;
      }
    }
  }

  return { request, stats: () => ({ ...stats, ledger: stats.ledger.map((entry) => ({ ...entry })) }) };
}
