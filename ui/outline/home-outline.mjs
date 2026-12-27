// PIXIE ui/outline: Home outline list plus selected-row
// action bar. Rendering only: rows and callbacks come from
// ui/app through the pages feature model.
import { createOutlineRow } from './outline-row.mjs';

export function renderHomeOutline(container, rows, {
  selectedId, focusedId, onSelect, onOpen, onClearSelection,
}) {
  const signature = JSON.stringify([rows, selectedId, focusedId]);
  if (container.dataset.signature === signature) return;
  container.dataset.signature = signature;
  if (!rows.length) {
    const empty = document.createElement('p');
    empty.className = 'outline-empty';
    empty.textContent = focusedId
      ? 'This page has no visible children yet.'
      : 'No pages yet. Create one below.';
    container.replaceChildren(empty);
    return;
  }
  const list = document.createElement('ul');
  list.className = 'outline-list';
  for (const row of rows) {
    list.append(createOutlineRow(row, {
      selected: row.id === selectedId,
      focused: row.id === focusedId,
      onSelect, onOpen,
    }));
    if (row.id === selectedId) {
      const actions = document.createElement('li');
      actions.className = 'outline-actions';
      const open = document.createElement('button');
      open.type = 'button';
      open.textContent = 'Open page';
      open.addEventListener('click', () => onOpen(row.id));
      const clear = document.createElement('button');
      clear.type = 'button';
      clear.textContent = 'Clear selection';
      clear.addEventListener('click', onClearSelection);
      actions.append(open, clear);
      list.append(actions);
    }
  }
  container.replaceChildren(list);
}
