// PIXIE data/oauth/storage: the browser storage a provider session uses,
// looked up so a blocked or missing store reads as absent, never as a throw.
export function defaultStorage(kind) {
  try { return globalThis[kind] ?? null; } catch { return null; }
}
