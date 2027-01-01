// PIXIE ui/graph/filter-bar: the row of line filters across the top of the
// picture. One tap turns a kind of line on or off; the bloom that plays when the
// bar opens is a moment, so it is taken off when it ends. The view owns what a
// filter means; this file owns the bar.
import { COPY } from '../copy.mjs';
import { createIcon } from '../icons.mjs';

export function createFilterBar({ onBloomEnd }) {
const FILTERS = [
  { key: 'parent', label: COPY.graph.filters.parent, icon: 'up' },
  { key: 'child', label: COPY.graph.filters.child, icon: 'down' },
  { key: 'tags', label: COPY.graph.filters.tags, icon: 'tag' },
];
const filterBar = document.createElement('div');
filterBar.className = 'graph-filters';
filterBar.setAttribute('role', 'toolbar');
filterBar.setAttribute('aria-label', COPY.graph.filters.label);
// The bloom is a moment, not a state: once it has played it is taken off, or
// its last frame would hold the bar at its own size for good and the bar could
// never open up for a drop (his note of 31 Dec).
filterBar.addEventListener('animationend', (event) => {
  if (event.animationName === 'graph-bar-bloom') filterBar.classList.remove('is-bloom');
});
const filterButtons = FILTERS.map((item) => {
  const element = document.createElement('button');
  element.type = 'button';
  element.className = 'graph-filter';
  element.dataset.filter = item.key;
  element.setAttribute('aria-label', item.label);
  element.setAttribute('aria-pressed', 'true');
  element.append(createIcon(item.icon));
  filterBar.append(element);
  return { ...item, element };
});

  filterBar.addEventListener('animationend', onBloomEnd);
  return { filterBar, filterButtons };
}
