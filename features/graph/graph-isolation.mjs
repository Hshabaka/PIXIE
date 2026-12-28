// PIXIE features/graph/graph-isolation: what ISOLATE keeps on screen for a
// node. The node itself, its parent chain up to Home, all its descendants, the
// tags its kept pages carry, and the far end of a kept page's reference lines
// with their own chain to Home — so no kept line dangles. A tag node keeps
// every page carrying it, the same way.
// Behavioural reference: Ultima's isolation, over PIXIE's edge kinds.
export function isolationSet(nodes, edges, key) {
  const index = new Map(nodes.map((node, position) => [node.id, position]));
  if (!index.has(key)) return { keys: [], edges: [] };
  const parentOf = new Map();
  const children = new Map();
  for (const edge of edges) {
    if (edge.kind !== 'parent') continue;
    // A parent edge runs from the parent to the child, so the child is what
    // remembers its parent and the parent is what lists its children.
    parentOf.set(edge.to, edge.from);
    if (!children.has(edge.from)) children.set(edge.from, []);
    children.get(edge.from).push(edge.to);
  }
  const keep = new Set();
  const seed = nodes[index.get(key)];
  let seeds = [seed.id];
  if (seed.kind === 'tag') {
    seeds = [];
    for (const edge of edges) if (edge.kind === 'tag' && edge.to === seed.id) seeds.push(edge.from);
    keep.add(seed.id);
  }
  const chain = (id) => {
    let cursor = id;
    let guard = 0;
    while (cursor != null && guard < 10000) {
      keep.add(cursor);
      cursor = parentOf.get(cursor);
      guard += 1;
    }
  };
  const subtree = (id) => {
    const stack = [id];
    const seen = new Set();
    while (stack.length) {
      const current = stack.pop();
      if (seen.has(current)) continue;
      seen.add(current);
      keep.add(current);
      for (const child of children.get(current) ?? []) stack.push(child);
    }
  };
  for (const id of seeds) {
    chain(id);
    subtree(id);
  }
  // A reference line keeps the page it points at, and that page's own chain,
  // so the line the user can see is never cut in half.
  const keptRefs = edges.filter((edge) => edge.kind === 'reference'
    && keep.has(edge.from) && keep.has(edge.to));
  for (const edge of keptRefs) {
    chain(edge.to);
    subtree(edge.to);
  }
  // A tag whose page is kept stays visible, otherwise a page would lose the
  // label it is drawn with.
  for (const edge of edges) {
    if (edge.kind === 'tag' && keep.has(edge.from)) keep.add(edge.to);
  }
  return {
    keys: nodes.filter((node) => keep.has(node.id)).map((node) => node.id),
    edges: edges
      .map((edge, position) => (keep.has(edge.from) && keep.has(edge.to) ? position : -1))
      .filter((position) => position >= 0),
  };
}
