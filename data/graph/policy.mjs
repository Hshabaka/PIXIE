// PIXIE data/graph/policy: the three Graph request policies - which URL is trusted, which requests may be replayed, and how long to wait before the next try.
// Extracted from graph-client.mjs. All three are pure functions of their
// arguments, so the retry rules can be read without the request engine.
import { GraphError } from './errors.mjs';
import { GRAPH_BASE, MAX_RETRY_AFTER_MS } from './limits.mjs';

export function resolveUrl(pathOrUrl) {
  if (pathOrUrl.startsWith('/')) return GRAPH_BASE + pathOrUrl;
  const url = new URL(pathOrUrl);
  if (url.protocol !== 'https:' || url.hostname !== 'graph.microsoft.com'
    || (url.port && url.port !== '443') || url.username || url.password) {
    throw new GraphError({ status: 0, code: 'untrusted-graph-url', message: 'Refused a non-Graph URL.' });
  }
  return url.toString();
}

export function retryableRequest(method, headers = {}) {
  if (method === 'GET' || method === 'HEAD') return true;
  // A conditional PUT replayed with the identical If-Match and body cannot
  // overwrite a newer revision: if the first attempt landed, the replay is
  // rejected 412 and Push re-reviews (adopting identical bytes or merging).
  if (method === 'PUT' && (headers['If-Match'] || headers['if-match'])) return true;
  return false;
}

export function retryableError(error) {
  return error?.retryable === true;
}

export function backoffMs(retryIndex, retryAfterMs, random = Math.random) {
  if (Number.isFinite(retryAfterMs)) return Math.min(retryAfterMs, MAX_RETRY_AFTER_MS);
  const base = Math.min(400 * 2 ** retryIndex, 4_000);
  return Math.round(base + random() * 250);
}
