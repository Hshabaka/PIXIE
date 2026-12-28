// PIXIE ui/graph/graph-hit: the dot under a screen point, nearest first.
// Kept apart from the painting so a test can ask where a tap lands without a
// canvas, and so the drawer holds drawing only.
export function hitTest(nodes, positions, view, point, hidden = null, radius = 18) {
  let best = null;
  let bestDistance = Infinity;
  for (const node of nodes) {
    if (!positions.has(node.id) || (hidden && hidden.has(node.id))) continue;
    const spot = positions.get(node.id);
    const x = (spot.x * view.k) + view.x;
    const y = (spot.y * view.k) + view.y;
    const distance = Math.hypot(point.x - x, point.y - y);
    if (distance < radius && distance < bestDistance) {
      bestDistance = distance;
      best = node.id;
    }
  }
  return best;
}
