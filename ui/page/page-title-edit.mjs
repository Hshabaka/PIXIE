// PIXIE ui/pages/page-title-edit: the page's name, edited where it stands. His
// note of 31 Dec, fourth round addition: there is no Edit button any more, so the
// name is tapped and typed like a line of the page.
import { COPY } from '../copy.mjs';

export function beginTitleEdit(head, text, { onCommit, onCancel }) {
  const title = head.querySelector('.page-screen-title');
  if (!title || head.classList.contains('is-editing')) return null;
  const input = document.createElement('input');
  input.type = 'text';
  input.className = 'page-screen-title-input';
  input.autocomplete = 'off';
  input.value = text;
  input.setAttribute('aria-label', COPY.shell.page.title.edit);
  head.classList.add('is-editing');
  title.replaceWith(input);
  input.focus();
  input.setSelectionRange(input.value.length, input.value.length);
  // The field is as wide as the name it holds, so the tags beside it stay on the
  // same line instead of being pushed down while he types.
  const fit = () => { input.style.width = `${Math.max(8, input.value.length + 1)}ch`; };
  fit();
  input.addEventListener('input', fit);

  let settled = false;
  function finish(commit) {
    if (settled) return;
    settled = true;
    const value = input.value;
    if (commit) onCommit(value); else onCancel();
  }
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') { event.preventDefault(); finish(true); }
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); finish(false); }
  });
  input.addEventListener('blur', () => finish(true));
  return input;
}
