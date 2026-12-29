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
export class GraphError extends Error {
  constructor({
    status, code, message, requestId = null, retryAfterMs = null,
    reason = null, method = null, durationMs = null, attempts = null,
  }) {
    super(message);
    this.status = status;
    this.code = code;
    this.requestId = requestId;
    this.retryAfterMs = retryAfterMs;
    this.reason = reason;
    this.method = method;
    this.durationMs = durationMs;
    this.attempts = attempts;
    // A network/timeout/throttle/server failure may succeed on a
    // later whole-sync retry. Auth, conflict, and validation
    // failures must not be retried blindly by the UI scheduler.
    this.retryable = status === 0 || [408, 429, 500, 502, 503, 504].includes(status);
  }
  describe() {
    const parts = [`${this.code} (HTTP ${this.status})`, this.message];
    if (this.requestId) parts.push(`request-id: ${this.requestId}`);
    return parts.join(' — ');
  }
}

const GRAPH_BASE = 'https://graph.microsoft.com/v1.0';
const MAX_RETRY_AFTER_MS = 30_000;
// Live mobile stall: one page-read-content paid 6449+7000+6000ms
// across three attempts, then whole-sync retry compounded it to
// a 22s failure beside conflict resolution. Eight seconds clears a
// slow mobile read (a page read on a weak connection needs 5-7s)
// while one replay still bounds a stalled safe request to about two
// attempts, under the stall that started this; the UI whole-sync
// retry is separately backed off.
export const GRAPH_TIMEOUT_MS = 8_000;
export const GRAPH_MAX_RETRIES = 1;
export const GRAPH_LEDGER_LIMIT = 1000;

