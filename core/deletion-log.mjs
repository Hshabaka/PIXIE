// PIXIE core: numbered deletion/restore log + device presence.
// Permanent delete and restore are numbered operations behind the
// scenes, never a new visible bin. Each device has one presence
// card recording the last operation it applied. An operation may be
// cleaned up only after every active device applied it AND a
// snapshot taken after it exists. A deactivated device no longer
// blocks cleanup; its edits are never pulled again.
export function cleanupEligible(log, presenceCards, snapshotSeq) {
  const active = presenceCards.filter((card) => card.active !== false);
  if (!active.length) return [];
  const floor = Math.min(...active.map((card) => card.appliedOp ?? 0), snapshotSeq ?? 0);
  return log.filter((op) => op.seq <= floor);
}

// Snapshot retention is preview-only until Hossam approves an
// actual deletion policy. This pure plan names keep/candidate
// snapshots and why; it deletes nothing and callers must not treat
// candidates as authorization. The newest snapshot and the newest
// snapshot covering the cleanup floor always keep, so a future
// approved prune can never remove the coverage cleanup relies on.
// Older snapshots keep one per UTC day for `dailyDays`, then one
// per ISO week for `weeklyWeeks`, then one per month.
export function snapshotRetentionPlan(snapshots, {
  cleanupFloorSeq = 0,
  dailyDays = 14,
  weeklyWeeks = 8,
  now = new Date(),
} = {}) {
  const entries = [...(snapshots ?? [])]
    .map((entry) => ({
      path: entry.path,
      rev: entry.rev ?? null,
      throughSeq: entry.snapshot?.throughSeq ?? entry.throughSeq ?? 0,
      createdAt: entry.snapshot?.createdAt ?? entry.createdAt ?? null,
    }))
    .sort((a, b) => a.throughSeq - b.throughSeq
      || String(a.createdAt).localeCompare(String(b.createdAt))
      || String(a.path).localeCompare(String(b.path)));
  const keep = new Map();
  const mark = (entry, reason) => {
    if (entry && !keep.has(entry.path)) keep.set(entry.path, reason);
  };
  mark(entries.at(-1), 'latest');
  mark([...entries].reverse().find((entry) => entry.throughSeq >= cleanupFloorSeq),
    'cleanup-coverage');
  const nowMs = now instanceof Date ? now.getTime() : Date.parse(now);
  const buckets = new Set();
  // Newest first: first snapshot in each retained bucket keeps.
  for (const entry of [...entries].reverse()) {
    const at = Date.parse(entry.createdAt ?? '');
    if (!Number.isFinite(at) || !Number.isFinite(nowMs)) {
      mark(entry, 'undated-keep');
      continue;
    }
    const ageDays = Math.max(0, (nowMs - at) / 86_400_000);
    const date = new Date(at);
    const day = date.toISOString().slice(0, 10);
    const weekStart = new Date(Date.UTC(
      date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()
        - ((date.getUTCDay() + 6) % 7),
    )).toISOString().slice(0, 10);
    const bucket = ageDays <= dailyDays ? `day:${day}`
      : ageDays <= dailyDays + weeklyWeeks * 7 ? `week:${weekStart}`
        : `month:${day.slice(0, 7)}`;
    if (!buckets.has(bucket)) {
      buckets.add(bucket);
      mark(entry, bucket.split(':')[0]);
    }
  }
  return {
    destructive: false,
    requiresApproval: true,
    cleanupFloorSeq,
    keep: entries.filter((entry) => keep.has(entry.path))
      .map((entry) => ({ ...entry, reason: keep.get(entry.path) })),
    candidates: entries.filter((entry) => !keep.has(entry.path))
      .map((entry) => ({ ...entry, reason: 'outside-retention-buckets' })),
  };
}
