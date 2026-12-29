// PIXIE core/lifecycle/cleanup-removals: the removal engine cleanup uses - a bounded parallel delete pass, then one scoped index that proves the deletes really landed.
// Extracted from cleanup.mjs. The store, the bounded map and the index
// reader are passed in, so the ordering guarantees stay readable here.
export function createRemovalEngine({ store, mapBounded, listEntries }) {
  const attemptRemovals = async (removals) => mapBounded(removals, async (removal) => {
    try {
      await store.remove(removal.path, removal.rev, { verify: false });
      return { ...removal, removed: true };
    } catch (error) {
      return {
        ...removal, removed: false,
        reason: error?.code ?? error?.message ?? String(error),
      };
    }
  }, 8);

  const verifyAbsent = async (attempted, prefix) => {
    const claimed = attempted.filter((removal) => removal.removed);
    if (!claimed.length) return attempted;
    const stillListed = new Set((await listEntries(prefix)).map((entry) => entry.path));
    return attempted.map((removal) => (removal.removed && stillListed.has(removal.path)
      ? { ...removal, removed: false, reason: 'delete-unverified' }
      : removal));
  };

  return { attemptRemovals, verifyAbsent };
}

// The removal order itself: markers first and proven absent, then the
// operation records that are no longer needed as proof. A marker failure
// retains every operation record, so a later cleanup retries the same full
// cleanup instead of stranding a marker whose delete op was already removed.
export async function removeInOrder({ engine, markers, removableOps, operations, S }) {
  // Removal order is the convergence guarantee. Markers go
  // first and their absence is verified with one scoped pages/
  // index; operation records are removed only after every
  // marker is proven gone. A marker failure (rejected delete or
  // still listed afterwards) therefore retains every operation
  // record as its proof, so a later cleanup retries the same
  // full cleanup instead of stranding a marker whose eligible
  // delete op was already removed in parallel. An operation
  // failure after the markers are gone likewise converges: the
  // next cleanup finds no marker and removes the remaining ops.
  // Partial progress is reported explicitly (status 'partial',
  // named failures, only verified removals claimed) rather
  // than thrown after some deletes already landed. Request
  // count is unchanged: the same deletes plus one pages/ and
  // one trash/ verification index, sequenced instead of
  // parallel; each phase's deletes stay bounded-parallel at 8.
  const failures = [];
  const { attemptRemovals, verifyAbsent } = engine;

  const markerResults = markers.length
    ? await verifyAbsent(await attemptRemovals(
      markers.map((marker) => ({
        path: marker.path, rev: marker.rev, pageId: marker.pageId, seq: null,
      })),
    ), 'pages/')
    : [];
  for (const result of markerResults) {
    if (result.removed) S.markerCache.delete(result.path);
    else failures.push({ path: result.path, pageId: result.pageId, seq: null, reason: result.reason });
  }
  const removedPageIds = markerResults.filter((r) => r.removed).map((r) => r.pageId);
  const remainingPageIds = markerResults.filter((r) => !r.removed).map((r) => r.pageId);

  // Any marker failure retains all operation records this round.
  const opResults = !remainingPageIds.length && removableOps.length
    ? await verifyAbsent(await attemptRemovals(
      removableOps.map((op) => ({
        path: op.path, rev: op.rev, pageId: null, seq: op.seq,
      })),
    ), 'trash/')
    : [];
  for (const result of opResults) {
    if (result.removed) S.operationCache.delete(result.path);
    else failures.push({ path: result.path, pageId: null, seq: result.seq, reason: result.reason });
  }
  const cleanedSeqs = opResults.filter((r) => r.removed).map((r) => r.seq);
  return { failures, removedPageIds, remainingPageIds, cleanedSeqs };
}
