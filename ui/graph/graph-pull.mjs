// PIXIE ui/graph/graph-pull: where the dots are drawn while the picture is
// zoomed in past its whole-graph size. The dots joined to the one under the
// fingers are drawn closer to it, so its lines get shorter and its neighbours
// come into the view instead of running off it. Nothing moves in the physics:
// let the zoom out and every dot is drawn where it belongs again.
const PULL_MAX = 0.55;

// Who a dot is joined to, worked out once for a picture and a dot: the answer
// only changes when the lines do, and asking it again on every frame of a
// pinch is the same answer bought sixty times a second.
const joinedCache = new WeakMap();

function joinedOf(edges, id) {
  let byId = joinedCache.get(edges);
  if (!byId) { byId = new Map(); joinedCache.set(edges, byId); }
  let joined = byId.get(id);
  if (joined) return joined;
  joined = new Set();
  for (const edge of edges) {
    if (edge.from === id) joined.add(edge.to);
    else if (edge.to === id) joined.add(edge.from);
  }
  byId.set(id, joined);
  return joined;
}

export function pulledPositions({ positions, edges, focusId, amount }) {
  if (!focusId || amount <= 0.001) return positions;
  const centre = positions.get(focusId);
  if (!centre) return positions;
  const joined = joinedOf(edges, focusId);
  if (!joined.size) return positions;
  const share = 1 - (PULL_MAX * amount);
  const out = new Map();
  for (const [nodeId, spot] of positions) {
    if (nodeId === focusId || !joined.has(nodeId)) { out.set(nodeId, spot); continue; }
    out.set(nodeId, {
      x: centre.x + ((spot.x - centre.x) * share),
      y: centre.y + ((spot.y - centre.y) * share),
    });
  }
  return out;
}
