// PIXIE features: compact recent-sync history for Diagnostics.
// Auto-sync can finish a small edit seconds after typing, and a
// later manual Sync now would overwrite the single diagnostics
// text with a no-change result, losing the push evidence. The
// last five attempts stay visible instead. Entries are
// content-free by construction: trigger, time, outcome, counts,
// and a request-ledger summary only -- never page titles, page
// ids, error messages, or account data.
export const SYNC_HISTORY_LIMIT = 5;
const TRIGGERS = new Set(['auto', 'manual', 'retry', 'online']);
const OUTCOMES = new Set(['synced', 'failed']);

function count(value) {
  const number = Math.trunc(Number(value));
  return Number.isFinite(number) && number > 0 ? number : 0;
}

// Ledger summary keeps the proof shape (which requests ran) in
// one compact string, e.g. "3 req: pages-index GET 481ms/200,
// device-active-stat GET 300ms/200, page-write-put PUT 900ms/200".
export function summarizeLedger(entries = []) {
  const list = Array.isArray(entries) ? entries : [];
  if (!list.length) return '0 req';
  const parts = list.map((entry) =>
    `${String(entry?.reason ?? 'request')} ${String(entry?.method ?? '')} ` +
    `${count(entry?.durationMs)}ms/${count(entry?.status)}` +
    `${count(entry?.attempt) > 1 ? ` attempt ${count(entry.attempt)}` : ''}`.trimEnd());
  return `${list.length} req: ${parts.join(', ')}`;
}

export function normalizeSyncHistory(raw) {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((entry) => entry && typeof entry === 'object')
    .map((entry) => ({
      at: typeof entry.at === 'string' && !Number.isNaN(Date.parse(entry.at))
        ? entry.at : null,
      trigger: TRIGGERS.has(entry.trigger) ? entry.trigger : 'manual',
      outcome: OUTCOMES.has(entry.outcome) ? entry.outcome : 'synced',
      totalMs: count(entry.totalMs),
      pushed: count(entry.pushed),
      fetched: count(entry.fetched),
      held: count(entry.held),
      conflicts: count(entry.conflicts),
      ledger: typeof entry.ledger === 'string' ? entry.ledger.slice(0, 600) : '0 req',
    }))
    .filter((entry) => entry.at)
    .slice(0, SYNC_HISTORY_LIMIT);
}

// Newest first; the cap drops the oldest attempt.
export function appendSyncHistory(history, entry) {
  return normalizeSyncHistory([entry, ...normalizeSyncHistory(history)]);
}

export function formatSyncHistoryEntry(entry) {
  const time = new Date(entry.at).toLocaleTimeString([], {
    hour: '2-digit', minute: '2-digit', second: '2-digit',
  });
  return `${time} · ${entry.trigger} · ${entry.outcome} · ${entry.totalMs} ms · ` +
    `pushed ${entry.pushed}, fetched ${entry.fetched}, held ${entry.held}, ` +
    `conflicts ${entry.conflicts} · ${entry.ledger}`;
}
