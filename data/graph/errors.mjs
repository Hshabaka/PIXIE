// PIXIE data/graph/errors: the error every Graph call raises. It carries
// the provider's own identifiers and decides whether a later whole-sync
// retry may succeed.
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
