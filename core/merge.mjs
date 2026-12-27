// PIXIE core: three-way line/page merge.
// base = last synced version both devices started from.
// A real diff (common prefix/suffix, LCS hunks, unique-anchor
// recursion for very large middles) finds inserted, deleted, and
// replaced line ranges. Non-overlapping hunks merge even when an
// insertion shifts every later index; overlapping hunks and
// same-field metadata edits conflict visibly. Independent metadata
// merges and tag/link assignments merge as three-way sets.
import { normalizePage } from './page.mjs';

function diffHunks(base, next) {
  let start = 0;
  while (start < base.length && start < next.length && base[start] === next[start]) start += 1;
  let baseEnd = base.length;
  let nextEnd = next.length;
  while (baseEnd > start && nextEnd > start && base[baseEnd - 1] === next[nextEnd - 1]) {
    baseEnd -= 1; nextEnd -= 1;
  }
  return splitEqualReplacements(diffMiddle(base, next, start, baseEnd, start, nextEnd));
}

function diffMiddle(base, next, baseStart, baseEnd, nextStart, nextEnd) {
  if (baseStart === baseEnd && nextStart === nextEnd) return [];
  if (baseStart === baseEnd) {
    return [{ start: baseStart, end: baseEnd, lines: next.slice(nextStart, nextEnd) }];
  }
  if (nextStart === nextEnd) {
    return [{ start: baseStart, end: baseEnd, lines: [] }];
  }
  const baseSize = baseEnd - baseStart;
  const nextSize = nextEnd - nextStart;
  // Exact LCS for ordinary pages. The cell bound prevents a huge
  // page turning merge into quadratic memory; larger middles use
  // unique common lines as anchors and recurse between them.
  if (baseSize * nextSize <= 1_000_000) {
    return lcsHunks(base, next, baseStart, baseEnd, nextStart, nextEnd);
  }
  const anchor = uniqueAnchor(base, next, baseStart, baseEnd, nextStart, nextEnd);
  if (!anchor) {
    return [{ start: baseStart, end: baseEnd, lines: next.slice(nextStart, nextEnd) }];
  }
  return [
    ...diffHunks(base.slice(baseStart, anchor.base), next.slice(nextStart, anchor.next))
      .map((hunk) => offsetHunk(hunk, baseStart)),
    ...diffHunks(base.slice(anchor.base + 1, baseEnd), next.slice(anchor.next + 1, nextEnd))
      .map((hunk) => offsetHunk(hunk, anchor.base + 1)),
  ];
}

// An equal-length replacement block is line-for-line substitution:
// split it so an adjacent line both sides changed identically does
// not make the whole block overlap a one-line edit on the other side.
function splitEqualReplacements(hunks) {
  return hunks.flatMap((hunk) => {
    if (hunk.end - hunk.start !== hunk.lines.length || hunk.lines.length < 2) return [hunk];
    return hunk.lines.map((line, index) => ({
      start: hunk.start + index, end: hunk.start + index + 1, lines: [line],
    }));
  });
}

function offsetHunk(hunk, offset) {
  return { start: hunk.start + offset, end: hunk.end + offset, lines: hunk.lines };
}

function uniqueAnchor(base, next, baseStart, baseEnd, nextStart, nextEnd) {
  const basePositions = new Map();
  for (let i = baseStart; i < baseEnd; i += 1) {
    const positions = basePositions.get(base[i]) ?? [];
    positions.push(i); basePositions.set(base[i], positions);
  }
  const nextPositions = new Map();
  for (let i = nextStart; i < nextEnd; i += 1) {
    const positions = nextPositions.get(next[i]) ?? [];
    positions.push(i); nextPositions.set(next[i], positions);
  }
  let best = null;
  for (const [line, positions] of basePositions) {
    const other = nextPositions.get(line);
    if (positions.length !== 1 || other?.length !== 1) continue;
    const candidate = { base: positions[0], next: other[0] };
    const score = Math.min(candidate.base - baseStart, baseEnd - candidate.base)
      + Math.min(candidate.next - nextStart, nextEnd - candidate.next);
    if (!best || score > best.score) best = { ...candidate, score };
  }
  return best;
}

