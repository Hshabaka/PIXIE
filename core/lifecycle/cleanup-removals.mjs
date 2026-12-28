// PIXIE core/lifecycle/cleanup-removals: the removal pass, in the one order
// that converges. Markers go first and their absence is verified with one
// scoped index; operation records are removed only after every marker is proven
// gone, so a marker failure retains every operation record as its proof. Each
// phase's deletes stay bounded-parallel at 8.
export async function attemptRemovals(ctx, removals) {
  return ctx.mapBounded(removals, async (removal) => {
    try {
      await ctx.store.remove(removal.path, removal.rev, { verify: false });
      return { ...removal, removed: true };
    } catch (error) {
      return {
        ...removal,
        removed: false,
        reason: error?.code ?? error?.message ?? String(error),
      };
    }
  }, 8);
}

// A delete only counts when the record is gone from the index afterwards.
export async function verifyAbsent(ctx, attempted, prefix) {
  const claimed = attempted.filter((removal) => removal.removed);
  if (!claimed.length) return attempted;
  const stillListed = new Set((await ctx.listEntries(prefix)).map((entry) => entry.path));
  return attempted.map((removal) => (removal.removed && stillListed.has(removal.path)
    ? { ...removal, removed: false, reason: 'delete-unverified' }
    : removal));
}

export async function removeMarkers(ctx, S, markers) {
  if (!markers.length) return { markerResults: [], failures: [] };
  const markerResults = await verifyAbsent(ctx, await attemptRemovals(ctx,
    markers.map((marker) => ({
      path: marker.path, rev: marker.rev, pageId: marker.pageId, seq: null,
    }))), 'pages/');
  const failures = [];
  for (const result of markerResults) {
    if (result.removed) S.markerCache.delete(result.path);
    else failures.push({
      path: result.path, pageId: result.pageId, seq: null, reason: result.reason,
    });
  }
  return { markerResults, failures };
}

// Operation records are removed only when no marker survived this round.
export async function removeOperations(ctx, S, { removableOps, remainingPageIds }) {
  if (remainingPageIds.length || !removableOps.length) {
    return { opResults: [], failures: [] };
  }
  const opResults = await verifyAbsent(ctx, await attemptRemovals(ctx,
    removableOps.map((op) => ({
      path: op.path, rev: op.rev, pageId: null, seq: op.seq,
    }))), 'trash/');
  const failures = [];
  for (const result of opResults) {
    if (result.removed) S.operationCache.delete(result.path);
    else failures.push({
      path: result.path, pageId: null, seq: result.seq, reason: result.reason,
    });
  }
  return { opResults, failures };
}
