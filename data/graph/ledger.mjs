// PIXIE data/graph/ledger: the one ledger entry a Graph attempt writes - reason, method, status, duration, attempt number and outcome, with the cap applied.
// Extracted from attempt.mjs. It takes the counters object and the clock.
import { GRAPH_LEDGER_LIMIT } from './limits.mjs';

export function createLedgerRecord({ stats, now }) {
  return function ledgerRecord({ method, reason, status, attemptNumber, outcome, requestStarted }) {
    const ledgerReason = /^[a-z0-9-]+$/.test(reason) ? reason : 'graph-request';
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
    return ledgerReason;
  };
}
