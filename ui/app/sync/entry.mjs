// PIXIE ui/app/sync/entry: whether a sync attempt may start now, may only be queued, or cannot run at all.
// Extracted from run.mjs. It is a pure decision over the state it is
// handed; the caller applies it.
export function syncEntryDecision({ S, signedIn, online, trigger }) {
  if (!signedIn) return 'skip';
  if (S.quarantineResolving || S.syncing) return 'queued';
  if (!online) return 'offline';
  return 'start';
}
