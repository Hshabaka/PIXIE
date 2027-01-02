// PIXIE core/lifecycle/cleanup-inputs: the fresh reads one cleanup round needs - operation index, presence cards, verified snapshot coverage - overlapped, with the pages index started only once removal is possible.
// Extracted from cleanup.mjs. Every reader is taken from ctx, so the
// overlap rules can be read without the removal logic around them.
// Exact base revisions the session already synced prove a page's deleted flag
// at that revision, so cleanup need not re-read those page contents merely to
// prove no marker exists.
// ctx-contract: requires=listEntries,readOperationIndex,readPresenceCards,readSnapshots,revalidateSnapshotCoverage install-requires=- provides=-
export function seedMarkerCache({ S, knownPages, pagePath }) {
  for (const known of knownPages ?? []) {
    if (known?.id && known.rev && typeof known.deleted === 'boolean') {
      S.markerCache.set(pagePath(known.id), {
        rev: known.rev, deleted: known.deleted, pageId: known.id,
      });
    }
  }
}

export function createCleanupInputs(ctx) {
  const pagesIndexFor = (index, coverage) => {
    const latest = index.operations.at(-1)?.seq ?? 0;
    const watermark = Math.max(latest, index.watermark ?? 0);
    return watermark > 0 && coverage >= watermark
      ? ctx.listEntries('pages/') : null;
  };

  return async function readCleanupInputs({ knownSnapshotSeq }) {
    const opIndexPromise = ctx.readOperationIndex();
    const presenceCardsPromise = ctx.readPresenceCards();
    const coveragePromise = knownSnapshotSeq === null
      ? ctx.readSnapshots().then((snaps) => snaps.at(-1)?.snapshot.throughSeq ?? 0)
      : opIndexPromise.then((index) => {
        const watermark = Math.max(index.operations.at(-1)?.seq ?? 0, index.watermark ?? 0);
        return watermark > 0 && knownSnapshotSeq >= watermark
          ? ctx.revalidateSnapshotCoverage(watermark)
          : knownSnapshotSeq;
      });
    const pagesIndexPromise = Promise.all([opIndexPromise, coveragePromise])
      .then(([index, coverage]) => pagesIndexFor(index, coverage))
      .then((entries) => ({ entries }), (error) => ({ error }));
    const [opIndex, presenceCards, snapshotSeq] = await Promise.all([
      opIndexPromise, presenceCardsPromise, coveragePromise,
    ]);
    return { opIndex, presenceCards, snapshotSeq, pagesIndexPromise };
  };
}

// The blockers a cleanup round reports, and the derived numbers the rest of
// the round needs: operations, the watermark, the active devices and the
// devices still behind the latest operation.
export function describeLedger({ opIndex, presenceCards, snapshotSeq }) {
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
  return {
    operations, latestSeq, watermark, active, lagging,
    blockers: {
      noActiveDevices: active.length === 0,
      lagging,
      snapshotSeq,
      latestSeq,
      snapshotMissing: watermark > 0 && snapshotSeq < watermark,
    },
  };
}
