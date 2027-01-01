// PIXIE ui/graph/graph-quick-add: the line on Home
// The line on Home: a tap on the Home mark opens one field in the middle of the
// screen with the whole picture blurred behind it. Enter files what is written
// and leaves the line open where it stands, so a run of notes goes in without
// the hand moving. The arrow at the line's right end is the way out and it files
// too: a note typed and then closed with the arrow is a note he meant to keep,
// so the arrow writes it first and only then leaves - a written line is never
// lost to the way out. With nothing written the arrow is only the way out, and
// so is a press anywhere outside the line. The line owns its field and its arrow
// and nothing else: what a saved note is, and where it lands, is the app's to
// decide.
import { COPY } from '../copy.mjs';
import { createIcon } from '../icons.mjs';

export function createQuickAdd({ onSave, onOpenChange = () => {} }) {
  const layer = document.createElement('div');
  layer.className = 'graph-quick-add';
  layer.hidden = true;

  const form = document.createElement('form');
  form.className = 'page-composer';

  const input = document.createElement('input');
  input.type = 'text';
  input.className = 'page-composer-input';
  input.placeholder = COPY.shell.quickAdd.placeholder;
  input.setAttribute('aria-label', COPY.shell.quickAdd.label);
  input.autocomplete = 'off';

  // The way out, and the way in: the chevron a page's Back wears, turned round to
  // point the way the note goes, in the same round button the bar's own actions
  // use. Its press files the note and leaves.
  const send = document.createElement('button');
  send.type = 'button';
  send.className = 'page-composer-btn';
  send.setAttribute('aria-label', COPY.shell.quickAdd.send);
  send.append(createIcon('forward'));
  send.addEventListener('click', () => commit());

  // The slash the composer wears at its left, kept as the shape he approved. It
  // is a mark here, not a control: the list it opens on a page is the list of
  // line types, and a quick note is a page name, not a typed line. It promises
  // nothing and takes no press.
  const mark = document.createElement('span');
  mark.className = 'page-composer-insert';
  mark.setAttribute('aria-hidden', 'true');
  mark.textContent = COPY.shell.page.insert.mark;

  form.append(mark, input, send);
  layer.append(form);

  let open = false;

  function close() {
    if (!open) return;
    open = false;
    layer.hidden = true;
    input.value = '';
    onOpenChange(false);
  }

  function openLine() {
    if (open) return;
    open = true;
    layer.hidden = false;
    onOpenChange(true);
    // The line is the only thing on screen to type in, so it takes the caret at
    // once: on a phone the keyboard comes up with it.
    queueMicrotask(() => input.focus());
  }

  // A press on the blurred picture is a press outside the line, and outside the
  // line is the way out. A press on the line itself is the line's own business.
  layer.addEventListener('pointerdown', (event) => {
    if (event.target === layer) close();
  });

  // Enter files the note and leaves the line open where it stands. The key is
  // answered here rather than left to the form's own submission: the line has no
  // submit button to press, and a field that only sometimes submits is a field
  // that loses notes.
  function save() {
    const text = input.value.trim();
    if (!text) { input.focus(); return; }
    if (onSave(text) !== false) input.value = '';
    input.focus();
  }

  // The arrow: file what is written, then put the line away. Nothing written is
  // nothing to file, so it is only the way out. A save the app refuses keeps the
  // line and its words on screen rather than throwing them away.
  function commit() {
    const text = input.value.trim();
    if (text && onSave(text) === false) return;
    close();
  }

  input.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    save();
  });
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    save();
  });

  // Escape is the way out from the keyboard, the same as everywhere else in the
  // picture: it closes the line and leaves the picture as it was.
  layer.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    event.stopPropagation();
    event.preventDefault();
    close();
  });

  return {
    element: layer,
    open: openLine,
    close,
    get isOpen() { return open; },
  };
}
