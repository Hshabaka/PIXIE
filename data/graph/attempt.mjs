// PIXIE data/graph/attempt: one bounded Graph attempt - token, client-request-id, timeout, the ledger record, and the error shape every caller sees.
// The fetch, the token source, the clock, the counters and the timeout are passed in.
import { createLedgerRecord } from './ledger.mjs';
import { graphHttpError, graphNetworkError } from './http-error.mjs';

export function createAttempt({ fetchFn, acquireToken, now, timeoutMs, stats, newRequestId }) {
  const ledgerRecord = createLedgerRecord({ stats, now });
  async function attempt(url, { method, headers, body, raw, reason = 'graph-request' }, attemptNumber) {
    const requestStarted = now();
    const ledgerReason = /^[a-z0-9-]+$/.test(reason) ? reason : 'graph-request';
    let recorded = false;
    const record = (status, outcome) => {
      if (recorded) return;
      recorded = true;
      ledgerRecord({ method, reason, status, attemptNumber, outcome, requestStarted });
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
      throw graphNetworkError({
        timedOut, message: error.message, timeoutMs, now, method,
        ledgerReason, attemptNumber, requestStarted,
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
        throw graphNetworkError({
          timedOut, message: error.message, timeoutMs, now, method,
          ledgerReason, attemptNumber, requestStarted,
        });
      }
    }
    const payload = await response.json().catch(() => null);
    response.jsonBody = payload;
    const provider = payload?.error ?? {};
    clearTimeout(timer);
    record(response.status, 'http-error');
    throw graphHttpError({
      response, now, method, ledgerReason, attemptNumber, requestStarted, tokenUsed,
    });
  }

  return attempt;
}
