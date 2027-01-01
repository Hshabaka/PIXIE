// PIXIE ui/graph/view-facts: what the picture is made of, read from the graph
// and the pages - which page an id names, what a picture's key is, what each dot
// wears, and which page a view hangs from. Plain functions, no state.
export function pageOf(pages, id) {
  return (pages ?? []).find((page) => page.id === id) ?? null;
}

// Two graphs with the same pages but a different parent are different pictures,
// and a tag keeps its lines when renamed, so its name and colour are part of the
// key too.
export function edgeKey(graphNow) {
  const nodes = graphNow.nodes
    .map((node) => `${node.id}:${node.title ?? ''}:${node.colorToken ?? ''}`).join(',');
  const edges = graphNow.edges
    .map((edge) => `${edge.kind}:${edge.from}>${edge.to}`).join(',');
  return `${nodes}|${edges}`;
}

// What each dot wears under it: a clock for an hour, a bell for a reminder, the
// arrows for a repeat.
export function markMap(graphNow) {
  const byId = new Map();
  for (const node of graphNow.nodes) byId.set(node.id, node.marks ?? []);
  return byId;
}

// One step up from where the reader stands: the page the current one hangs from.
export function parentOfRoot(pages, id) {
  return id ? (pageOf(pages, id)?.parentId ?? null) : null;
}
