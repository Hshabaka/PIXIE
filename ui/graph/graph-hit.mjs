// PIXIE ui/graph/graph-hit: the dot under a screen point, nearest first.
// Kept apart from the painting so a test can ask where a tap lands without a
// canvas, and so the drawer holds drawing only. The radius is a finger's, not
// a pixel's: a dot is small, the thing you may tap is not.
export function hitTest(nodes, positions, view, point, radius = 22) {
  // The reach of a mark is a finger's: a dot is small, a count circle is as wide
  // as it is drawn, so the reach may be given per node.
  const reachOf = typeof radius === 'function' ? radius : () => radius;
  let best = null;
  let bestDistance = Infinity;
  for (const node of nodes) {
    if (!positions.has(node.id)) continue;
    // A page of a filtered way in is a signpost on the line, not a place he can
    // open: it takes no tap.
    if (node.pathOf) continue;
    const spot = positions.get(node.id);
    const x = (spot.x * view.k) + view.x;
    const y = (spot.y * view.k) + view.y;
    const distance = Math.hypot(point.x - x, point.y - y);
    if (distance < reachOf(node) && distance < bestDistance) {
      bestDistance = distance;
      best = node.id;
    }
  }
  return best;
}

// The world point under a screen point, so a dot can be pinned exactly where
// the finger is rather than jumping its centre under it.
export function worldPoint(view, point) {
  return { x: (point.x - view.x) / view.k, y: (point.y - view.y) / view.k };
}

// How far a dot sits from the finger that grabbed it, in world units: the dot
// keeps that offset while it is dragged instead of snapping its centre.
export function grabOffset(positions, view, id, point) {
  const spot = positions.get(id);
  const world = worldPoint(view, point);
  return spot ? { dx: spot.x - world.x, dy: spot.y - world.y } : { dx: 0, dy: 0 };
}

// The node list of one picture, indexed once: `kindOf` is asked on every pointer
// move, and a scan of the picture per question is the picture squared. The index
// is keyed by the list itself, so a new picture gets a new one.
const indexByNodes = new WeakMap();
function indexOf(nodes) {
  let index = indexByNodes.get(nodes);
  if (!index) {
    index = new Map(nodes.map((node) => [node.id, node]));
    indexByNodes.set(nodes, index);
  }
  return index;
}

export function kindOf(nodes, id) {
  return indexOf(nodes).get(id)?.kind ?? null;
}

// The dot itself, from the same index: the picture asks for one by id on every
// frame and on every pointer move.
export function nodeOf(nodes, id) {
  return indexOf(nodes).get(id) ?? null;
}

// Where a dot sits on screen, so a ring or a ghost can be placed on it.
