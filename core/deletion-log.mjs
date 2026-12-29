// PIXIE core: numbered deletion/restore log + device presence.
// Permanent delete and restore are numbered operations behind the
// scenes, never a new visible bin. Each device has one presence
// card recording the last operation it applied. An operation may be
// cleaned up only after every active device applied it AND a
// snapshot taken after it exists. A deactivated device no longer
// blocks cleanup; its edits are never pulled again.
// ISO week key in UTC ('2026-W52'), so one week keeps one snapshot
// whatever day of it the snapshot was taken.
function isoWeekKey(iso) {
  const ms = Date.parse(iso ?? '');
  if (!Number.isFinite(ms)) return null;
  const date = new Date(ms);
  const day = (date.getUTCDay() + 6) % 7;
  date.setUTCDate(date.getUTCDate() - day + 3);
  const firstThursday = new Date(Date.UTC(date.getUTCFullYear(), 0, 4));
  const week = 1 + Math.round((date - firstThursday) / (7 * 24 * 3600 * 1000));
  return `${date.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}

export function cleanupEligible(log, presenceCards, snapshotSeq) {
  const active = presenceCards.filter((card) => card.active !== false);
  if (!active.length) return [];
  const floor = Math.min(...active.map((card) => card.appliedOp ?? 0), snapshotSeq ?? 0);
  return log.filter((op) => op.seq <= floor);
}

// Approved snapshot retention (2026-12-27): keep the latest four
// weekly snapshots, then one snapshot per calendar month for six
// months. The newest snapshot always keeps. The newest snapshot
// covering an incomplete deletion (protectedThroughSeq) also
// always keeps, even when it falls outside both buckets, so
// retention can never remove the coverage cleanup still relies
// on. Undated or malformed snapshots keep: retention deletes only
// snapshots it can rank with confidence. This pure plan deletes
// nothing; lifecycle executes candidates with conditional deletes.
export function snapshotRetentionPlan(snapshots, {
  cleanupFloorSeq = 0,
  protectedThroughSeq = cleanupFloorSeq,
  weeklyKeep = 4,
  monthlyMonths = 6,
  now = new Date(),
} = {}) {
  const entries = [...(snapshots ?? [])]
    .map((entry) => ({
      path: entry.path,
      rev: entry.rev ?? null,
      throughSeq: entry.snapshot?.throughSeq ?? entry.throughSeq ?? 0,
      createdAt: entry.snapshot?.createdAt ?? entry.createdAt ?? null,
      malformed: Boolean(entry.snapshot?.malformed ?? entry.malformed),
    }))
    .sort((a, b) => String(a.createdAt ?? '').localeCompare(String(b.createdAt ?? ''))
      || a.throughSeq - b.throughSeq
      || String(a.path).localeCompare(String(b.path)));
  const keep = new Map();
  const mark = (entry, reason) => {
    if (entry && !keep.has(entry.path)) keep.set(entry.path, reason);
  };
  const dated = entries.filter((entry) => !entry.malformed
    && Number.isFinite(Date.parse(entry.createdAt ?? '')));
  const datedSet = new Set(dated);
  for (const entry of entries) {
    if (!datedSet.has(entry)) mark(entry, entry.malformed ? 'malformed-keep' : 'undated-keep');
  }
  if (protectedThroughSeq > 0) {
    mark([...dated].reverse().find((entry) => entry.throughSeq >= protectedThroughSeq),
      'incomplete-deletion-coverage');
  }
  mark(dated.at(-1), 'latest');
  // Latest four weekly snapshots: the newest snapshot in each of the last
  // four ISO weeks. Taking the four newest outright kept four snapshots
  // taken on one day and dropped the earlier weeks entirely.
  const weeks = new Set();
  for (const entry of [...dated].reverse()) {
    if (weeks.size >= Math.max(0, weeklyKeep)) break;
    const week = isoWeekKey(entry.createdAt);
    if (!week || weeks.has(week)) continue;
    weeks.add(week);
    mark(entry, 'weekly');
  }
  // Then one per calendar month (UTC, matching snapshot stamps)
  // for the last six months: newest snapshot in each month.
  const nowMs = now instanceof Date ? now.getTime() : Date.parse(now);
  if (Number.isFinite(nowMs) && monthlyMonths > 0) {
    const cutoff = new Date(nowMs);
    cutoff.setUTCMonth(cutoff.getUTCMonth() - monthlyMonths);
    const months = new Set();
    for (const entry of [...dated].reverse()) {
      const at = Date.parse(entry.createdAt);
      if (at < cutoff.getTime()) continue;
      const month = entry.createdAt.slice(0, 7);
      if (!months.has(month)) {
        months.add(month);
        mark(entry, 'monthly');
      }
    }
  }
  return {
    destructive: true,
    requiresApproval: false,
    policy: 'latest-4-weekly+monthly-6; incomplete-deletion coverage always kept',
    cleanupFloorSeq,
    protectedThroughSeq,
    keep: entries.filter((entry) => keep.has(entry.path))
      .map((entry) => ({ ...entry, reason: keep.get(entry.path) })),
    candidates: entries.filter((entry) => !keep.has(entry.path))
      .map((entry) => ({ ...entry, reason: 'outside-retention' })),
  };
}