function lcsHunks(base, next, baseStart, baseEnd, nextStart, nextEnd) {
  const rows = baseEnd - baseStart;
  const cols = nextEnd - nextStart;
  const lengths = Array.from({ length: rows + 1 }, () => new Uint32Array(cols + 1));
  for (let i = rows - 1; i >= 0; i -= 1) {
    for (let j = cols - 1; j >= 0; j -= 1) {
      lengths[i][j] = base[baseStart + i] === next[nextStart + j]
        ? lengths[i + 1][j + 1] + 1
        : Math.max(lengths[i + 1][j], lengths[i][j + 1]);
    }
  }
  const hunks = [];
  let i = 0;
  let j = 0;
  let open = null;
  const close = () => { if (open) hunks.push(open); open = null; };
  while (i < rows || j < cols) {
    if (i < rows && j < cols && base[baseStart + i] === next[nextStart + j]) {
      close(); i += 1; j += 1; continue;
    }
    if (!open) open = { start: baseStart + i, end: baseStart + i, lines: [] };
    if (j < cols && (i === rows || lengths[i][j + 1] >= lengths[i + 1][j])) {
      open.lines.push(next[nextStart + j]); j += 1;
    } else {
      i += 1; open.end = baseStart + i;
    }
  }
  close();
  return hunks;
}

function sameLines(left, right) {
  return left.length === right.length && left.every((line, index) => line === right[index]);
}

function hunksConflict(left, right) {
  const leftInsert = left.start === left.end;
  const rightInsert = right.start === right.end;
  if (leftInsert && rightInsert) return false; // both additions kept, local first
  if (leftInsert) return left.start > right.start && left.start < right.end;
  if (rightInsert) return right.start > left.start && right.start < left.end;
  return left.start < right.end && right.start < left.end;
}

export function mergeLines(base, local, remote) {
  const localHunks = diffHunks(base, local);
  const remoteHunks = diffHunks(base, remote);
  const conflicts = [];
  const acceptedRemote = [];
  for (const remoteHunk of remoteHunks) {
    const identical = localHunks.some((hunk) => hunk.start === remoteHunk.start
      && hunk.end === remoteHunk.end && sameLines(hunk.lines, remoteHunk.lines));
    if (identical) continue;
    const overlapping = localHunks.filter((hunk) => hunksConflict(hunk, remoteHunk));
    if (overlapping.length) {
      for (const localHunk of overlapping) {
        conflicts.push({
          line: Math.min(localHunk.start, remoteHunk.start),
          reason: 'line-conflict',
          base: base.slice(
            Math.min(localHunk.start, remoteHunk.start),
            Math.max(localHunk.end, remoteHunk.end),
          ),
          local: localHunk.lines,
          remote: remoteHunk.lines,
        });
      }
    } else acceptedRemote.push(remoteHunk);
  }
  if (conflicts.length) return { ok: false, conflicts, local, remote };

  const hunks = [
    ...localHunks.map((hunk) => ({ ...hunk, side: 0 })),
    ...acceptedRemote.map((hunk) => ({ ...hunk, side: 1 })),
  ].sort((a, b) => a.start - b.start
    || (a.start === a.end ? 0 : 1) - (b.start === b.end ? 0 : 1)
    || a.side - b.side);
  const lines = [];
  let cursor = 0;
  for (const hunk of hunks) {
    if (hunk.start > cursor) lines.push(...base.slice(cursor, hunk.start));
    lines.push(...hunk.lines);
    cursor = Math.max(cursor, hunk.end);
  }
  lines.push(...base.slice(cursor));
  return { ok: true, lines };
}

function mergeScalar(field, base, local, remote, conflicts) {
  if (local === remote) return local;
  if (local === base) return remote;
  if (remote === base) return local;
  conflicts.push({ line: -1, reason: `${field}-conflict`, base, local, remote });
  return local;
}

function mergeSet(base, local, remote) {
  const baseSet = new Set(base);
  const localSet = new Set(local);
  const remoteSet = new Set(remote);
  const kept = base.filter((tag) => localSet.has(tag) && remoteSet.has(tag));
  const additions = [
    ...local.filter((tag) => !baseSet.has(tag)),
    ...remote.filter((tag) => !baseSet.has(tag)),
  ];
  return [...new Set([...kept, ...additions])];
}

// Field values merge one value at a time: a value edited on one side
// against an untouched base takes that side, and two different values
// for the same field conflict visibly instead of one winning.
function mergeValue(tagId, fieldId, base, local, remote, conflicts) {
  if (local === remote) return local;
  if (local === base) return remote;
  if (remote === base) return local;
  conflicts.push({
    line: -1, reason: 'field-value-conflict', tagId, fieldId, base, local, remote,
  });
  return local;
}

