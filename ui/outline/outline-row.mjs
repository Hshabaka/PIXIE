// PIXIE ui/outline: one Home outline row, composed of the
// connector, tag-colored dot, title/tag pills/date meta, arrow,
// and selection circle components. Text tap opens the focused
// page; the circle only selects. No visual values live here.
import { createConnector } from './connector.mjs';
import { createRowDot } from './row-dot.mjs';
import { createRowTag } from './row-tag.mjs';
import { createRowArrow } from './row-arrow.mjs';
import { createSelectionCircle } from './selection-circle.mjs';

function metaText(row) {
  const parts = [];
  if (row.date) parts.push(row.date);
  if (row.reminderAt) parts.push('reminder');
  if (row.taskDone) parts.push('done');
  return parts.join('  ·  ');
}

export function createOutlineRow(row, { selected, focused, onSelect, onOpen }) {
  const item = document.createElement('li');
  item.className = `outline-row outline-depth-${Math.min(row.depth, 12)}`;
  item.dataset.pageId = row.id;
  item.dataset.selected = selected ? 'true' : 'false';
  item.append(createConnector(row), createRowDot(row));
  const text = document.createElement('button');
  text.type = 'button';
  text.className = 'outline-text';
  text.dataset.pageId = row.id;
  text.setAttribute('aria-label', `Open ${row.title}`);
  const titleLine = document.createElement('span');
  titleLine.className = 'outline-title-line';
  const title = document.createElement('span');
  title.className = 'outline-title';
  title.textContent = row.title;
  titleLine.append(title, ...(row.tags ?? []).map(createRowTag));
  text.append(titleLine);
  const meta = metaText(row);
  if (meta) {
    const metaElement = document.createElement('span');
    metaElement.className = 'outline-meta';
    metaElement.textContent = meta;
    text.append(metaElement);
  }
  text.addEventListener('click', () => onOpen(row.id));
  item.append(text, createRowArrow(row, { expanded: focused || row.depth === 0 }),
    createSelectionCircle(row, { selected, onSelect }));
  return item;
}
