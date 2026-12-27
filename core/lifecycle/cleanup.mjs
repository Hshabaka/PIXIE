// PIXIE core/lifecycle/cleanup: Guarded final-deletion cleanup: eligibility, marker proof, conditional deletes, absence verify.
// Installed by lifecycle.mjs on the shared ctx and S (the one
// mutable lifecycle state object). Cross-module calls go through
// ctx; cleanup guards are unchanged by this division.
import { parseOperation } from './records.mjs';
import { assertRecordFilename } from '../schema-registry.mjs';
import { cleanupEligible } from '../deletion-log.mjs';
import { pagePath, parsePage } from '../page.mjs';

export function installCleanup(ctx) {
  const S = ctx.state;
// knownSnapshotSeq is coverage this session already proved by
// content readback (its own snapshot creation) or by a verified
// readSnapshots. It is only a hint for where coverage should
// be: before any removal it is revalidated against a fresh
// backups/ index (above), so a since-deleted snapshot blocks
// cleanup instead of being trusted from memory. Cards and
// operations are likewise read fresh in parallel, so no guard
// is stale. The revalidation index is skipped entirely when
// there is no watermark to cover or the known coverage already
// falls short (cleanup blocks either way), and snapshot
// content is re-read only when the verified cache cannot prove
// the exact listed revision.
async function cleanup({ knownSnapshotSeq = null, knownPages = [] } = {}) {
  // Exact base revisions the session already synced prove a
  // page's deleted flag at that revision; seed the marker cache
  // so cleanup need not re-read those page contents merely to
  // prove no marker exists (live cleanup read both pages).
  for (const known of knownPages ?? []) {
    if (known?.id && known.rev && typeof known.deleted === 'boolean') {
      S.markerCache.set(pagePath(known.id), {
        rev: known.rev, deleted: known.deleted, pageId: known.id,
      });
    }
  }
  // Eligibility and blockers need only operation seqs (filename
  // index), fresh presence cards, and verified snapshot
  // coverage — all in parallel, no operation bodies. Once the
  // operation index and snapshot coverage prove cleanup is
  // potentially eligible, the pages index (marker proof) starts
  // in parallel with presence-card contents instead of serially
  // after them; a lagging-device block may therefore pay that
  // one speculative index, overlapped, while snapshot-missing
  // and empty cleanups never start it.
  const opIndexPromise = ctx.readOperationIndex();
  const presenceCardsPromise = ctx.readPresenceCards();
  // Coverage actually proven for this cleanup: a fresh verified
  // read when nothing is known, otherwise the known number
  // revalidated once the watermark is known (and only when it
  // could authorize removal). Starts as soon as the operation
  // index lands, overlapped with presence cards and the
  // speculative pages index.
  const coveragePromise = knownSnapshotSeq === null
    ? ctx.readSnapshots().then((snaps) => snaps.at(-1)?.snapshot.throughSeq ?? 0)
    : opIndexPromise.then((index) => {
      const watermark = Math.max(
        index.operations.at(-1)?.seq ?? 0, index.watermark ?? 0,
      );
      return watermark > 0 && knownSnapshotSeq >= watermark
        ? ctx.revalidateSnapshotCoverage(watermark)
        : knownSnapshotSeq;
    });
  const pagesIndexPromise = Promise.all([opIndexPromise, coveragePromise])
    .then(([index, coverage]) => {
      const latest = index.operations.at(-1)?.seq ?? 0;
      const watermark = Math.max(latest, index.watermark ?? 0);
      return watermark > 0 && coverage >= watermark
        ? ctx.listEntries('pages/') : null;
    })
    .then((entries) => ({ entries }), (error) => ({ error }));
  const [opIndex, presenceCards, snapshotSeq] = await Promise.all([
    opIndexPromise, presenceCardsPromise, coveragePromise,
  ]);
  const operations = opIndex.operations;
  const latestSeq = operations.at(-1)?.seq ?? 0;
  const watermark = Math.max(latestSeq, opIndex.watermark ?? 0);
  const active = presenceCards.filter((card) => card.active !== false);
  const lagging = active
    .filter((card) => card.appliedOp < (latestSeq || watermark))
    .map((card) => ({
      deviceId: card.deviceId, name: card.name,
      appliedOp: card.appliedOp, latestSeq: latestSeq || watermark,
    }));
  const blockers = {
    noActiveDevices: active.length === 0,
    lagging,
    snapshotSeq,
    latestSeq,
    snapshotMissing: watermark > 0 && snapshotSeq < watermark,
  };
  const eligible = operations.length
    ? cleanupEligible(operations, presenceCards, snapshotSeq) : [];
  if (operations.length && !eligible.length) {
    await pagesIndexPromise; // settle speculative index for a complete ledger
    return {
      status: 'blocked', cleanedSeqs: [],
      remainingSeqs: operations.map((op) => op.seq),
      removedPageIds: [], remainingPageIds: [], failures: [], blockers,
    };
  }
  const fullCleanup = eligible.length === operations.length
    && active.length > 0 && !lagging.length && !blockers.snapshotMissing;

  // Marker removal is final deletion: a deleted page marker is
  // removed only when its latest eligible operation is a delete
  // for that exact page. A marker whose operation append is
  // still pending elsewhere has no such proof and is retained,
  // as is an empty-log marker. Partial cleanup likewise retains
  // an eligible delete operation while its marker still exists,
  // so the proof survives until a full cleanup can use it.
  const eligibleBodies = await ctx.mapBounded(eligible, async (op) => {
    const cached = S.operationCache.get(op.path);
    if (cached && op.rev && cached.rev === op.rev) return { ...cached.op, path: op.path, rev: op.rev };
    const entry = await ctx.readListed(op.path, 'operation', op.rev);
    if (!entry) return null;
    const body = assertRecordFilename('operation', op.path, parseOperation(entry.text));
    S.operationCache.set(op.path, { rev: entry.rev, op: body });
    return { ...body, path: op.path, rev: entry.rev };
  }, 8);
  const latestEligibleByPage = new Map();
  for (const op of eligibleBodies.filter(Boolean)) {
    if (!latestEligibleByPage.has(op.pageId)
        || op.seq > latestEligibleByPage.get(op.pageId).seq) {
      latestEligibleByPage.set(op.pageId, op);
    }
  }
  let markers = [];
  let deletedMarkerIds = new Set();
  if (operations.length && watermark > 0
      && (fullCleanup || eligibleBodies.some((op) => op?.type === 'delete'))) {
    const speculative = await pagesIndexPromise;
    if (speculative.error) throw speculative.error;
    const pageEntries = speculative.entries ?? await ctx.listEntries('pages/');
    const eligibleDeleteIds = new Set(eligibleBodies
      .filter((op) => op?.type === 'delete').map((op) => op.pageId));
    const candidateEntries = pageEntries.filter(({ path }) =>
      eligibleDeleteIds.has(path.slice('pages/'.length, -'.json'.length)));
    const deleted = (await ctx.mapBounded(candidateEntries, async ({ path, rev }) => {
      const cached = S.markerCache.get(path);
      if (cached && rev && cached.rev === rev) {
        return cached.deleted ? { path, rev, pageId: cached.pageId } : null;
      }
      let entry;
      try {
        entry = await ctx.readListed(path, 'page', rev);
      } catch (error) {
        if (error?.code !== 'listed-vanished') throw error;
        S.markerCache.delete(path);
        return null; // marker already absent: final deletion proof
      }
      const page = parsePage(entry.text);
      S.markerCache.set(path, { rev: entry.rev, deleted: page.deleted, pageId: page.id });
      return page.deleted && pagePath(page.id) === path
        ? { path, rev: entry.rev, pageId: page.id } : null;
    }, 8)).filter(Boolean);
    deletedMarkerIds = new Set(deleted.map((marker) => marker.pageId));
    if (fullCleanup) {
      markers = deleted.filter((marker) =>
        latestEligibleByPage.get(marker.pageId)?.type === 'delete');
    }
  } else {
    await pagesIndexPromise; // settle speculative index for a complete ledger
  }
  const removableOps = eligible.filter((op) => {
    if (fullCleanup) return true;
    const body = eligibleBodies.find((item) => item?.seq === op.seq);
    return !(body?.type === 'delete' && deletedMarkerIds.has(body.pageId));
  });
  if (!operations.length && !markers.length) {
    return {
      status: 'nothing', cleanedSeqs: [], remainingSeqs: [],
      removedPageIds: [], remainingPageIds: [], failures: [], blockers,
    };
  }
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
  const attemptRemovals = async (removals) => {
    const attempted = await ctx.mapBounded(removals, async (removal) => {
      try {
        await ctx.store.remove(removal.path, removal.rev, { verify: false });
        return { ...removal, removed: true };
      } catch (error) {
        return {
          ...removal, removed: false,
          reason: error?.code ?? error?.message ?? String(error),
        };
      }
    }, 8);
    return attempted;
  };
  const verifyAbsent = async (attempted, prefix) => {
    const claimed = attempted.filter((removal) => removal.removed);
    if (!claimed.length) return attempted;
    const stillListed = new Set((await ctx.listEntries(prefix))
      .map((entry) => entry.path));
    return attempted.map((removal) => (removal.removed && stillListed.has(removal.path)
      ? { ...removal, removed: false, reason: 'delete-unverified' }
      : removal));
  };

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
  const cleanedSet = new Set(cleanedSeqs);
  const remainingSeqs = operations
    .filter((op) => !cleanedSet.has(op.seq)).map((op) => op.seq);
  if (!failures.length) ctx.pruneCache(S.markerCache, new Set());
  return {
    status: failures.length || remainingSeqs.length ? 'partial' : 'cleaned',
    cleanedSeqs,
    remainingSeqs,
    removedPageIds,
    remainingPageIds,
    failures,
    blockers,
  };
}
  Object.assign(ctx, { cleanup });
}
