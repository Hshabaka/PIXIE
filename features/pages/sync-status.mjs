// PIXIE features/pages: one derived sync status.
// Header pill and Home notification both render from this single
// derivation over current session state (conflicts, held pages,
// dirty pages), so they can never contradict each other or keep a
// stale review-needed message after a successful Push.
export function deriveSyncStatus({
  conflicts = [],
  held = [],
  dirty = [],
  selectedId = null,
  selectedDeleted = false,
} = {}) {
  const named = (items) => items.map((item) => item.title || item.id).join(', ');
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
  return {
    kind: 'synced',
    pill: 'Synced',
    notice: selectedDeleted
      ? 'Deleted page. Restore explicitly if needed.'
      : 'Synced with OneDrive.',
  };
}
