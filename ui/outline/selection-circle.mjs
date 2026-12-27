// PIXIE ui/outline: hollow selection circle component.
// Right of every row. Tapping selects the row for settings and
// actions without opening the page. Adding an icon around or
// inside the circle is this file plus its Theme tokens only.
export function createSelectionCircle(row, { selected, onSelect }) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'outline-select';
  button.dataset.pageId = row.id;
  button.setAttribute('aria-pressed', selected ? 'true' : 'false');
  button.setAttribute('aria-label', `Select ${row.title} for settings and actions`);
  const ring = document.createElement('span');
  ring.className = 'outline-select-ring';
  ring.setAttribute('aria-hidden', 'true');
  const icon = document.createElement('span');
  icon.className = 'outline-select-icon';
  icon.setAttribute('aria-hidden', 'true');
  ring.append(icon);
  button.append(ring);
  button.addEventListener('click', () => onSelect(row.id));
  return button;
}
