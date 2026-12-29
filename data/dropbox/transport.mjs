// PIXIE data/dropbox/transport: the HTTP edge of the Dropbox store: one bounded request, the RPC helper, the write queue and the bounded retry for transient write refusals.
// Extracted from dropbox-store.mjs so the store file owns the provider
// contract and this file owns the network rules. Same timeout, same 401
// re-auth, same 429/503 retry and the same counters.
import { DropboxError, DROPBOX_TIMEOUT_MS } from './errors.mjs';
import { parseError } from './error-body.mjs';

export function createTransport({
  auth,
  fetchFn = (...args) => globalThis.fetch(...args),
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  timeoutMs = DROPBOX_TIMEOUT_MS,
  stats = { rpcRequests: 0, contentReads: 0, writes: 0, removes: 0, retries: 0 },
} = {}) {
  // One queue for every state-modifying call: Dropbox takes a
  // namespace lock per write and parallel writers contend into
  // 429 too_many_write_operations. Reads never queue behind it.
  let writeQueue = Promise.resolve();
  function serializeWrite(fn) {
    const run = writeQueue.then(fn, fn);
    writeQueue = run.catch(() => {});
    return run;
  }

  // One bounded attempt: the timer covers token acquisition, the
  // fetch, and consume() reading the body, so a stall at any
  // stage aborts instead of hanging the mirror. consume runs
  // inside the bound and its DropboxError/RevMismatch pass
  // through untouched; only an abort becomes a timeout error.
  async function request(url, options = {}, retryAuth = true, consume = (response) => response) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const aborted = new Promise((_, reject) => {
      controller.signal.addEventListener('abort', () => {
        const error = new Error('dropbox timeout');
        error.name = 'AbortError';
        reject(error);
      }, { once: true });
    });
    try {
      const token = await Promise.race([auth.getAccessToken(), aborted]);
      const response = await Promise.race([fetchFn(url, {
        ...options,
        headers: { ...(options.headers ?? {}), Authorization: `Bearer ${token}` },
        signal: controller.signal,
      }), aborted]);
      if (response.status === 401 && retryAuth) {
        // Drain before retrying so the connection can be reused; a
        // missing-scope 401 refreshes into the same refusal and is
        // then surfaced with its real reason below. The rejected
        // token is named so a renewal another tab already landed
        // is reused instead of redeeming the refresh token again.
        await Promise.race([response.text().catch(() => ''), aborted]);
        await Promise.race([auth.getAccessToken(true, token), aborted]);
        clearTimeout(timer);
        return request(url, options, false, consume);
      }
      return await Promise.race([consume(response), aborted]);
    } catch (error) {
      if (error?.name === 'AbortError' || controller.signal.aborted) {
        throw new DropboxError('timeout',
          `Dropbox did not answer within ${timeoutMs} ms.`, 0);
      }
      throw error;
    } finally { clearTimeout(timer); }
  }
  async function rpc(path, body) {
    stats.rpcRequests += 1;
    return request(`https://api.dropboxapi.com/2/${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }, true, async (response) => {
      if (!response.ok) {
        const parsed = await parseError(response);
        if (response.status === 409 && parsed.reason.startsWith('path/not_found')) return null;
        if (response.status === 409 && parsed.reason.startsWith('path_lookup/not_found')) return null;
        const error = new DropboxError(parsed.code,
          `Dropbox ${path} failed: ${parsed.detail}`, response.status);
        error.reason = parsed.reason;
        error.retryAfter = parsed.retryAfter;
        throw error;
      }
      return response.json().catch(() => ({}));
    });
  }
  // Bounded retry for the two transient write refusals Dropbox
  // documents: 429 (too_many_requests / too_many_write_operations,
  // Retry-After may be 0 meaning retry now) and 503. Conditional
  // semantics make the retry safe; callers reconcile committed
  // attempts before re-issuing.
  async function withWriteRetry(fn, reconcile = null) {
    let delay = 250;
    for (let attempt = 0; ; attempt += 1) {
      try {
        return await fn();
      } catch (error) {
        const transient = error?.status === 429 || error?.status === 503;
        if (!transient || attempt >= 4) throw error;
        stats.retries += 1;
        const wait = Number.isFinite(error.retryAfter) && error.retryAfter > 0
          ? Math.min(error.retryAfter * 1000, 30_000) : delay;
        await sleep(wait);
        delay = Math.min(delay * 2, 4000);
        if (reconcile) {
          const adopted = await reconcile();
          if (adopted) return adopted;
        }
      }
    }
  }
  return { request, rpc, withWriteRetry, serializeWrite, stats };
}
