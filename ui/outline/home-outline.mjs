// PIXIE ui/outline: Home outline list plus selected-row
// edit bar. Rendering only: rows, action state, and callbacks
// come from ui/app through the pages feature models.
import { createOutlineRow } from './outline-row.mjs';
import { createOutlineEditBar } from './edit-bar.mjs';

export function renderHomeOutline(container, rows, {
  selectedId, focusedId, actionState, panel,
  onSelect, onOpen, onAction,
}) {
  const signature = JSON.stringify([
    rows, selectedId, focusedId, actionState, panel,
  ]);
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
    if (row.id === selectedId && actionState) {
      list.append(createOutlineEditBar(row, actionState, { panel, onAction }));
    }
  }
  container.replaceChildren(list);
}
