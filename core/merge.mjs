// PIXIE core: three-way line/page merge.
// base = last synced version both devices started from.
// Edits in different places merge automatically. Edits to the same
// line, title, date, icon, parent, or order are a conflict the
// user decides; independent metadata edits merge and tag
// assignments merge as a three-way set. Nothing is silently lost.
import { normalizePage } from './page.mjs';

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

function pageContentChanged(editor, base) {
  const fields = (page) => ({
    title: page.title, lines: page.lines, tags: page.tags, date: page.date,
    icon: page.icon, color: page.color, parentId: page.parentId, order: page.order,
    tabId: page.tabId, links: page.links, taskDone: page.taskDone,
    reminderAt: page.reminderAt, repeat: page.repeat,
  });
  return JSON.stringify(fields(editor)) !== JSON.stringify(fields(base));
}

export function mergePages(baseInput, localInput, remoteInput) {
  const base = normalizePage(baseInput);
  const local = normalizePage(localInput);
  const remote = normalizePage(remoteInput);
  if (local.deleted !== remote.deleted) {
    const editor = local.deleted ? remote : local;
    if (pageContentChanged(editor, base)) {
      return { ok: false, conflicts: [{ line: -1, reason: 'delete-vs-edit' }], local, remote };
    }
    return { ok: true, page: { ...editor, deleted: true } };
  }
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
  if (conflicts.length) return { ok: false, conflicts, local, remote };
  return {
    ok: true,
    page: {
      ...local,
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
      lines: result.lines,
    },
  };
}
