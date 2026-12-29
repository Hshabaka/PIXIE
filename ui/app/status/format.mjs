// PIXIE ui/app/status/format: the wording of the sync diagnostics: the request ledger line and the failure report.
// Extracted from status.mjs. Both are pure: every value they print is
// passed in, so the sentences can be read and changed without the DOM,
// the session or the timers.
export function formatLedger(entries = []) {
  return entries.map((entry, index) =>
    `${index + 1} ${entry.reason} ${entry.method} ${entry.durationMs}ms/${entry.status}` +
    `${entry.attempt > 1 ? ` attempt ${entry.attempt}` : ''}` +
    `${entry.outcome && entry.outcome !== 'ok' ? ` ${entry.outcome}` : ''}`,
  ).join('; ') || 'none';
}

export function formatFailure({ label, duration, phase, describe, ledger, graphRequests, dirty, held, conflicts, pendingOps }) {
  return `${label} failed after ${duration} ms` +
    `${phase ? ` in phase ${phase}` : ''}.\n` +
    `${describe}\nLedger: ${ledger}. ` +
    `Graph requests ${graphRequests ?? 'n/a'}. ` +
    `Local edits preserved/pending: ${dirty}. ` +
    `Held: ${held ?? 0}; conflicts: ${conflicts ?? 0}; ` +
    `pending delete/restore ops: ${pendingOps ?? 0}.`;
}
