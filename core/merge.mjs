// PIXIE core: three-way line merge.
// base = last synced version both devices started from.
// Edits in different places merge automatically. Edits to the same
// line are a conflict the user decides; nothing is silently lost.
export function mergeLines(base, local, remote) {
  const localEdits = diffLines(base, local);
  const remoteEdits = diffLines(base, remote);
  const conflicts = [];
  for (const [i, value] of localEdits) {
    if (i < base.length && remoteEdits.has(i) && remoteEdits.get(i) !== value) {
      conflicts.push({ line: i, base: base[i] ?? null, local: value, remote: remoteEdits.get(i) });
    }
  }
  if (conflicts.length) return { ok: false, conflicts, local, remote };
  const merged = [];
  for (let i = 0; i < base.length; i++) {
    const value = localEdits.has(i) ? localEdits.get(i)
      : remoteEdits.has(i) ? remoteEdits.get(i) : base[i];
    if (value !== undefined && value !== null) merged.push(value);
  }
  // Lines appended beyond the base on both sides are independent
  // additions: keep both, local first, never a conflict.
  merged.push(...local.slice(base.length), ...remote.slice(base.length));
  return { ok: true, lines: merged };
}

// Index-based diff: line i changed to value, or null when removed.
// Append-only growth is represented by indexes beyond base length.
function diffLines(base, next) {
  const edits = new Map();
  const size = Math.max(base.length, next.length);
  for (let i = 0; i < size; i++) {
    if (next[i] !== base[i]) edits.set(i, next[i] ?? null);
  }
  return edits;
}

export function mergePages(base, local, remote) {
  if (local.deleted !== remote.deleted) {
    const editor = local.deleted ? remote : local;
    const baseChanged = JSON.stringify(editor.lines) !== JSON.stringify(base.lines);
    if (baseChanged) return { ok: false, conflicts: [{ line: -1, reason: 'delete-vs-edit' }], local, remote };
    return { ok: true, page: { ...editor, deleted: true } };
  }
  const result = mergeLines(base.lines, local.lines, remote.lines);
  if (!result.ok) return result;
  const title = local.title !== base.title ? local.title : remote.title;
  return { ok: true, page: { ...local, title, lines: result.lines } };
}
