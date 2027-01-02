// PIXIE core/lifecycle/seeds: Persisted cache seeding/export for presence, operations, snapshots, and sequence.
// Installed by lifecycle.mjs on the shared ctx and S (the one
// mutable lifecycle state object). Cross-module calls go through
// ctx; cleanup guards are unchanged by this division.
import { SNAPSHOT_PATH, snapshotIndexEntry, presencePath, operationPath } from './records.mjs';

// ctx-contract: requires=listPresenceEntries,state install-requires=state provides=exportOperations,exportPresenceCards,exportSequence,exportSnapshotState,resolvePresenceIdentity,seedOperations,seedPresence,seedPresenceCards,seedSequence,seedSnapshotState
export function installSeeds(ctx) {
  const S = ctx.state;
// Seed the own-card cache from persisted session state so the
// fresh pre-upload check is one revision stat, not a full card
// read. The stat still runs fresh before every upload window;
// a changed revision forces a full read, so a deactivation that
// landed while the app was closed is still caught.
function seedPresence(card) {
  if (card?.deviceId && card?.rev) S.presenceCache.set(card.deviceId, card);
}
// Persisted presence cards from a prior refresh/snapshot/
// cleanup: a fresh devices index revision match proves the
// cached card exact, so its content is not re-read. A changed
// revision always forces a fresh content read.
function seedPresenceCards(cards) {
  for (const card of cards ?? []) ctx.seedPresence(card);
}
function exportPresenceCards() {
  return [...S.presenceCache.values()];
}
function seedOperations(operations) {
  for (const op of operations ?? []) {
    if (Number.isInteger(op?.seq) && op.rev && op.type && op.pageId) {
      S.operationCache.set(operationPath(op.seq), {
        rev: op.rev,
        op: { seq: op.seq, type: op.type, pageId: op.pageId, deviceId: op.deviceId, createdAt: op.createdAt },
      });
    }
  }
}
function exportOperations() {
  return [...S.operationCache.entries()].map(([path, entry]) => ({
    ...entry.op, path, rev: entry.rev,
  }));
}
// One scoped devices index to learn the own card's item id
// before an acknowledgement write, started by the session in
// parallel with the watermark check so a pre-upgrade persisted
// card without an id does not pay presence-resolve-index
// serially after it. Only an exact revision match seeds the id;
// a changed card is left for the fresh read/write guard.
async function resolvePresenceIdentity(deviceId, expectedRev = null) {
  const entries = await ctx.listPresenceEntries();
  const entry = entries.find((item) => item.path === presencePath(deviceId)) ?? null;
  if (!entry) return null;
  const cached = S.presenceCache.get(deviceId);
  if (cached && (!expectedRev || entry.rev === expectedRev)) {
    const card = { ...cached, id: entry.id ?? cached.id ?? null, rev: entry.rev ?? cached.rev };
    S.presenceCache.set(deviceId, card);
    return card;
  }
  return { deviceId, path: entry.path, rev: entry.rev, id: entry.id ?? null };
}
// Persisted snapshot index + content-verified coverage. The
// index lets a later snapshot skip the backups/ listing; the
// coverage lets cleanup skip snapshot content only when a fresh
// backups/ listing proves the same path at the same revision.
// A moved/deleted snapshot therefore forces a fresh read and can
// never inflate cleanup coverage.
function seedSnapshotState(state) {
  if (Array.isArray(state?.index)) {
    const entries = state.index
      .filter((entry) => typeof entry?.path === 'string' && SNAPSHOT_PATH.test(entry.path))
      .map((entry) => snapshotIndexEntry(entry));
    if (entries.length) S.snapshotIndexCache = entries;
  }
  for (const entry of state?.coverage ?? []) {
    if (typeof entry?.path === 'string' && SNAPSHOT_PATH.test(entry.path)
        && typeof entry.rev === 'string' && entry.rev
        && Number.isInteger(entry.throughSeq) && entry.throughSeq >= 0) {
      S.snapshotCache.set(entry.path, {
        rev: entry.rev,
        snapshot: {
          kind: 'proof-snapshot', throughSeq: entry.throughSeq,
          createdAt: typeof entry.createdAt === 'string' ? entry.createdAt : null,
        },
      });
    }
  }
}
function exportSnapshotState() {
  return {
    index: (S.snapshotIndexCache ?? []).map(({ path, rev, throughSeq, createdAt }) => (
      { path, rev, throughSeq, createdAt }
    )),
    coverage: [...S.snapshotCache.entries()].map(([path, entry]) => ({
      path, rev: entry.rev,
      throughSeq: entry.snapshot.throughSeq ?? 0,
      createdAt: entry.snapshot.createdAt ?? null,
    })),
  };
}
function seedSequence(sequence) {
  if (Number.isInteger(sequence?.nextSeq) && sequence.nextSeq >= 1 && sequence.rev) {
    S.sequenceCache = {
      id: typeof sequence.id === 'string' && sequence.id ? sequence.id : null,
      nextSeq: sequence.nextSeq,
      rev: sequence.rev,
    };
  }
}
function exportSequence() {
  return S.sequenceCache ? { ...S.sequenceCache } : null;
}
  Object.assign(ctx, { seedPresence, seedPresenceCards, exportPresenceCards, seedOperations, exportOperations, resolvePresenceIdentity, seedSnapshotState, exportSnapshotState, seedSequence, exportSequence });
}
