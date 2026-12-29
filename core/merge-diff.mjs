// PIXIE core/merge-diff: the diff a three-way merge is built on. Common
// prefix and suffix, LCS hunks, and unique-anchor recursion for very large
// middles; the hunk shapes and the overlap test are this file's whole job.
export function diffHunks(base, next) {
  let start = 0;
  while (start < base.length && start < next.length && base[start] === next[start]) start += 1;
  let baseEnd = base.length;
  let nextEnd = next.length;
  while (baseEnd > start && nextEnd > start && base[baseEnd - 1] === next[nextEnd - 1]) {
    baseEnd -= 1; nextEnd -= 1;
  }
  return splitEqualReplacements(diffMiddle(base, next, start, baseEnd, start, nextEnd));
}

export function diffMiddle(base, next, baseStart, baseEnd, nextStart, nextEnd) {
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
export function splitEqualReplacements(hunks) {
  return hunks.flatMap((hunk) => {
    if (hunk.end - hunk.start !== hunk.lines.length || hunk.lines.length < 2) return [hunk];
    return hunk.lines.map((line, index) => ({
      start: hunk.start + index, end: hunk.start + index + 1, lines: [line],
    }));
  });
}

export function offsetHunk(hunk, offset) {
  return { start: hunk.start + offset, end: hunk.end + offset, lines: hunk.lines };
}

export function uniqueAnchor(base, next, baseStart, baseEnd, nextStart, nextEnd) {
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

export function lcsHunks(base, next, baseStart, baseEnd, nextStart, nextEnd) {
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

export function sameLines(left, right) {
  return left.length === right.length && left.every((line, index) => line === right[index]);
}

export function hunksConflict(left, right) {
  const leftInsert = left.start === left.end;
  const rightInsert = right.start === right.end;
  if (leftInsert && rightInsert) return false; // both additions kept, local first
  if (leftInsert) return left.start > right.start && left.start < right.end;
  if (rightInsert) return right.start > left.start && right.start < left.end;
  return left.start < right.end && right.start < left.end;
}
