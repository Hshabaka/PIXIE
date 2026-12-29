// PIXIE data/graph/limits: the numbers the Graph client runs by.
export const GRAPH_BASE = 'https://graph.microsoft.com/v1.0';
export const MAX_RETRY_AFTER_MS = 30_000;
// Live mobile stall: one page-read-content paid 6449+7000+6000ms
// across three attempts, then whole-sync retry compounded it to
// a 22s failure beside conflict resolution. Eight seconds clears a
// slow mobile read (a page read on a weak connection needs 5-7s)
// while one replay still bounds a stalled safe request to about two
// attempts, under the stall that started this; the UI whole-sync
// retry is separately backed off.
export const GRAPH_TIMEOUT_MS = 8_000;
export const GRAPH_MAX_RETRIES = 1;
export const GRAPH_LEDGER_LIMIT = 1000;
