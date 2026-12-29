// PIXIE features/graph/graph-forces: the two forces a live graph needs, as
// numbers in and numbers out. Repulsion keeps nodes apart, a spring pulls each
// edge toward its rest length, and a tag line rests a little longer than a
// parent line so tags sit outside the tree they label.
// Behavioural reference: Ultima's graph, rebuilt over PIXIE's edge kinds.
export const REPEL = 1400;
export const REPEL_REACH = 300;
export const SPRING = 0.03;
export const REST_PARENT = 50;
export const REST_TAG = 70;
export const SPEED_CAP = 6;

export function clampSpeed(value) {
  return Math.max(-SPEED_CAP, Math.min(SPEED_CAP, value));
}

// Inverse-square push, zero beyond the reach so distant nodes cost nothing.
export function repel(a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const squared = (dx * dx) + (dy * dy) + 0.01;
  if (squared > REPEL_REACH * REPEL_REACH) return;
  const force = REPEL / (squared * Math.sqrt(squared));
  a.vx -= dx * force;
  a.vy -= dy * force;
  b.vx += dx * force;
  b.vy += dy * force;
}

// A spring only pulls when the line is longer than its rest length, and it
// tightens around a node being dragged so the picture keeps its shape.
export function spring(a, b, rest, dragId, edge) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const distance = Math.sqrt((dx * dx) + (dy * dy)) + 0.01;
  let force = (distance - rest) * SPRING;
  if (force > 0 && dragId && (edge.from === dragId || edge.to === dragId)) force *= 1.15;
  const fx = (dx / distance) * force;
  const fy = (dy / distance) * force;
  a.vx += fx;
  a.vy += fy;
  b.vx -= fx;
  b.vy -= fy;
}
