// PIXIE core/merge: three-way line/page merge.
// base = last synced version both devices started from. Non-overlapping
// hunks merge even when an insertion shifts every later index; overlapping
// hunks and same-field metadata edits conflict visibly. Independent
// metadata merges and tag/link assignments merge as three-way sets.
import { normalizePage } from './page.mjs';
import {
  diffHunks, hunksConflict, sameLines,
} from './merge-diff.mjs';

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

function pageContentChanged(editor, base) {
  const fields = (page) => ({
    title: page.title, lines: page.lines, tags: page.tags, date: page.date,
    icon: page.icon, color: page.color, parentId: page.parentId, order: page.order,
    tabId: page.tabId, links: page.links, taskDone: page.taskDone, isFolder: page.isFolder,
    reminderAt: page.reminderAt, repeat: page.repeat,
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
  const isFolder = mergeScalar('folder', base.isFolder, local.isFolder, remote.isFolder, conflicts);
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
      isFolder,
      tags: mergeSet(base.tags, local.tags, remote.tags),
      lines: result.lines,
    },
  };
}
