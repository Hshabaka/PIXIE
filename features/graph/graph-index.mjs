// PIXIE features/graph/graph-index: the children of a page, built once from the
// edges. A page has at most one parent and any
// number of children, so the index is two maps and no more: who a page hangs
// from, and who hangs from it. The tree is drawn as two line kinds - root for
// Home's own line and parent below it - and both are the same relation here.
// Tag and reference edges stay in the edge list and are not indexed: nothing
// asks what links to a page.
export function indexGraph(edges) {
  const parentOf = new Map();
  const childrenOf = new Map();
  for (const edge of edges ?? []) {
    if (edge.kind !== 'parent' && edge.kind !== 'root') continue;
    parentOf.set(edge.to, edge.from);
    if (!childrenOf.has(edge.from)) childrenOf.set(edge.from, []);
    childrenOf.get(edge.from).push(edge.to);
  }
  return { parentOf, childrenOf };
}

export function childrenOf(index, id) {
  return index?.childrenOf.get(id) ?? [];
}