function sanitize(text, cap = 300) {
  return String(text ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [redacted]')
    .replace(/https?:\/\/\S+/gi, '[url redacted]')
    .slice(0, cap)
    .trim();
}

export function parseRetryAfter(value, nowMs) {
  if (!value) return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.min(Math.max(seconds, 0) * 1000, MAX_RETRY_AFTER_MS);
  const at = Date.parse(value);
  if (Number.isFinite(at)) return Math.min(Math.max(at - nowMs, 0), MAX_RETRY_AFTER_MS);
  return null;
}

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
  let authInFlight = null; // { forceRefresh, staleAccessToken, promise }

  // Parallel Graph reads after idle join one token acquisition.
  // authMs counts that shared wait once; each ledger duration
  // still shows the full latency that request actually waited.
  // (Live full-line edit: auth 1524ms was two overlapped waits
  // for one renewal, not two token requests.)
  //
  // A forced acquisition (after a 401) must never simply join an
  // ordinary acquisition already in flight: that ordinary call
  // may resolve to the very token Graph just rejected, and the
  // retry would replay it into a second 401. It chains behind
  // the ordinary flight instead, reuses its result only if it is
  // a different token, and otherwise forces a real renewal. The
  // same chaining applies to a forced flight replacing a
  // different stale token. Ordinary callers may join any flight:
  // a forced renewal's result is at least as fresh.
  function acquireToken(forceRefresh = false, staleAccessToken = null) {
    const flight = authInFlight;
    if (flight) {
      if (!forceRefresh
        || (flight.forceRefresh && flight.staleAccessToken === staleAccessToken)) {
        return flight.promise;
      }
      return flight.promise.catch(() => null).then((joined) => (
        joined && staleAccessToken && joined !== staleAccessToken
          ? joined
          : acquireToken(true, staleAccessToken)
      ));
    }
    const started = now();
    const acquisition = (async () => auth.getAccessToken(forceRefresh, staleAccessToken))();
    const descriptor = { forceRefresh, staleAccessToken, promise: acquisition };
    authInFlight = descriptor;
    const settle = () => {
      stats.authMs += Math.max(0, now() - started);
      if (authInFlight === descriptor) authInFlight = null;
    };
    acquisition.then(settle, settle);
    return acquisition;
  }

  function resolveUrl(pathOrUrl) {
    if (pathOrUrl.startsWith('/')) return GRAPH_BASE + pathOrUrl;
    const url = new URL(pathOrUrl);
    if (url.protocol !== 'https:' || url.hostname !== 'graph.microsoft.com'
      || (url.port && url.port !== '443') || url.username || url.password) {
      throw new GraphError({ status: 0, code: 'untrusted-graph-url', message: 'Refused a non-Graph URL.' });
    }
    return url.toString();
  }

  function retryableRequest(method, headers = {}) {
    if (method === 'GET' || method === 'HEAD') return true;
    // A conditional PUT replayed with the identical If-Match and
    // body cannot overwrite a newer revision: if the first attempt
    // actually landed, the replay is rejected 412 and Push
    // re-reviews (adopting identical bytes or merging/conflicting).
    if (method === 'PUT' && (headers['If-Match'] || headers['if-match'])) return true;
    return false;
  }
  function retryableError(error) {
    return error?.retryable === true;
  }
  function backoffMs(retryIndex, retryAfterMs) {
    if (Number.isFinite(retryAfterMs)) return Math.min(retryAfterMs, MAX_RETRY_AFTER_MS);
    const base = Math.min(400 * 2 ** retryIndex, 4_000);
    return Math.round(base + random() * 250);
  }

  async function attempt(url, { method, headers, body, raw, reason = 'graph-request' }, attemptNumber) {
    const ledgerReason = /^[a-z0-9-]+$/.test(reason) ? reason : 'graph-request';
    const requestStarted = now();
    let recorded = false;
    const record = (status, outcome) => {
      if (recorded) return;
      recorded = true;
      stats.durationMs += Math.max(0, now() - requestStarted);
      stats.ledgerSeq += 1;
      stats.ledger.push({
        seq: stats.ledgerSeq,
        method,
        reason: ledgerReason,
        phase: ledgerReason,
        status,
        durationMs: Math.max(0, now() - requestStarted),
        attempt: attemptNumber,
        outcome,
      });
      if (stats.ledger.length > GRAPH_LEDGER_LIMIT) {
        const dropped = stats.ledger.length - GRAPH_LEDGER_LIMIT;
        stats.ledger.splice(0, dropped);
        stats.ledgerDropped += dropped;
      }
    };
    stats.requests += 1;
    let tokenUsed = null;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let response;
    try {
      let token;
      token = await Promise.race([
        acquireToken(false),
        new Promise((_, reject) => {
          controller.signal.addEventListener('abort', () => {
            const error = new Error('auth timeout');
            error.name = 'AbortError';
            reject(error);
          }, { once: true });
        }),
      ]);
      tokenUsed = token;
      response = await fetchFn(url, {
        method,
        headers: {
          'client-request-id': newRequestId(),
          ...(body !== undefined && typeof body === 'object' && !(body instanceof Uint8Array)
            ? { 'Content-Type': 'application/json' } : {}),
          ...headers,
          Authorization: `Bearer ${token}`,
        },
        body: body === undefined || typeof body === 'string' || body instanceof Uint8Array
          ? body : JSON.stringify(body),
        signal: controller.signal,
      });
    } catch (error) {
      const timedOut = error.name === 'AbortError' || controller.signal.aborted;
      clearTimeout(timer);
      record(0, timedOut ? 'timeout' : 'network-error');
      throw new GraphError({
        status: 0,
        code: timedOut ? 'timeout' : 'network',
        message: timedOut
          ? `Microsoft Graph did not answer within ${timeoutMs} ms.`
          : sanitize(error.message),
        reason: ledgerReason,
        method,
        durationMs: Math.max(0, now() - requestStarted),
        attempts: attemptNumber,
      });
    }
    if (response.ok) {
      try {
        if (raw) {
          const text = await response.text();
          clearTimeout(timer);
          record(response.status, 'ok');
          return { status: response.status, text, headers: response.headers };
        }
        const text = await response.text();
        clearTimeout(timer);
        record(response.status, 'ok');
        return text ? JSON.parse(text) : null;
      } catch (error) {
        const timedOut = error.name === 'AbortError' || controller.signal.aborted;
        clearTimeout(timer);
        record(timedOut ? 0 : response.status, timedOut ? 'timeout' : 'body-error');
        throw new GraphError({
          status: 0,
          code: timedOut ? 'timeout' : 'network',
          message: sanitize(error.message),
          reason: ledgerReason,
          method,
          durationMs: Math.max(0, now() - requestStarted),
          attempts: attemptNumber,
        });
      }
    }
    const payload = await response.json().catch(() => null);
    const provider = payload?.error ?? {};
    clearTimeout(timer);
    record(response.status, 'http-error');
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
    // Internal only: lets a 401 renewal prove whether another
    // tab already replaced this exact token. Never described,
    // logged, or put in the ledger.
    Object.defineProperty(httpError, 'accessTokenUsed', { value: tokenUsed });
    throw httpError;
  }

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
          const delay = backoffMs(retries, error.retryAfterMs);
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
