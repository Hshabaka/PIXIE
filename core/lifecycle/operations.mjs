// PIXIE core/lifecycle/operations: Numbered delete/restore operation reads, sequence allocation, and append.
// Installed by lifecycle.mjs on the shared ctx and S (the one
// mutable lifecycle state object). Cross-module calls go through
// ctx; cleanup guards are unchanged by this division.
import { SEQUENCE_PATH, SEQUENCE_ERROR, OPERATION_PATH, presencePath, operationPath, serializeOperation, parseOperation, isRevMismatch, jsonText } from './records.mjs';
import { assertRecordFilename, SEQUENCE_SCHEMA, RECORD_SCHEMAS, recordIdFromPath } from '../schema-registry.mjs';

// ctx-contract: requires=listEntries,mapBounded,now,pruneCache,readListed,state,store install-requires=state provides=allocateOperation,appendAllocatedOperation,appendOperation,readOperations,warmSequenceCache
export function installOperations(ctx) {
  const S = ctx.state;
async function readOperations(prefetchedEntries = null) {
  const entries = prefetchedEntries ?? await ctx.listEntries('trash/');
  const operationEntries = entries.filter((entry) => OPERATION_PATH.test(entry.path));
  const sequenceListed = entries.find((entry) => entry.path === SEQUENCE_PATH) ?? null;
  const [operations, sequenceEntry] = await Promise.all([
    ctx.mapBounded(operationEntries, async ({ path, rev }) => {
      const cached = S.operationCache.get(path);
      if (cached && rev && cached.rev === rev) return { ...cached.op, path, rev };
      const entry = await ctx.readListed(path, 'operation', rev);
      if (!entry) return null;
      const op = assertRecordFilename('operation', path, parseOperation(entry.text));
      if (op.seq !== recordIdFromPath('operation', path)) {
        throw new Error(`operation sequence mismatch: ${path}`);
      }
      S.operationCache.set(path, { rev: entry.rev, op });
      return { ...op, path, rev: entry.rev };
    }, 8),
    sequenceListed && sequenceListed.rev !== S.sequenceCache?.rev
      ? ctx.readListed(SEQUENCE_PATH, 'operation-sequence', sequenceListed.rev) : null,
  ]);
  const sorted = operations.filter(Boolean).sort((a, b) => a.seq - b.seq);
  ctx.pruneCache(S.operationCache, new Set(sorted.map((op) => op.path)));
  if (sequenceEntry) {
    const raw = JSON.parse(sequenceEntry.text);
    if (raw.schema !== undefined && !RECORD_SCHEMAS.sequence.readable.includes(raw.schema)
        || !Number.isInteger(raw.nextSeq) || raw.nextSeq < 1) throw new Error(SEQUENCE_ERROR);
    S.sequenceCache = {
      id: sequenceEntry.id ?? sequenceListed?.id ?? null,
      nextSeq: Math.max(raw.nextSeq, (sorted.at(-1)?.seq ?? 0) + 1),
      rev: sequenceEntry.rev,
    };
  }
  return sorted;
}

// The sequence file is the allocation point. Conditional writes
// serialize concurrent appends; a crash or a page write that
// fails after allocation may leave a harmless gap, but a
// sequence is never reused after cleanup. Allocation and the
// operation record are separate steps so a caller can overlap
// allocation with the page PUT after the device-active guard,
// then create the record only for a proven transition. The
// persisted sequence id+revision makes warm allocation one
// conditional PUT with no resolve listing; stale id/revision
// falls back in the store and then to a fresh scoped warm.
async function warmSequenceCache() {
  if (S.sequenceCache) return { ...S.sequenceCache };
  const entries = await ctx.listEntries('trash/');
  let maxOp = 0;
  for (const entry of entries) {
    const match = OPERATION_PATH.exec(entry.path);
    if (match) maxOp = Math.max(maxOp, Number(match[1]));
  }
  const sequenceListed = entries.find((entry) => entry.path === SEQUENCE_PATH) ?? null;
  let storedNext = 1;
  let sequenceRev = null;
  let sequenceId = sequenceListed?.id ?? null;
  if (sequenceListed) {
    const sequenceEntry = await ctx.readListed(SEQUENCE_PATH, 'operation-sequence');
    if (!sequenceEntry) throw new Error('operation sequence vanished while allocating');
    const raw = JSON.parse(sequenceEntry.text);
    if (raw.schema !== undefined && !RECORD_SCHEMAS.sequence.readable.includes(raw.schema)
        || !Number.isInteger(raw.nextSeq) || raw.nextSeq < 1) throw new Error(SEQUENCE_ERROR);
    storedNext = raw.nextSeq;
    sequenceRev = sequenceEntry.rev;
    sequenceId = sequenceEntry.id ?? sequenceId;
  }
  S.sequenceCache = {
    id: sequenceId,
    nextSeq: Math.max(storedNext, maxOp + 1),
    rev: sequenceRev,
  };
  return { ...S.sequenceCache };
}

async function allocateOperation() {
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const current = S.sequenceCache ?? await ctx.warmSequenceCache();
    const seq = current.nextSeq;
    let sequenceWrite;
    try {
      sequenceWrite = await ctx.store.write(
        SEQUENCE_PATH,
        jsonText({ schema: SEQUENCE_SCHEMA, nextSeq: seq + 1 }),
        current.rev,
        {
          reason: 'operation-sequence-write-put',
          knownItemId: current.id ?? null,
        },
      );
    } catch (error) {
      if (isRevMismatch(error)) { S.sequenceCache = null; continue; }
      throw error;
    }
    S.sequenceCache = {
      id: sequenceWrite.id ?? current.id ?? null,
      nextSeq: seq + 1,
      rev: sequenceWrite.rev,
    };
    return { seq, sequence: { ...S.sequenceCache } };
  }
  throw new Error('delete/restore sequence allocation kept conflicting');
}

async function appendAllocatedOperation({ seq, type, pageId, deviceId }) {
  if (!Number.isInteger(seq) || seq < 1) throw new Error(`invalid operation sequence: ${seq}`);
  if (type !== 'delete' && type !== 'restore') throw new Error(`unknown operation: ${type}`);
  presencePath(deviceId);
  const op = { seq, type, pageId, deviceId, createdAt: ctx.now() };
  const path = operationPath(seq);
  const { rev } = await ctx.store.write(path, serializeOperation(op), null, {
    reason: 'operation-write-put',
  });
  S.operationCache.set(path, { rev, op });
  return { ...op, path, rev };
}

async function appendOperation({ type, pageId, deviceId }) {
  if (type !== 'delete' && type !== 'restore') throw new Error(`unknown operation: ${type}`);
  presencePath(deviceId);
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const allocation = await ctx.allocateOperation();
    try {
      return await ctx.appendAllocatedOperation({ seq: allocation.seq, type, pageId, deviceId });
    } catch (error) {
      // A 409 with different bytes means this number was taken
      // by a concurrent record. Sequence already advanced, so
      // reallocating leaves a gap and never reuses the number.
      // Identical bytes are adopted inside the store instead.
      if (isRevMismatch(error)) continue;
      throw error;
    }
  }
  throw new Error('delete/restore log append kept conflicting');
}
  Object.assign(ctx, { readOperations, warmSequenceCache, allocateOperation, appendAllocatedOperation, appendOperation });
}
