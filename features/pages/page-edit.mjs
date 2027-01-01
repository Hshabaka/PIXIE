// PIXIE features/pages/page-edit: every change a page's lines take, as one
// function per change, each one page in and one page out.
//
// A page keeps four arrays that run side by side - the lines, the stamp beside
// each one, how far each hangs in, and the comments under it (core/page.mjs
// holds the shape). Editing a line means keeping those four the same length, so
// the rule for that lives here once instead of inside every caller. mount.mjs
// only decides which page to hand over and redraws afterwards.
import { lineType, toggleTaskLine, withType } from './page-lines.mjs';

// The page with these four arrays replaced, keeping any the caller did not name.
function patch(page, next) {
  return {
    ...page,
    lines: next.lines,
    lineStamps: next.lineStamps ?? page.lineStamps ?? [],
    lineDepths: next.lineDepths ?? page.lineDepths ?? [],
    lineComments: next.lineComments ?? page.lineComments ?? [],
  };
}

// The four arrays copied, so a change never writes into the page it was given.
function copies(page) {
  return {
    lines: [...(page.lines ?? [])],
    lineStamps: [...(page.lineStamps ?? [])],
    lineDepths: [...(page.lineDepths ?? [])],
    lineComments: [...(page.lineComments ?? [])],
  };
}

// The line a page's composer writes: the page's own text, one line longer, at
// the edge and with no comments under it yet.
export function writeLineOn(page, text, now = new Date().toISOString()) {
  const next = copies(page);
  next.lines.push(text);
  next.lineStamps.push(now);
  next.lineDepths.push(0);
  next.lineComments.push([]);
  return patch(page, next);
}

// One line rewritten where it stands: its words, its type, or gone altogether
// when the change answers null. A line he changes is stamped now - that is the
// small grey line above it while it is being edited.
export function rewriteLineOn(page, index, change) {
  const next = copies(page);
  if (index < 0 || index >= next.lines.length) return page;
  const result = change(next.lines[index], next.lineStamps[index] ?? null);
  if (result === null) {
    next.lines.splice(index, 1);
    next.lineStamps.splice(index, 1);
    next.lineDepths.splice(index, 1);
    next.lineComments.splice(index, 1);
    return patch(page, next);
  }
  next.lines[index] = result.line;
  next.lineStamps[index] = result.stamp ?? next.lineStamps[index] ?? null;
  if (next.lineDepths[index] === undefined) next.lineDepths[index] = 0;
  return patch(page, next);
}

// The line a line carries on to: Enter at the end of a line opens the one under
// it with the same mark, so a task makes a task, a bullet a bullet and a number
// the next number (his note of 31 Dec, fifth round).
export function addLineAfterOn(page, index, type, now = new Date().toISOString()) {
  const next = copies(page);
  const at = Math.min(Math.max(index + 1, 0), next.lines.length);
  next.lines.splice(at, 0, withType('', type));
  next.lineStamps.splice(at, 0, now);
  next.lineDepths.splice(at, 0, next.lineDepths[index] ?? 0);
  // The comments run beside the lines: a new line takes an empty list in the
  // same place, or every comment below it would hang under the wrong line.
  next.lineComments.splice(at, 0, []);
  return patch(page, next);
}

// Lines moved up or down among the lines: words, mark, stamp, depth and comments
// all travel with them. Answers where each picked line landed, so the page can
// keep it picked after the move (his note of 1 Jan).
export function moveLinesOn(page, indexes, delta) {
  const next = copies(page);
  const landed = [...indexes];
  const order = [...indexes].sort((a, b) => (delta > 0 ? b - a : a - b));
  for (const index of order) {
    const to = index + delta;
    if (to < 0 || to >= next.lines.length) continue;
    if (indexes.includes(to)) continue;
    const at = landed.indexOf(index);
    if (at >= 0) landed[at] = to;
    [next.lines[index], next.lines[to]] = [next.lines[to], next.lines[index]];
    [next.lineStamps[index], next.lineStamps[to]] = [next.lineStamps[to], next.lineStamps[index]];
    [next.lineDepths[index], next.lineDepths[to]] = [next.lineDepths[to], next.lineDepths[index]];
    [next.lineComments[index], next.lineComments[to]] = [next.lineComments[to], next.lineComments[index]];
  }
  return { page: patch(page, next), landed };
}

