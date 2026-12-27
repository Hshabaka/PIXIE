// PIXIE ui/outline: one Home outline row, composed of the
// connector, tag-colored dot, two-line title, right-side
// metadata, arrow, and selection circle components. Text tap
// opens the focused page; the circle only selects.
import { createConnector } from './connector.mjs';
import { createRowDot } from './row-dot.mjs';
import { createRowStatus, createRowTags } from './row-meta.mjs';
import { createRowArrow } from './row-arrow.mjs';
import { createSelectionCircle } from './selection-circle.mjs';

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
  titleLine.append(title, ...createRowTags(row));
  text.append(titleLine);
  text.addEventListener('click', () => onOpen(row.id));
  item.append(text, createRowStatus(row),
    createRowArrow(row, { expanded: focused || row.depth === 0 }),
    createSelectionCircle(row, { selected, onSelect }));
  return item;
}
