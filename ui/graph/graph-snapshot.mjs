// PIXIE ui/graph/graph-snapshot: a read-only view of what the canvas is
// drawing, because a canvas has no DOM to query. Tests and the E2E read this
// instead of reaching into the physics or the pixels.
export function buildSnapshot({
  nodes, edges, positions, state, view, shownEdges,
}) {
  const ids = new Set(nodes.map((node) => node.id));
  return {
    positions: Object.fromEntries([...positions.entries()]
      .map(([id, spot]) => [id, { x: spot.x, y: spot.y }])),
    nodes: [...ids],
    edges: (shownEdges ?? edges).map((edge) => `${edge.from}>${edge.to}:${edge.kind}`),
    selectedId: state.selectedId,
    picked: [...(state.picked ?? [])],
    highlight: state.highlight
      ? { seed: state.highlight.seed, mode: state.highlight.mode, keys: state.highlight.keys }
      : null,
    dragging: state.dragNode?.id ?? null,
    // The pages a carried group is holding, so a test can see the pile the drag
    // has gathered and what it would drop.
    group: state.dragGroup ? [...state.dragGroup.ids] : [],
    // What the dot in the hand would land on, so a test can see the drop before
    // it is let go.
    dropTarget: state.dropTarget ?? null,
    // How far the page under the hand has grown, so a check can see the swell.
    dropGrow: state.dropGrow ?? 0,
    view: { ...view },
    alpha: state.alpha,
  };
}
