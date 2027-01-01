// PIXIE ui/pages/page-line-edit: a line edited where it stands. His note of
// 31 Dec, fourth round: tapping a line edits its words in place, and while it is
// being edited the small grey line above it says when the line was added or last
// changed (the stamp the page keeps beside the line, features/pages/page-stamps).
//
// Enter keeps what was typed, Escape puts the line back, and leaving the line for
// anywhere else keeps it too - the same answer a hand expects from a field.
import { COPY } from '../copy.mjs';

export function beginLineEdit({ row, text, onCommit, onCancel }) {
  const target = row.querySelector('.page-line-text');
  if (!target || row.classList.contains('is-editing')) return null;
  const input = document.createElement('input');
  input.type = 'text';
  input.className = 'page-line-input';
  input.autocomplete = 'off';
  input.value = text;
  input.setAttribute('aria-label', COPY.shell.page.line.edit);
  row.classList.add('is-editing');
  target.replaceWith(input);
  input.focus();
  input.setSelectionRange(input.value.length, input.value.length);

  let settled = false;
  function finish(commit, next = false) {
    if (settled) return;
    settled = true;
    const value = input.value;
    if (commit) onCommit(value, { next }); else onCancel();
  }
  input.addEventListener('keydown', (event) => {
    // Enter keeps the line and carries on: the line under this one opens with the
    // same mark, ready for the next thing he has to say (his note of 31 Dec, fifth
    // round).
    if (event.key === 'Enter') { event.preventDefault(); finish(true, true); }
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); finish(false); }
  });
  input.addEventListener('blur', () => finish(true));
  return input;
}
