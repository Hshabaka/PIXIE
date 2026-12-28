// PIXIE core/lifecycle/cleanup-evidence: what a cleanup may act on. Seeds the
// marker cache from the pages this session already synced, starts the four
// reads cleanup needs (operation index, presence cards, snapshot coverage, and
// the speculative pages index), and turns them into blockers and eligible
// operations. Pure wiring over ctx: no deletion happens here.
import { cleanupEligible } from '../deletion-log.mjs';
import { pagePath } from '../page.mjs';

// Exact base revisions the session already synced prove a page's deleted flag
// at that revision, so cleanup need not re-read those page contents merely to
// prove no marker exists.
export function seedMarkers(S, knownPages) {
  for (const known of knownPages ?? []) {
    if (known?.id && known.rev && typeof known.deleted === 'boolean') {
      S.markerCache.set(pagePath(known.id), {
        rev: known.rev, deleted: known.deleted, pageId: known.id,
      });
    }
  }
}

// Coverage proven for this cleanup: a fresh verified read when nothing is
// known, otherwise the known number revalidated once the watermark is known
// (and only when it could authorize removal).
function startCoverage(ctx, opIndexPromise, knownSnapshotSeq) {
  return knownSnapshotSeq === null
    ? ctx.readSnapshots().then((snaps) => snaps.at(-1)?.snapshot.throughSeq ?? 0)
    : opIndexPromise.then((index) => {
      const watermark = Math.max(index.operations.at(-1)?.seq ?? 0, index.watermark ?? 0);
      return watermark > 0 && knownSnapshotSeq >= watermark
        ? ctx.revalidateSnapshotCoverage(watermark)
        : knownSnapshotSeq;
    });
}

// Once the operation index and snapshot coverage prove cleanup is potentially
// eligible, the pages index starts in parallel with presence-card contents
// instead of serially after them; a lagging-device block may pay that one
// speculative index, overlapped, while snapshot-missing and empty cleanups
// never start it.
export function startEvidence(ctx, knownSnapshotSeq) {
  const opIndexPromise = ctx.readOperationIndex();
  const presenceCardsPromise = ctx.readPresenceCards();
  const coveragePromise = startCoverage(ctx, opIndexPromise, knownSnapshotSeq);
  const pagesIndexPromise = Promise.all([opIndexPromise, coveragePromise])
    .then(([index, coverage]) => {
      const watermark = Math.max(index.operations.at(-1)?.seq ?? 0, index.watermark ?? 0);
      return watermark > 0 && coverage >= watermark ? ctx.listEntries('pages/') : null;
    })
    .then((entries) => ({ entries }), (error) => ({ error }));
  return { opIndexPromise, presenceCardsPromise, coveragePromise, pagesIndexPromise };
}

// Blockers and eligible operations from the fresh evidence. Only operation
// seqs, presence cards and verified coverage are needed here: no operation
// bodies.
export function readVerdict({ operations, presenceCards, snapshotSeq, watermark }) {
  const latestSeq = operations.at(-1)?.seq ?? 0;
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
  const fullCleanup = eligible.length === operations.length
    && active.length > 0 && !lagging.length && !blockers.snapshotMissing;
  return { blockers, eligible, fullCleanup, active, watermark };
}
