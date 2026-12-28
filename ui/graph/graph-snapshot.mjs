// PIXIE ui/graph/graph-snapshot: a read-only view of what the canvas is
// drawing, because a canvas has no DOM to query. Tests and the E2E read this
// instead of reaching into the physics or the pixels.
export function buildSnapshot({
  nodes, edges, positions, hidden, state, view,
}) {
  return {
    positions: Object.fromEntries([...positions.entries()]
      .map(([id, spot]) => [id, { x: spot.x, y: spot.y }])),
    visible: nodes.filter((node) => !hidden?.has(node.id)).map((node) => node.id),
    edges: edges.filter((edge) => !hidden?.has(edge.from) && !hidden?.has(edge.to))
      .map((edge) => `${edge.from}>${edge.to}:${edge.kind}`),
    focusId: state.focusId,
    selectedId: state.selectedId,
    isolated: state.isolated?.seed ?? null,
    view: { ...view },
    alpha: state.alpha,
  };
}
