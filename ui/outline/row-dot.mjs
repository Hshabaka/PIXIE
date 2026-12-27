// PIXIE ui/outline: row dot component.
// Its color comes only from the row model token, which is the
// first live assigned tag's color. Theme maps token to color;
// this component never chooses a color itself.
export function createRowDot(row) {
  const dot = document.createElement('span');
  dot.className = 'outline-dot';
  dot.dataset.tagColor = row.dotColorToken;
  dot.setAttribute('aria-hidden', 'true');
  if (row.dotTagName) dot.title = row.dotTagName;
  return dot;
}
