// PIXIE core: numbered deletion/restore log + device presence.
// Permanent delete and restore are numbered operations behind the
// scenes, never a new visible bin. Each device has one presence
// card recording the last operation it applied. An operation may be
// cleaned up only after every active device applied it AND a
// snapshot taken after it exists. A deactivated device no longer
// blocks cleanup; its edits are never pulled again.
export function appendOperation(log, { type, pageId, deviceId }) {
  if (type !== 'delete' && type !== 'restore') throw new Error(`unknown operation: ${type}`);
  const seq = (log.at(-1)?.seq ?? 0) + 1;
  return [...log, { seq, type, pageId, deviceId }];
}

export function pendingFor(log, presenceCard) {
  return log.filter((op) => op.seq > (presenceCard?.appliedOp ?? 0));
}

export function applyOperation(pages, op) {
  const page = pages.get(op.pageId);
  if (!page) return pages;
  const next = new Map(pages);
  next.set(op.pageId, { ...page, deleted: op.type === 'delete' });
  return next;
}

export function cleanupEligible(log, presenceCards, snapshotSeq) {
  const active = presenceCards.filter((card) => card.active !== false);
  if (!active.length) return [];
  const floor = Math.min(...active.map((card) => card.appliedOp ?? 0), snapshotSeq ?? 0);
  return log.filter((op) => op.seq <= floor);
}

export function deactivateDevice(presenceCards, deviceId) {
  return presenceCards.map((card) =>
    card.deviceId === deviceId ? { ...card, active: false } : card);
}
