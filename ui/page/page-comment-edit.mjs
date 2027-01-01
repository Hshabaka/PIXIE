// PIXIE ui/pages/page-comment-edit: a comment edited where it stands. His note of
// 1 Jan: a comment is a line too - a tap on its words puts the caret in them, Enter
// keeps what was typed, Escape puts it back, and leaving it for anywhere else keeps
// it as well. A comment left empty is a comment he took away.
import { COPY } from '../copy.mjs';

export function beginCommentEdit({ box, text, onCommit, onCancel }) {
  const target = box.querySelector('.page-comment-text');
  if (!target || box.classList.contains('is-editing')) return null;
  const input = document.createElement('input');
  input.type = 'text';
  input.className = 'page-comment-input';
  input.autocomplete = 'off';
  input.value = text;
  input.setAttribute('aria-label', COPY.shell.page.line.commentEdit);
  box.classList.add('is-editing');
  target.replaceWith(input);
  input.focus();
  input.setSelectionRange(input.value.length, input.value.length);

  let settled = false;
  function finish(commit) {
    if (settled) return;
    settled = true;
    if (commit) onCommit(input.value); else onCancel();
  }
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') { event.preventDefault(); finish(true); }
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); finish(false); }
  });
  input.addEventListener('blur', () => finish(true));
  return input;
}