function mergeValues(base, local, remote) {
  const conflicts = [];
  const merged = {};
  const tagIds = new Set([...Object.keys(base), ...Object.keys(local), ...Object.keys(remote)]);
  for (const tagId of tagIds) {
    const fromBase = base[tagId] ?? {};
    const left = local[tagId] ?? {};
    const right = remote[tagId] ?? {};
    const group = {};
    const fieldIds = new Set([
      ...Object.keys(fromBase), ...Object.keys(left), ...Object.keys(right),
    ]);
    for (const fieldId of fieldIds) {
      const value = mergeValue(tagId, fieldId,
        fromBase[fieldId] ?? null, left[fieldId] ?? null, right[fieldId] ?? null, conflicts);
      if (value !== null && value !== undefined) group[fieldId] = value;
    }
    if (Object.keys(group).length) merged[tagId] = group;
  }
  return { conflicts, values: merged };
}

function pageContentChanged(editor, base) {
  const fields = (page) => ({
    title: page.title, lines: page.lines, tags: page.tags, date: page.date,
    icon: page.icon, color: page.color, parentId: page.parentId, order: page.order,
    tabId: page.tabId, links: page.links, taskDone: page.taskDone,
    reminderAt: page.reminderAt, repeat: page.repeat, values: page.values,
  });
  return JSON.stringify(fields(editor)) !== JSON.stringify(fields(base));
}

export function mergePages(baseInput, localInput, remoteInput) {
  const base = normalizePage(baseInput);
  const local = normalizePage(localInput);
  const remote = normalizePage(remoteInput);
  if (local.deleted !== remote.deleted && !base.deleted) {
    // Delete versus edit: only the deleter changed the flag, so a
    // content edit on the other side conflicts visibly. Against an
    // idle side the deleter's own version (including any edit made
    // while deleting) is the only changed one and is kept whole.
    const deleter = local.deleted ? local : remote;
    const editor = local.deleted ? remote : local;
    if (pageContentChanged(editor, base)) {
      return { ok: false, conflicts: [{ line: -1, reason: 'delete-vs-edit' }], local, remote };
    }
    return { ok: true, page: { ...deleter, deleted: true } };
  }
  // Base deleted and the flags differ means one side restored
  // while the other stayed deleted (possibly editing meanwhile).
  // The restore is the only flag change, so it wins and the
  // content merges three-way below: a restore plus a remote edit
  // keeps both, and divergent edits conflict visibly instead of
  // silently cancelling the restore and dropping the edit.
  const result = mergeLines(base.lines, local.lines, remote.lines);
  if (!result.ok) return { ...result, local, remote };
  const conflicts = [];
  const title = mergeScalar('title', base.title, local.title, remote.title, conflicts);
  const date = mergeScalar('date', base.date, local.date, remote.date, conflicts);
  const icon = mergeScalar('icon', base.icon, local.icon, remote.icon, conflicts);
  const parentId = mergeScalar('parent', base.parentId, local.parentId, remote.parentId, conflicts);
  const order = mergeScalar('order', base.order, local.order, remote.order, conflicts);
  const color = mergeScalar('color', base.color, local.color, remote.color, conflicts);
  const tabId = mergeScalar('tab', base.tabId, local.tabId, remote.tabId, conflicts);
  const taskDone = mergeScalar('task-done', base.taskDone, local.taskDone, remote.taskDone, conflicts);
  const reminderAt = mergeScalar('reminder', base.reminderAt, local.reminderAt, remote.reminderAt, conflicts);
  const repeat = mergeScalar('repeat', base.repeat, local.repeat, remote.repeat, conflicts);
  const fieldValues = mergeValues(base.values, local.values, remote.values);
  conflicts.push(...fieldValues.conflicts);
  if (conflicts.length) return { ok: false, conflicts, local, remote };
  return {
    ok: true,
    page: {
      ...local,
      // Equal flags keep that state; differing flags here can only
      // be a restore against a deleted base (see above).
      deleted: local.deleted === remote.deleted ? local.deleted : false,
      title,
      date,
      icon,
      color,
      parentId,
      order,
      tabId,
      links: mergeSet(base.links, local.links, remote.links),
      taskDone,
      reminderAt,
      repeat,
      tags: mergeSet(base.tags, local.tags, remote.tags),
      values: fieldValues.values,
      lines: result.lines,
    },
  };
}
