// PIXIE features/graph/graph-filters: what the graph leaves on screen. The
// idle bar carries three filters - Child, Tags, Parent - and the title strip
// keeps Reference. Each one owns one kind of line, exactly as he described
// them: Parent is the clear line from Home down to a first parent, Child is
// the fainter line from a first parent down to any child, Tags are the dashed
// lines to a tag, and Reference stays in the strip and is drawn differently
// from the tag dashes. A filter hides its lines in whatever view is showing,
// an isolated one included; the choice stays as it was last set.
const FILTER_KEYS = Object.freeze(['child', 'tags', 'parent']);

// Tags start on: the tag row is part of the fixed furniture of the picture, so it
// is there from the first frame and the filter is only there to put it away. The
// colour rings on the pages show either way, because a page's tags are part of
// the page, not a tag line.
export function defaultFilters() {
  return {
    child: true, tags: true, parent: true,
    // The tag a tap asked the whole picture for, or null for all of it.
    only: null,
  };
}

// An isolated tag keeps Home, the tag itself and the pages that carry it, and
// nothing else: a tap on a tag asks for its pages, and a tap on Home puts the
// whole picture back (his note of 30 Dec, note 59). The set is worked out once
// per change of filter, because the picture asks it of every dot on every frame.
export function onlyLookup(edges) {
  let key = '\u0000';
  let kept = null;
  return (filters) => {
    const next = filters?.only ?? '';
    if (next !== key) { key = next; kept = onlyIds(edges, filters); }
    return kept;
  };
}

export function onlyIds(edges, filters) {
  const only = filters?.only;
  if (!only) return null;
  const tagId = String(only).startsWith('tag:') ? String(only) : `tag:${only}`;
  const keep = new Set([tagId]);
  for (const edge of edges ?? []) {
    if (edge.kind !== 'tag') continue;
    if (edge.to === tagId) keep.add(edge.from);
    if (edge.from === tagId) keep.add(edge.to);
  }
  return keep;
}

// A saved filter set is read field by field: a missing or unknown value falls
// back to its default, so a filter stored by an older build can never blank the
// graph.
export function normalizeFilters(saved) {
  const filters = defaultFilters();
  for (const key of FILTER_KEYS) {
    if (typeof saved?.[key] === 'boolean') filters[key] = saved[key];
  }
  filters.only = typeof saved?.only === 'string' && saved.only ? saved.only : null;
  return filters;
}

export function toggleFilter(filters, key) {
  const next = normalizeFilters(filters);
  if (FILTER_KEYS.includes(key)) next[key] = !next[key];
  return next;
}

function edgeShown(edge, filters) {
  if (edge?.kind === 'tag') return filters.tags !== false;
  if (edge?.kind === 'root') return filters.parent !== false;
  if (edge?.kind === 'parent') return filters.child !== false;
  return true;
}

// A tag node exists only while its lines do: a tag dot with no dashed line
// would be a mark with no meaning.
export function nodeShown(node, filters) {
  if (node?.kind === 'tag') return filters.tags !== false;
  return true;
}

// The edges the drawing, the physics and the frame all agree on.
export function shownEdges(edges, filters) {
  return (edges ?? []).filter((edge) => edgeShown(edge, filters));
}
