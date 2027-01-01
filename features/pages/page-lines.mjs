// PIXIE features/pages/page-lines: what a line of a page can be.
//
// A page keeps its lines as plain strings, so a line's type is the marker in
// front of its words: '[ ] ' for a task still open, '[x] ' for one done, a
// bullet for a dot, '#. ' for a numbered line and '> ' for a note. A line with
// no marker is the plain one - a dash, which is what every line was before
// types existed, so nothing has to be migrated to hold one.
//
// One marker, written once, read by the page that draws the lines, by the menu
// that changes a line's type and by the composer that adds one.
const TASK_OPEN = '[ ] ';
const TASK_DONE = '[x] ';
const BULLET = '\u2022 ';
const NUMBER = '#. ';
const NOTE = '> ';

// The types, in the order the list shows them (his note of 31 Dec, fourth
// round: Star stands in the app he pointed at and he said to leave it out).
export const LINE_TYPES = ['dash', 'todo', 'bullet', 'number', 'note'];

const MARKERS = {
  todo: TASK_OPEN,
  bullet: BULLET,
  number: NUMBER,
  note: NOTE,
};

export function lineParts(line) {
  const text = String(line ?? '');
  if (text.startsWith(TASK_OPEN)) return { type: 'todo', done: false, text: text.slice(TASK_OPEN.length) };
  if (text.startsWith(TASK_DONE)) return { type: 'todo', done: true, text: text.slice(TASK_DONE.length) };
  for (const type of ['bullet', 'number', 'note']) {
    const marker = MARKERS[type];
    if (text.startsWith(marker)) return { type, done: false, text: text.slice(marker.length) };
  }
  return { type: 'dash', done: false, text };
}

export function lineType(line) { return lineParts(line).type; }
export function lineText(line) { return lineParts(line).text; }

// The same line with its box turned over.
export function toggleTaskLine(line) {
  const one = lineParts(line);
  if (one.type !== 'todo') return line;
  return `${one.done ? TASK_OPEN : TASK_DONE}${one.text}`;
}

// The same words under a different type: the old marker comes off, the new one
// goes on, and the words themselves are never touched.
export function withType(line, type) {
  const one = lineParts(line);
  const next = LINE_TYPES.includes(type) ? type : 'dash';
  if (next === 'todo') return `${TASK_OPEN}${one.text}`;
  return `${MARKERS[next] ?? ''}${one.text}`;
}
