// PIXIE features/pages/sync/metrics: Request ledger snapshots, measured operations, and failure diagnostics.
// Installed by sync-session.mjs on the shared ctx and S (the one
// mutable session state object). Cross-module calls go through
// ctx; no module keeps a private copy of another module's state.
import { PROOF_PAGE_ID } from '../page-library.mjs';

// ctx-contract: requires=engine,state,store install-requires=state provides=attachFailure,measured,requestDelta,requestSnapshot
export function installMetrics(ctx) {
  const S = ctx.state;
function requestSnapshot() {
  const stats = ctx.store.stats?.() ?? {};
  return {
    graphRequests: stats.graph?.requests ?? null,
    graphMs: stats.graph?.durationMs ?? null,
    authMs: stats.graph?.authMs ?? null,
    childrenRequests: stats.childrenRequests ?? null,
    contentReads: stats.contentReads ?? null,
    writes: stats.writes ?? null,
    ledger: (stats.graph?.ledger ?? []).map((entry, index) => ({
      ...entry, seq: entry.seq ?? index + 1,
    })),
    ledgerSeq: stats.graph?.ledgerSeq ?? stats.graph?.ledger?.length ?? 0,
    ledgerDropped: stats.graph?.ledgerDropped ?? 0,
  };
}
function requestDelta(before) {
  const after = ctx.requestSnapshot();
  const delta = Object.fromEntries(Object.entries(after)
    .filter(([key]) => key !== 'ledger')
    .map(([key, value]) => [
      key,
      value === null || before[key] === null ? value : value - before[key],
    ]));
  // Actual per-request ledger for this operation: reason,
  // method, status, duration. No budget text substitutes for it.
  delta.ledger = after.ledger.filter((entry) => entry.seq > (before.ledgerSeq ?? 0));
  delta.ledgerTruncated = (after.ledgerDropped ?? 0) > (before.ledgerDropped ?? 0)
    && delta.ledger.length < (delta.graphRequests ?? 0);
  return delta;
}
function attachFailure(error, started, requestsBefore, operation) {
  if (error && typeof error === 'object') {
    const requests = ctx.requestDelta(requestsBefore);
    const failed = [...(requests.ledger ?? [])].reverse()
      .find((entry) => entry.status === 0 || entry.status >= 400) ?? null;
    error.syncDiagnostics = {
      operation,
      // Inner phase survives outer wrapping: syncAll reports the
      // whole ledger/duration, failedPhase names where it broke.
      failedPhase: error.syncDiagnostics?.failedPhase
        ?? error.reason ?? failed?.reason ?? operation,
      durationMs: Math.round(performance.now() - started),
      requests,
      failedRequest: failed,
      dirty: ctx.engine.dirtyIds(PROOF_PAGE_ID),
      held: [...S.heldIds],
      conflicts: [...S.conflicts.keys()],
      pendingOps: S.pendingOps.map((op) => ({ ...op })),
      appliedOp: S.appliedOp,
    };
  }
  return error;
}
async function measured(operation, action) {
  const started = performance.now();
  const requestsBefore = ctx.requestSnapshot();
  try { return await action(); } catch (error) {
    throw ctx.attachFailure(error, started, requestsBefore, operation);
  }
}

  Object.assign(ctx, { requestSnapshot, requestDelta, attachFailure, measured });
}
