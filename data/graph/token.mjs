// PIXIE data/graph/token: one token acquisition for every Graph request, with a single flight shared by parallel reads and forced renewals chained behind it.
// Extracted from graph-client.mjs. It takes the auth port, the client's
// counters and the clock explicitly, so the acquisition rules have one
// home and no hidden capture.
export function createTokenSource({ auth, stats, now }) {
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

  return acquireToken;
}
