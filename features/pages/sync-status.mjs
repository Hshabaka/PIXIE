// PIXIE features/pages: one derived sync status.
// Header pill, Home notification, and the Diagnostics summary all
// render from this single derivation over current session state
// (activity, conflicts, held pages, dirty pages), so a failed sync
// can never sit in Diagnostics while the header claims generic
// background syncing, or vice versa.
// A completed attempt must never leave a stale syncing activity
// behind: terminal rendering re-derives from conflicts, held,
// pending-operation, dirty, or synced state. Retry/offline/failed
// activities are already terminal and are preserved.
export function settleSyncActivity(activity) {
  return activity?.kind === 'syncing' ? null : activity;
}

// Auto-sync may chase ordinary dirty pages only. A conflict or
// held page needs the explicit review/choice already on screen;
// rescheduling it every debounce makes mobile status oscillate
// Conflict <-> Syncing and rebuilds the surface forever. A
// pending delete/restore record likewise must not spin at the
// edit debounce; explicit Sync now (or a later ordinary edit)
// retries it without an unbounded request/render loop.
export function autoSyncableDirtyIds({ dirty = [], conflicts = [], held = [] } = {}) {
  const blocked = new Set([...conflicts, ...held]);
  return dirty.filter((id) => !blocked.has(id));
}

// A settle may only hand work back to the debounce when the attempt did
// not fail. A failed or retrying attempt owns its 5/15/30/60 backoff, and
// rescheduling here would clear that timer and retry at the debounce
// instead, turning one persistent failure into a tight loop.
export function shouldSettleAutoSync({ activity = null, syncing = false, quarantineResolving = false } = {}) {
  if (syncing || quarantineResolving) return false;
  return activity?.kind !== 'retrying' && activity?.kind !== 'failed';
}

// The self-sync interval he sets in Sync & backup: sync on its own once
// the last sync is older than the value he typed. 0 is off, and a busy,
// signed-out or offline app never starts one.
export function shouldSyncOnAge({
  autoSync = false, value = 0, unit = 'minutes', lastSyncAt = null,
  now = Date.now(), syncing = false, quarantineResolving = false,
  signedIn = false, online = true,
} = {}) {
  if (!autoSync || !value || syncing || quarantineResolving || !signedIn || !online) return false;
  if (!Number.isFinite(lastSyncAt)) return false;
  const age = now - lastSyncAt;
  // Seconds mode starts at 10: the check runs on a timer, so a smaller
  // number could never be honoured and would only read as a lie.
  return age >= (unit === 'seconds' ? Math.max(10, value) * 1000 : value * 60_000);
}

// How long to wait before the next self-sync check. It is armed for the
// time left until the last sync is old enough, never for a whole interval:
// re-arming a full interval after each check made a 10 second setting sync
// every 20. A failed attempt doubles the wait each time, which is this
// setting's own backoff and does not touch the shared retry timer.
export function nextAgeCheckDelayMs({
  value = 0, unit = 'minutes', lastSyncAt = null, now = Date.now(),
  failures = 0, minMs = 1000, maxMs = 600_000,
} = {}) {
  if (!value || value <= 0) return 0;
  const interval = unit === 'seconds' ? Math.max(10, value) * 1000 : value * 60_000;
  if (failures > 0) return Math.min(interval * 2 ** Math.min(failures, 6), maxMs);
  const due = Number.isFinite(lastSyncAt) ? lastSyncAt + interval : now + interval;
  return Math.max(minMs, due - now);
}

export function shouldScheduleAutoSync(review = {}) {
  return autoSyncableDirtyIds(review).length > 0;
}

export function deriveSyncStatus({
  conflicts = [],
  held = [],
  dirty = [],
  pendingOps = [],
  selectedId = null,
  selectedDeleted = false,
  activity = null,
  persistFailed = false,
  signedIn = false,
  presenceKnown = false,
} = {}) {
  const named = (items) => items.map((item) => item.title || item.id).join(', ');
  const pendingNote = dirty.length
    ? ` Local edit${dirty.length === 1 ? '' : 's'} preserved on this device: ${named(dirty)}.`
    : '';
  if (activity?.kind === 'syncing') {
    return {
      kind: 'syncing',
      pill: activity.background ? 'Syncing in background…' : 'Syncing…',
      notice: `Syncing with OneDrive.${pendingNote}`,
    };
  }
  if (activity?.kind === 'retrying') {
    const seconds = Math.max(1, Math.ceil(activity.retryInSeconds ?? 1));
    return {
      kind: 'retrying',
      pill: `Sync failed — retrying in ${seconds}s`,
      notice: `Sync failed; automatic retry in ${seconds}s.${pendingNote}`,
    };
  }
  if (activity?.kind === 'offline') {
    return {
      kind: 'offline',
      pill: 'Offline — saved on this device',
      notice: `Offline. Sync will resume when the network returns.${pendingNote}`,
    };
  }
  if (activity?.kind === 'failed') {
    return {
      kind: 'failed',
      pill: 'Sync failed — saved on this device',
      notice: `Sync failed.${pendingNote} Press Sync now to retry.`,
    };
  }
  if (persistFailed) {
    return {
      kind: 'persist-failed',
      pill: 'Local save failed',
      notice: `This device could not save local state (storage full or unavailable). Keep PIXIE open and sync before closing.${pendingNote}`,
    };
  }
  if (conflicts.length) {
    const mine = conflicts.find((item) => item.id === selectedId);
    return {
      kind: 'conflict',
      pill: 'Conflict — your choice needed',
      notice: mine
        ? `Conflict in “${named([mine])}” waiting for your choice. Nothing was overwritten.`
        : `“${named(conflicts)}” needs your choice. Select it to review — nothing was overwritten.`,
    };
  }
  if (held.length) {
    const mine = held.find((item) => item.id === selectedId);
    return {
      kind: 'held',
      pill: 'Cloud changed — review needed',
      notice: mine
        ? `Cloud changed for “${named([mine])}” while you edited. Press Push page to review and merge — nothing was overwritten.`
        : `Cloud changed for “${named(held)}” while you edited. Select it, then Push page to review and merge.`,
    };
  }
  if (pendingOps.length) {
    return {
      kind: 'pending-operation',
      pill: 'Delete/restore record pending',
      notice: `Page transition saved, but its delete/restore operation record has not landed yet: ${named(pendingOps)}. It will retry; this is not reported as synced.${pendingNote}`,
    };
  }
  if (dirty.length) {
    const mine = dirty.find((item) => item.id === selectedId);
    return {
      kind: 'dirty',
      pill: 'Saved on this device',
      notice: mine
        ? (selectedDeleted
          ? 'Deleted on this device. Push to record the delete operation.'
          : 'Saved on this device. Not synced yet.')
        : `“${named(dirty)}” saved on this device. Not synced yet.`,
    };
  }
  if (!signedIn || !presenceKnown) {
    return {
      kind: 'not-synced',
      pill: signedIn ? 'Checking sync…' : 'Not signed in',
      notice: selectedDeleted
        ? 'Deleted page. Restore explicitly if needed.'
        : signedIn
          ? 'Checking OneDrive sync state…'
          : 'Not signed in. Local pages are saved on this device only.',
    };
  }
  return {
    kind: 'synced',
    pill: 'Synced',
    notice: selectedDeleted
      ? 'Deleted page. Restore explicitly if needed.'
      : 'Synced with OneDrive.',
  };
}
