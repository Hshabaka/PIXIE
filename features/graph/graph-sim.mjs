// PIXIE features/graph/graph-sim: the live graph's motion, as plain numbers.
// Nodes start on a ring, every step pushes them apart, springs pull each edge
// toward its rest length, and a gentle pull toward the middle keeps the picture
// from drifting away. Cooling (alpha) is the caller's: a fresh picture starts
// warm and a settled one stops, so nothing animates forever.
// Behavioural reference: Ultima's graph, rebuilt here over PIXIE's node and
// edge shape (id/kind/title, from/to/kind) rather than copied.
import {
  REST_PARENT, REST_TAG, clampSpeed, repel, spring,
} from './graph-forces.mjs';

const CENTRE_PULL = 0.004;
const DAMPING = 0.8;

// A deterministic ring, so the same pages always open the same way.
export function initialPositions(nodes) {
  const positions = new Map();
  const count = nodes.length || 1;
  nodes.forEach((node, index) => {
    const angle = (index / count) * Math.PI * 2;
    const radius = 60 + (count * 4);
    positions.set(node.id, {
      x: Math.cos(angle) * radius, y: Math.sin(angle) * radius, vx: 0, vy: 0,
    });
  });
  return positions;
}

// One step of the simulation. `visible(id)` lets an isolation hide nodes: a
// hidden node is neither pushed, pulled nor moved. A dragged node stays under
// the pointer and still pushes the others.
export function stepPositions(nodes, edges, positions, {
  alpha = 0.72, dragId = null, visible = () => true,
} = {}) {
  const shown = nodes.filter((node) => positions.has(node.id) && visible(node.id));
  for (let i = 0; i < shown.length; i += 1) {
    for (let j = i + 1; j < shown.length; j += 1) {
      repel(positions.get(shown[i].id), positions.get(shown[j].id));
    }
  }
  for (const edge of edges) {
    if (!visible(edge.from) || !visible(edge.to)) continue;
    const from = positions.get(edge.from);
    const to = positions.get(edge.to);
    if (!from || !to) continue;
    spring(from, to, edge.kind === 'tag' ? REST_TAG : REST_PARENT, dragId, edge);
  }
  for (const node of shown) {
    const spot = positions.get(node.id);
    if (node.id === dragId) {
      spot.vx = 0; spot.vy = 0;
      continue;
    }
    // The speed cap bounds spring travel; the pull toward the middle keeps a
    // disconnected page from coasting out of the picture.
    spot.vx = clampSpeed((spot.vx - (spot.x * CENTRE_PULL)) * DAMPING);
    spot.vy = clampSpeed((spot.vy - (spot.y * CENTRE_PULL)) * DAMPING);
    spot.x += spot.vx * alpha;
    spot.y += spot.vy * alpha;
  }
  return positions;
}

// Run the layout to rest in one go, for reduced motion: the map opens settled
// instead of animating.
export function settlePositions(nodes, edges, positions, { visible } = {}) {
  let alpha = 0.72;
  let guard = 0;
  while (alpha > 0.025 && guard < 400) {
    stepPositions(nodes, edges, positions, { alpha, visible });
    alpha *= 0.965;
    guard += 1;
  }
  for (const spot of positions.values()) {
    spot.vx = 0;
    spot.vy = 0;
  }
  return positions;
}
