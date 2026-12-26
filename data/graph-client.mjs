// PIXIE data: Microsoft Graph request client.
// One place owns: bearer token, client-request-id, timeout, one
// forced token refresh after 401, bounded Retry-After handling on
// 429/503, and surfacing the provider error code, message, and
// request id. Provider detail is capped and sanitized here, never
// copied raw into logs, and tokens are never included.
export class GraphError extends Error {
  constructor({ status, code, message, requestId = null, retryAfterMs = null }) {
    super(message);
    this.status = status;
    this.code = code;
    this.requestId = requestId;
    this.retryAfterMs = retryAfterMs;
  }
  describe() {
    const parts = [`${this.code} (HTTP ${this.status})`, this.message];
    if (this.requestId) parts.push(`request-id: ${this.requestId}`);
    return parts.join(' — ');
  }
}

const GRAPH_BASE = 'https://graph.microsoft.com/v1.0';
const MAX_RETRY_AFTER_MS = 30_000;

function sanitize(text, cap = 300) {
  return String(text ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [redacted]')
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
  timeoutMs = 30_000,
  newRequestId = () => globalThis.crypto.randomUUID(),
} = {}) {
  if (!auth?.getAccessToken) throw new Error('graph client requires auth.getAccessToken');
  const stats = { requests: 0, retries: 0, durationMs: 0, authMs: 0, ledger: [] };

  function resolveUrl(pathOrUrl) {
    if (pathOrUrl.startsWith('/')) return GRAPH_BASE + pathOrUrl;
    const url = new URL(pathOrUrl);
    if (url.protocol !== 'https:' || url.hostname !== 'graph.microsoft.com') {
      throw new GraphError({ status: 0, code: 'untrusted-graph-url', message: 'Refused a non-Graph URL.' });
    }
    return url.toString();
  }

  async function attempt(url, { method, headers, body, raw, reason = 'graph-request' }) {
    const authStarted = now();
    const token = await auth.getAccessToken(false);
    stats.authMs += Math.max(0, now() - authStarted);
    const requestStarted = now();
    stats.requests += 1;
    const ledgerReason = /^[a-z0-9-]+$/.test(reason) ? reason : 'graph-request';
    const record = (status) => stats.ledger.push({
      seq: stats.ledger.length + 1,
      method,
      reason: ledgerReason,
      status,
      durationMs: Math.max(0, now() - requestStarted),
    });
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let response;
    try {
      response = await fetchFn(url, {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          'client-request-id': newRequestId(),
          ...(body !== undefined && typeof body === 'object' && !(body instanceof Uint8Array)
            ? { 'Content-Type': 'application/json' } : {}),
          ...headers,
        },
        body: body === undefined || typeof body === 'string' || body instanceof Uint8Array
          ? body : JSON.stringify(body),
        signal: controller.signal,
      });
    } catch (error) {
      record(0);
      const timedOut = error.name === 'AbortError';
      throw new GraphError({
        status: 0,
        code: timedOut ? 'timeout' : 'network',
        message: timedOut ? `Microsoft Graph did not answer within ${timeoutMs} ms.` : sanitize(error.message),
      });
    } finally {
      clearTimeout(timer);
      stats.durationMs += Math.max(0, now() - requestStarted);
    }
    record(response.status);
    if (response.ok) {
      if (raw) return { status: response.status, text: await response.text(), headers: response.headers };
      const text = await response.text();
      return text ? JSON.parse(text) : null;
    }
    const payload = await response.json().catch(() => null);
    const provider = payload?.error ?? {};
    throw new GraphError({
      status: response.status,
      code: sanitize(provider.code ?? `http-${response.status}`, 80) || `http-${response.status}`,
      message: sanitize(provider.message ?? response.statusText ?? 'Microsoft Graph request failed.'),
      requestId: sanitize(provider.innerError?.['request-id'] ?? response.headers?.get?.('request-id') ?? '', 80) || null,
      retryAfterMs: parseRetryAfter(response.headers?.get?.('retry-after'), now()),
    });
  }

  async function request(pathOrUrl, options = {}) {
    const url = resolveUrl(pathOrUrl);
    const method = options.method ?? 'GET';
    let refreshed = false;
    let throttled = 0;
    for (;;) {
      try {
        return await attempt(url, { ...options, method });
      } catch (error) {
        if (error.status === 401 && !refreshed) {
          refreshed = true;
          stats.retries += 1;
          await auth.getAccessToken(true);
          continue;
        }
        if ((error.status === 429 || error.status === 503) && throttled < 2) {
          throttled += 1;
          stats.retries += 1;
          await sleep(error.retryAfterMs ?? Math.min(1000 * 2 ** throttled, MAX_RETRY_AFTER_MS));
          continue;
        }
        throw error;
      }
    }
  }

  return { request, stats: () => ({ ...stats, ledger: stats.ledger.map((entry) => ({ ...entry })) }) };
}
