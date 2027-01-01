// PIXIE features/graph/graph-zoom: the two numbers a zoom needs, as plain
// values - the scale a gesture asks for, and where the picture lands once the
// scale changes. A pinch asks for the ratio of the two fingers' distance; a
// wheel asks for a factor of its own. Zooming keeps the point under the
// fingers still, so the picture grows around what is being looked at instead
// of sliding away from it, and the scale never leaves the limits: a picture
// zoomed to nothing can never be got back.
export const ZOOM_LIMITS = Object.freeze({ min: 0.1, max: 3 });

function distance(a, b) {
  if (!a || !b) return 0;
  return Math.hypot(b.x - a.x, b.y - a.y);
}

export function pinchFactor(from, to) {
  const before = distance(from?.a, from?.b);
  const after = distance(to?.a, to?.b);
  if (!(before > 0) || !(after > 0)) return 1;
  return after / before;
}

export function clampScale(k, limits = ZOOM_LIMITS) {
  if (!Number.isFinite(k) || k <= 0) return 1;
  return Math.max(limits.min, Math.min(limits.max, k));
}
