// PIXIE data/graph/sanitize: what may leave the client. Provider text is
// capped and stripped of tokens and URLs; Retry-After is read in both of
// its documented forms and capped.
import { MAX_RETRY_AFTER_MS } from './limits.mjs';

export function sanitize(text, cap = 300) {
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
