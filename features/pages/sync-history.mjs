// PIXIE features: compact recent-sync history for Diagnostics.
// Auto-sync can finish a small edit seconds after typing, and a
// later manual Sync now would overwrite the single diagnostics
// text with a no-change result, losing the push evidence. The
// last five attempts stay visible instead. Tag definition
// operations record here too (trigger 'tag', outcome 'held'
// for a blocked/held definition change) with their ledger.
// Entries are
// content-free by construction: trigger, date/time, app
// version, outcome, counts,
// a request-ledger summary, and for failures a safe phase/code
// pair only -- never page titles, page ids, error messages, or
// account data. A transient failure that a retry then fixes
// must still say where and why it broke; otherwise the ledger
// alone cannot distinguish a network drop from an older shell
// rejecting a newer page schema.
export const SYNC_HISTORY_LIMIT = 5;
const TRIGGERS = new Set(['auto', 'auto-age', 'manual', 'retry', 'online', 'startup', 'tag']);
const OUTCOMES = new Set(['synced', 'failed', 'held']);
// Phase and code are machine tokens from our own code (request
// reasons, operation names, coded errors). Anything that is not
// a short lowercase token is dropped, so provider text or page
// content can never ride into persisted history through here.
const SAFE_TOKEN = /^[a-z][a-z0-9-]{0,47}$/;
const SAFE_VERSION = /^\d+\.\d+\.\d+(?:[-+][a-z0-9.-]+)?$/i;

function count(value) {
  const number = Math.trunc(Number(value));
  return Number.isFinite(number) && number > 0 ? number : 0;
}

function safeToken(value) {
  return typeof value === 'string' && SAFE_TOKEN.test(value) ? value : null;
}

// Safe failure descriptor for one attempt: where it broke
// (phase: operation or request reason) and the coded cause.
// Graph errors carry their provider code; coded core errors
// carry theirs; anything else is the honest class 'error' or
// 'network'/'timeout' from the HTTP status, never the message.
export function failureSummary(error) {
  const detail = error?.syncDiagnostics ?? {};
  const phase = safeToken(detail.failedPhase)
    ?? safeToken(error?.reason)
    ?? safeToken(detail.operation)
    ?? 'sync';
  const status = count(error?.status);
  const code = safeToken(error?.code)
    ?? (status === 0 ? 'network' : `http-${status}`);
  return { phase, code };
}

function normalizeFailure(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const phase = safeToken(raw.phase);
  const code = safeToken(raw.code);
  return phase || code ? { phase: phase ?? 'sync', code: code ?? 'error' } : null;
}

// Ledger summary keeps the proof shape (which requests ran) in
// one compact string, e.g. "3 req: pages-index GET 481ms/200,
// device-active-stat GET 300ms/200, page-write-put PUT 900ms/200".
export function summarizeLedger(entries = []) {
  const list = Array.isArray(entries) ? entries : [];
  if (!list.length) return '0 req';
  const parts = list.map((entry) =>
    `${safeToken(entry?.reason) ?? 'request'} ${/^[A-Z]+$/.test(entry?.method ?? '') ? entry.method : ''} ` +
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
      // Records retained from shells before version stamping
      // keep null here and are labelled as earlier-build
      // evidence; their missing operations are never invented.
      appVersion: typeof entry.appVersion === 'string' &&
        SAFE_VERSION.test(entry.appVersion) ? entry.appVersion : null,
      operation: safeToken(entry.operation),
      writes: count(entry.writes),
      reads: count(entry.reads),
      trigger: TRIGGERS.has(entry.trigger) ? entry.trigger : 'manual',
      outcome: OUTCOMES.has(entry.outcome) ? entry.outcome : 'synced',
      totalMs: count(entry.totalMs),
      pushed: count(entry.pushed),
      fetched: count(entry.fetched),
      held: count(entry.held),
      conflicts: count(entry.conflicts),
      ledger: typeof entry.ledger === 'string' ? entry.ledger.slice(0, 600) : '0 req',
      failure: entry.outcome === 'failed' ? normalizeFailure(entry.failure) : null,
    }))
    .filter((entry) => entry.at)
    .slice(0, SYNC_HISTORY_LIMIT);
}

// Newest first; the cap drops the oldest attempt.
export function appendSyncHistory(history, entry) {
  return normalizeSyncHistory([entry, ...normalizeSyncHistory(history)]);
}

function pad(value) { return String(value).padStart(2, '0'); }

function relativeAge(at, now) {
  const seconds = Math.round((now - at) / 1000);
  if (seconds < -5) return 'clock ahead';
  if (seconds < 5) return 'just now';
  if (seconds < 60) return `${seconds}s ago`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.round(hours / 24)}d ago`;
}

export function formatSyncHistoryEntry(entry, now = Date.now()) {
  const date = new Date(entry.at);
  const stamp = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ` +
    `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
  const build = entry.appVersion
    ? `v${entry.appVersion}` : 'earlier build (version not recorded)';
  const failure = entry.failure
    ? ` · failed at ${entry.failure.phase} (${entry.failure.code})` : '';
  const counts = entry.operation?.startsWith('tag-')
    ? `tag writes ${entry.writes}, tag reads ${entry.reads}`
    : `pushed ${entry.pushed}, fetched ${entry.fetched}`;
  const operation = entry.operation ? `${entry.operation} · ` : '';
  return `${stamp} · ${relativeAge(date.getTime(), now)} · ${build} · ` +
    `${operation}${entry.trigger} · ${entry.outcome} · ${entry.totalMs} ms · ` +
    `${counts}, held ${entry.held}, ` +
    `conflicts ${entry.conflicts}${failure} · ${entry.ledger}`;
}