// Where a line sits among the lines: under the one above it, or back out to the
// edge. The arrow only ever moves a line one step at a time, so a line can never
// jump over the line it should hang from.
export function indentLinesOn(page, indexes, delta) {
  const next = copies(page);
  const sorted = [...indexes].sort((a, b) => a - b);
  for (const index of sorted) {
    const here = next.lineDepths[index] ?? 0;
    if (delta > 0) {
      const above = index > 0 ? (next.lineDepths[index - 1] ?? 0) : -1;
      next.lineDepths[index] = Math.max(0, Math.min(above + 1, here + 1, 6));
    } else {
      next.lineDepths[index] = Math.max(0, here - 1);
    }
  }
  return patch(page, next);
}

// The same words under a different type.
export function setLineTypeOn(page, index, type) {
  return rewriteLineOn(page, index, (line) => ({ line: withType(line, type) }));
}

// A task's box turned over: the only edit the page makes without a sheet.
export function toggleLineOn(page, index) {
  const next = copies(page);
  if (index < 0 || index >= next.lines.length) return page;
  next.lines[index] = toggleTaskLine(next.lines[index]);
  return patch(page, next);
}

// Lines taken away together, the rest keeping their stamps, depths and comments.
export function deleteLinesOn(page, indexes) {
  const drop = new Set(indexes);
  const next = { lines: [], lineStamps: [], lineDepths: [], lineComments: [] };
  (page.lines ?? []).forEach((line, index) => {
    if (drop.has(index)) return;
    next.lines.push(line);
    next.lineStamps.push((page.lineStamps ?? [])[index] ?? null);
    next.lineDepths.push((page.lineDepths ?? [])[index] ?? 0);
    next.lineComments.push((page.lineComments ?? [])[index] ?? []);
  });
  return patch(page, next);
}

// A comment on a line: the words, the time they were written, and the line they
// hang from. A new one starts empty and is filled where it stands.
export function addCommentOn(page, index, now = new Date().toISOString()) {
  const next = copies(page);
  next.lineComments = next.lineComments.map((list) => [...(list ?? [])]);
  while (next.lineComments.length < next.lines.length) next.lineComments.push([]);
  if (!next.lineComments[index]) next.lineComments[index] = [];
  next.lineComments[index].push({ id: `c${Date.now().toString(36)}`, text: '', time: now });
  return patch(page, next);
}

// A comment written, or a comment left empty and so thought better of.
export function setCommentOn(page, index, commentId, text) {
  const next = copies(page);
  next.lineComments = next.lineComments.map((list) => [...(list ?? [])]);
  const list = next.lineComments[index] ?? [];
  const at = list.findIndex((one) => one.id === commentId);
  if (at < 0) return page;
  if (!text) list.splice(at, 1);
  else list[at] = { ...list[at], text };
  next.lineComments[index] = list;
  return patch(page, next);
}

// Comments taken away, given as [line index, comment id] pairs.
export function deleteCommentsOn(page, pairs) {
  const byIndex = new Map();
  for (const [index, commentId] of pairs) {
    if (!byIndex.has(index)) byIndex.set(index, new Set());
    byIndex.get(index).add(commentId);
  }
  const next = copies(page);
  next.lineComments = next.lineComments.map((list, index) => (
    byIndex.has(index) ? (list ?? []).filter((c) => !byIndex.get(index).has(c.id)) : [...(list ?? [])]
  ));
  return patch(page, next);
}

// A comment moved in or out under its line: the same two arrows a line uses.
export function indentCommentsOn(page, pairs, delta) {
  const next = copies(page);
  next.lineComments = next.lineComments.map((list, index) => (list ?? []).map((comment) => {
    const pair = pairs.find(([at, commentId]) => at === index && commentId === comment.id);
    if (!pair) return comment;
    const depth = Math.min(6, Math.max(0, (comment.depth ?? 0) + delta));
    return { ...comment, depth };
  }));
  return patch(page, next);
}

// A comment moved up or down among the comments under its line.
export function moveCommentOn(page, index, commentId, delta) {
  const next = copies(page);
  next.lineComments = next.lineComments.map((list) => [...(list ?? [])]);
  const list = next.lineComments[index] ?? [];
  const at = list.findIndex((c) => c.id === commentId);
  const to = at + delta;
  if (at < 0 || to < 0 || to >= list.length) return page;
  [list[at], list[to]] = [list[to], list[at]];
  next.lineComments[index] = list;
  return patch(page, next);
}

// The page's name, typed where it stands.
export function setTitleOn(page, title) {
  return { ...page, title };
}

// A line's words as the page stores them: the type it already carries stays on.
export function withSameType(line, text) {
  return withType(text, lineType(line));
}
