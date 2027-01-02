// PIXIE core/lifecycle/snapshots-read: Snapshot filename index, content-verified snapshot reads, and operation index.
// Installed by lifecycle.mjs on the shared ctx and S (the one
// mutable lifecycle state object). Cross-module calls go through
// ctx; cleanup guards are unchanged by this division.
import { SEQUENCE_PATH, SEQUENCE_ERROR, OPERATION_PATH, SNAPSHOT_PATH, snapshotIndexEntry, parseSnapshot } from './records.mjs';
import { RECORD_SCHEMAS } from '../schema-registry.mjs';

// ctx-contract: requires=listEntries,mapBounded,pruneCache,readListed,state install-requires=state provides=readOperationIndex,readSnapshotIndex,readSnapshots
export function installSnapshotsRead(ctx) {
  const S = ctx.state;
// Filename/revision index of prior snapshots: no content reads.
// throughSeq here is the filename claim, not yet proof.
async function readSnapshotIndex() {
  const entries = (await ctx.listEntries('backups/'))
    .filter((entry) => SNAPSHOT_PATH.test(entry.path))
    .map((entry) => snapshotIndexEntry(entry));
  ctx.pruneCache(S.snapshotCache, new Set(entries.map((entry) => entry.path)));
  S.snapshotIndexCache = entries;
  return entries.sort((a, b) => (a.throughSeq ?? -1) - (b.throughSeq ?? -1)
    || String(a.path).localeCompare(String(b.path)));
}

// Coverage proof without reading every snapshot body: rank by
// the filename claim, then read contents from the highest claim
// down only until one verifies at or above every remaining
// claim. Normally that is exactly one content read (zero when
// its revision is cached); a lying or malformed highest file
// falls through to the next candidate instead of inflating or
// blocking coverage. Unverified entries keep their filename
// claim marked indexed, for retention ranking only; the last
// entry's throughSeq is always content-verified, which is the
// value cleanup and the watermark rely on.
async function readSnapshots({ verifyAll = false, index: prefetchedIndex = null } = {}) {
  const index = prefetchedIndex ?? await ctx.readSnapshotIndex();
  const byPath = new Map(index.map((entry) => [entry.path, {
    path: entry.path,
    rev: entry.rev,
    snapshot: {
      kind: 'proof-snapshot',
      throughSeq: entry.throughSeq ?? 0,
      createdAt: entry.createdAt,
      indexed: true,
    },
  }]));
  const claim = (entry) => entry.throughSeq ?? Number.MAX_SAFE_INTEGER;
  const candidates = [...index].sort((a, b) =>
    claim(b) - claim(a) || String(b.path).localeCompare(String(a.path)));
  let verifiedThrough = -1;
  // Retention deletes by rank, so it verifies every snapshot
  // body (bounded parallel, revision-cached) instead of trusting
  // filename claims: a renamed file must never hide the snapshot
  // covering an incomplete deletion. Ordinary cleanup keeps the
  // one-content-read coverage proof above.
  async function verifyCandidate(candidate) {
    const cached = S.snapshotCache.get(candidate.path);
    let snapshot = cached && candidate.rev && cached.rev === candidate.rev
      ? cached.snapshot : null;
    let rev = candidate.rev;
    if (!snapshot) {
      let entry;
      try {
        entry = await ctx.readListed(candidate.path, 'snapshot', candidate.rev);
      } catch (error) {
        if (error?.code !== 'listed-vanished') throw error;
        byPath.set(candidate.path, {
          path: candidate.path, rev: candidate.rev,
          snapshot: { kind: 'proof-snapshot', throughSeq: 0, createdAt: candidate.createdAt, indexed: true, vanished: true },
        });
        return;
      }
      rev = entry.rev;
      try {
        snapshot = parseSnapshot(entry.text);
      } catch {
        // A malformed snapshot proves no coverage; it must not
        // block cleanup or hide a valid covering snapshot.
        byPath.set(candidate.path, {
          path: candidate.path, rev,
          snapshot: { kind: 'proof-snapshot', throughSeq: 0, createdAt: candidate.createdAt, indexed: true, malformed: true },
        });
        return;
      }
      S.snapshotCache.set(candidate.path, { rev, snapshot });
    }
    byPath.set(candidate.path, { path: candidate.path, rev, snapshot, verified: true });
    verifiedThrough = Math.max(verifiedThrough, snapshot.throughSeq);
  }
  if (verifyAll) {
    await ctx.mapBounded(candidates, verifyCandidate, 8);
  } else {
    for (const candidate of candidates) {
      if (candidate.throughSeq !== null
          && candidate.throughSeq <= verifiedThrough) break;
      await verifyCandidate(candidate);
    }
  }
  return [...byPath.values()]
    .sort((a, b) => a.snapshot.throughSeq - b.snapshot.throughSeq
      || String(a.path).localeCompare(String(b.path)));
}

// Operation filename/revision index plus the sequence watermark.
// Operation bodies are never read here: seq comes from the
// filename, and the sequence content is read only when its
// listed revision differs from the cached allocation point.
async function readOperationIndex() {
  const entries = await ctx.listEntries('trash/');
  const operations = entries
    .map((entry) => {
      const match = OPERATION_PATH.exec(entry.path);
      return match ? { seq: Number(match[1]), path: entry.path, rev: entry.rev ?? null } : null;
    })
    .filter(Boolean)
    .sort((a, b) => a.seq - b.seq);
  const sequenceListed = entries.find((entry) => entry.path === SEQUENCE_PATH) ?? null;
  let watermark = operations.at(-1)?.seq ?? 0;
  if (sequenceListed && sequenceListed.rev !== S.sequenceCache?.rev) {
    const sequenceEntry = await ctx.readListed(SEQUENCE_PATH, 'operation-sequence', sequenceListed.rev);
    if (!sequenceEntry) throw new Error('operation sequence vanished while reading index');
    const raw = JSON.parse(sequenceEntry.text);
    if (raw.schema !== undefined && !RECORD_SCHEMAS.sequence.readable.includes(raw.schema)
        || !Number.isInteger(raw.nextSeq) || raw.nextSeq < 1) throw new Error(SEQUENCE_ERROR);
    watermark = Math.max(watermark, raw.nextSeq - 1);
    S.sequenceCache = {
      id: sequenceEntry.id ?? sequenceListed.id ?? null,
      nextSeq: Math.max(raw.nextSeq, watermark + 1),
      rev: sequenceEntry.rev,
    };
  } else if (S.sequenceCache) {
    watermark = Math.max(watermark, S.sequenceCache.nextSeq - 1);
  }
  return { operations, watermark, sequenceListed: Boolean(sequenceListed), entries };
}
  Object.assign(ctx, { readSnapshotIndex, readSnapshots, readOperationIndex });
}
