// PIXIE ui/pages/page-line-mark: the small mark at the left of every line,
// drawn in the line's own type - a thin grey dash for plain writing, a dot for a
// bullet, the running number for a numbered line, a box for a task, three lines
// for a note (his note of 31 Dec, fourth round, from the app he pointed at).
//
// The mark is a button: a tap on it opens the list of types. A task's box is the
// one mark that has a tap of its own - it ticks - so its list is a press held a
// moment longer, which keeps the box the switch it has been since it was drawn.
import { COPY } from '../copy.mjs';
import { createIcon } from '../icons.mjs';

const HOLD_MS = 450;

// The shape alone, so the type list can show the same drawing without a button
// inside a button.
export function createTypeGlyph(type, { number = 0, done = false } = {}) {
  const glyph = document.createElement('span');
  glyph.className = `page-line-glyph is-${type}`;
  if (type === 'dash') {
    const bar = document.createElement('span');
    bar.className = 'page-line-dash';
    glyph.append(bar);
    return glyph;
  }
  if (type === 'bullet') {
    const dot = document.createElement('span');
    dot.className = 'page-line-bullet';
    glyph.append(dot);
    return glyph;
  }
  if (type === 'number') {
    const label = document.createElement('span');
    label.className = 'page-line-num';
    label.textContent = `${number || 1}.`;
    glyph.append(label);
    return glyph;
  }
  if (type === 'note') {
    glyph.append(createIcon('text'));
    return glyph;
  }
  const box = document.createElement('span');
  box.className = 'page-line-box';
  if (done) box.classList.add('is-done');
  if (done) box.append(createIcon('check'));
  glyph.append(box);
  return glyph;
}

export function createLineMark(type, { number = 0, done = false, onPress, onHold } = {}) {
  const mark = document.createElement('button');
  mark.type = 'button';
  mark.className = `page-line-mark is-${type}`;
  const words = COPY.shell.page.line;
  mark.setAttribute('aria-label', type === 'todo'
    ? (done ? words.untick : words.tick)
    : words.typeOf(words.types[type]));
  mark.append(createTypeGlyph(type, { number, done }));

  let hold = null;
  let held = false;
  mark.addEventListener('pointerdown', () => {
    if (!onHold) return;
    held = false;
    hold = window.setTimeout(() => { held = true; onHold(); }, HOLD_MS);
  });
  const stop = () => { if (hold) { window.clearTimeout(hold); hold = null; } };
  mark.addEventListener('pointerup', stop);
  mark.addEventListener('pointerleave', stop);
  mark.addEventListener('pointercancel', stop);
  mark.addEventListener('click', (event) => {
    if (held) { event.preventDefault(); held = false; return; }
    onPress?.();
  });
  return mark;
}
