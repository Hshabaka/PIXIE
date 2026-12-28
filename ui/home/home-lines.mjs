// PIXIE ui/home/home-lines: the Home list. One line per page, the words on the
// left, an edit and a delete beside them. Rendering only: the lines and the
// callbacks come from ui/app.
import { createIcon } from '../icons.mjs';

function lineItem(line, { editingId, onEdit, onDelete, onRename }) {
  const item = document.createElement('li');
  item.className = 'home-line';
  item.dataset.pageId = line.id;
  if (editingId === line.id) {
    const input = document.createElement('input');
    input.className = 'home-line-input';
    input.type = 'text';
    input.value = line.text;
    input.setAttribute('aria-label', 'Edit line');
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') { event.preventDefault(); onRename(line.id, input.value); }
      if (event.key === 'Escape') { event.preventDefault(); onRename(line.id, null); }
    });
    item.append(input);
    queueMicrotask(() => { input.focus(); input.select(); });
    return item;
  }
  const text = document.createElement('span');
  text.className = 'home-line-text';
  text.textContent = line.text;
  const actions = document.createElement('span');
  actions.className = 'home-line-actions';
  const edit = document.createElement('button');
  edit.type = 'button';
  edit.className = 'home-line-edit';
  edit.setAttribute('aria-label', `Edit ${line.text}`);
  edit.append(createIcon('edit', { className: 'home-line-icon' }));
  edit.addEventListener('click', () => onEdit(line.id));
  const remove = document.createElement('button');
  remove.type = 'button';
  remove.className = 'home-line-delete';
  remove.setAttribute('aria-label', `Delete ${line.text}`);
  remove.append(createIcon('delete', { className: 'home-line-icon' }));
  remove.addEventListener('click', () => onDelete(line.id));
  actions.append(edit, remove);
  item.append(text, actions);
  return item;
}

export function renderHomeLines(container, lines, { editingId, onEdit, onDelete, onRename }) {
  const signature = JSON.stringify([lines, editingId]);
  if (container.dataset.signature === signature) return;
  container.dataset.signature = signature;
  if (!lines.length) {
    const empty = document.createElement('li');
    empty.className = 'home-empty';
    empty.textContent = 'No lines yet. Write one below and press Enter.';
    container.replaceChildren(empty);
    return;
  }
  const list = document.createDocumentFragment();
  for (const line of lines) list.append(lineItem(line, { editingId, onEdit, onDelete, onRename }));
  container.replaceChildren(list);
}
