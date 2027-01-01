// PIXIE ui/pages/page-select-dot: the small dot at the right of a line or a row
// of the tree. A tap picks that item, and the rail then acts on what is picked
// instead of on the page (his note of 31 Dec, fourth round).
export function createSelectDot({ label, selected = false, onToggle }) {
  const dot = document.createElement('button');
  dot.type = 'button';
  dot.className = 'page-select-dot';
  dot.setAttribute('aria-label', label);
  dot.setAttribute('aria-pressed', selected ? 'true' : 'false');
  dot.addEventListener('click', (event) => {
    // Picking an item is not opening it: the row behind the dot stays where it is.
    event.stopPropagation();
    const next = dot.getAttribute('aria-pressed') !== 'true';
    dot.setAttribute('aria-pressed', next ? 'true' : 'false');
    onToggle(next);
  });
  return dot;
}
