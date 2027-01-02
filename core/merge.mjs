// PIXIE core/merge: three-way line/page merge.
// base = last synced version both devices started from. Non-overlapping
// hunks merge even when an insertion shifts every later index; overlapping
// hunks and same-field metadata edits conflict visibly. Independent
// metadata merges and tag/link assignments merge as three-way sets.
import { normalizePage, PAGE_KNOWN_FIELDS } from './page.mjs';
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

// Unknown/future fields (anything normalizePage preserved as an
// extra) merge three-way per key, exactly like known scalars:
// one side changed -> that side wins, both changed the same ->
// kept, both changed differently (including delete-vs-edit of
// the key) -> a visible conflict. Dropping a remote-only future
// field because local never knew it was silent data loss.
const PAGE_KNOWN = PAGE_KNOWN_FIELDS;
export function extrasOf(record, known) {
  return Object.fromEntries(Object.entries(record)
    .filter(([key]) => !known.has(key)));
}
const ABSENT = Symbol('absent');
function extraValue(record, key) {
  return Object.prototype.hasOwnProperty.call(record, key) ? record[key] : ABSENT;
}
function sameExtra(a, b) {
  return a === b || JSON.stringify(a) === JSON.stringify(b);
}
export function mergeExtras(base, local, remote, known, conflicts, label) {
  const keys = new Set([
    ...Object.keys(extrasOf(base, known)),
    ...Object.keys(extrasOf(local, known)),
    ...Object.keys(extrasOf(remote, known)),
  ]);
  const merged = {};
  for (const key of keys) {
    const b = extraValue(base, key);
    const l = extraValue(local, key);
    const r = extraValue(remote, key);
    let winner;
    if (sameExtra(l, r)) winner = l;
    else if (sameExtra(l, b)) winner = r;
    else if (sameExtra(r, b)) winner = l;
    else {
      conflicts.push({
        line: -1, field: key, reason: `${label}-future-field-conflict`,
        base: b === ABSENT ? undefined : b,
        local: l === ABSENT ? undefined : l,
        remote: r === ABSENT ? undefined : r,
      });
      winner = l;
    }
    if (winner !== ABSENT) merged[key] = winner;
  }
  return merged;
}
export function extrasChanged(editor, base, known) {
  const keys = new Set([
    ...Object.keys(extrasOf(editor, known)),
    ...Object.keys(extrasOf(base, known)),
  ]);
  return [...keys].some((key) => !sameExtra(
    extraValue(editor, key), extraValue(base, key)));
}

// Tag-defined field values merge three-way per tag+field id:
// independent edits merge, clearing a value against editing it and
// divergent edits of the same value conflict visibly. Values for
// tags/fields no longer defined or assigned are ordinary entries
// here, so they are preserved exactly like live ones.
function mergeFieldValues(base, local, remote, conflicts) {
  const merged = {};
  const tagIds = new Set([
    ...Object.keys(base.fieldValues), ...Object.keys(local.fieldValues),
    ...Object.keys(remote.fieldValues),
  ]);
  for (const tagId of tagIds) {
    const bucket = {};
    const fieldIds = new Set([
      ...Object.keys(base.fieldValues[tagId] ?? {}),
      ...Object.keys(local.fieldValues[tagId] ?? {}),
      ...Object.keys(remote.fieldValues[tagId] ?? {}),
    ]);
    for (const fieldId of fieldIds) {
      const value = (page) => (Object.prototype.hasOwnProperty.call(
        page.fieldValues[tagId] ?? {}, fieldId)
        ? page.fieldValues[tagId][fieldId] : ABSENT);
      const [b, l, r] = [value(base), value(local), value(remote)];
      let winner;
      if (sameExtra(l, r)) winner = l;
      else if (sameExtra(l, b)) winner = r;
      else if (sameExtra(r, b)) winner = l;
      else {
        conflicts.push({
          line: -1, field: `${tagId}/${fieldId}`,
          reason: 'field-value-conflict',
          base: b === ABSENT ? undefined : b,
          local: l === ABSENT ? undefined : l,
          remote: r === ABSENT ? undefined : r,
        });
        winner = l;
      }
      if (winner !== ABSENT) bucket[fieldId] = winner;
    }
    if (Object.keys(bucket).length) merged[tagId] = bucket;
  }
  return merged;
}

function pageContentChanged(editor, base) {
  const fields = (page) => ({
    title: page.title, lines: page.lines, tags: page.tags, date: page.date,
    icon: page.icon, color: page.color, parentId: page.parentId, order: page.order,
    tabId: page.tabId, links: page.links, taskDone: page.taskDone, isFolder: page.isFolder,
    reminderAt: page.reminderAt, repeat: page.repeat,
    fieldValues: page.fieldValues,
  });
  // A future-field edit is a content edit: delete-vs-future-edit
  // must conflict visibly, never let the deleter silently win.
  return JSON.stringify(fields(editor)) !== JSON.stringify(fields(base))
    || extrasChanged(editor, base, PAGE_KNOWN);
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
    const extraConflicts = [];
    const extras = mergeExtras(base, local, remote, PAGE_KNOWN, extraConflicts, 'page');
    if (extraConflicts.length) {
      return { ok: false, conflicts: extraConflicts, local, remote };
    }
    return { ok: true, page: { ...deleter, ...extras, deleted: true } };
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
  const fieldValues = mergeFieldValues(base, local, remote, conflicts);
  const extras = mergeExtras(base, local, remote, PAGE_KNOWN, conflicts, 'page');
  if (conflicts.length) return { ok: false, conflicts, local, remote };
  return {
    ok: true,
    page: {
      ...extras,
      schema: local.schema, id: local.id, editedAt: local.editedAt,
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
      fieldValues,
      lines: result.lines,
    },
  };
}
