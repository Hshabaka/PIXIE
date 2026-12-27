// PIXIE ui/outline: arrow beside the selection circle.
// Shown only when the row has children. Moving, recoloring, or
// replacing the arrow is this file plus its Theme tokens only.
export function createRowArrow(row, { expanded }) {
  const arrow = document.createElement('span');
  arrow.className = 'outline-arrow';
  arrow.dataset.expanded = expanded ? 'true' : 'false';
  arrow.setAttribute('aria-hidden', 'true');
  if (!row.hasChildren) arrow.hidden = true;
  return arrow;
}
