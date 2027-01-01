// PIXIE features/graph/graph-motion: the feel of a live picture, as numbers.
// A dragged dot springs after the finger instead of teleporting to it (ease),
// a flick keeps a little momentum that dies away (decay, flickVelocity), and a
// zoom glides to its target instead of jumping (zoomStep). Every function here
// is a plain calculation, so the motion can be checked without a browser.
// Behavioural reference: Ultima's graph, which he named as the feel he wants.
const FRAME_MS = 1000 / 60;
const COAST_DECAY = 0.92;
const COAST_FLOOR = 0.02;
const ZOOM_RATE = 0.16;
// How many of the last pointer positions a flick is read from: enough for the
// speed to be steady, few enough that the flick is the end of the gesture.
export const SAMPLE_LIMIT = 8;
// A flick is a nudge, not a throw: the picture may slide a little past the
// finger and must never leave the card. Real pointer samples can be a fraction
// of a millisecond apart, and an uncapped ratio would send the view thousands
// of pixels away in one release.
const MAX_FLICK = 24;

export function ease(dt, tau) {
  if (!(tau > 0) || !(dt > 0)) return 1;
  return 1 - Math.exp(-dt / tau);
}

// Elapsed time in frames, bounded so a stalled tab cannot fling anything.
function frameShare(dt) {
  if (!(dt > 0)) return 1;
  return Math.max(0.25, Math.min(4, dt / FRAME_MS));
}

export function decay(dt) {
  return Math.pow(COAST_DECAY, frameShare(dt));
}

export function coasting(velocity) {
  return Math.hypot(velocity?.x ?? 0, velocity?.y ?? 0) > COAST_FLOOR;
}

// What a release keeps: the distance the finger covered per frame over the last
// few samples, so a flick glides and a slow let-go does not.
export function flickVelocity(samples) {
  const list = Array.isArray(samples) ? samples.filter((sample) => sample && Number.isFinite(sample.t)) : [];
  if (list.length < 2) return { x: 0, y: 0 };
  const first = list[Math.max(0, list.length - SAMPLE_LIMIT)];
  const last = list[list.length - 1];
  const dt = last.t - first.t;
  if (!(dt > 0)) return { x: 0, y: 0 };
  const x = ((last.x - first.x) / dt) * FRAME_MS;
  const y = ((last.y - first.y) / dt) * FRAME_MS;
  const speed = Math.hypot(x, y);
  // A sample without both numbers is not a flick: better no glide than a NaN
  // that would carry the whole view off the picture.
  if (!Number.isFinite(speed)) return { x: 0, y: 0 };
  if (speed <= MAX_FLICK) return { x, y };
  const share = MAX_FLICK / speed;
  return { x: x * share, y: y * share };
}

// One frame of a zoom gliding toward its target: the scale and the two offsets
// ease together, and the world point under the fingers stays under them.
export function zoomStep(view, target, dt) {
  const share = 1 - Math.pow(1 - ZOOM_RATE, frameShare(dt));
  const k = view.k + ((target.k - view.k) * share);
  const x = view.x + (((target.px - (target.wx * k)) - view.x) * share);
  const y = view.y + (((target.py - (target.wy * k)) - view.y) * share);
  const settled = Math.abs(target.k - k) < 0.002
    && Math.abs(target.px - (target.wx * k) - x) < 0.25
    && Math.abs(target.py - (target.wy * k) - y) < 0.25;
  if (!settled) return { view: { k, x, y }, done: false };
  return { view: { k: target.k, x: target.px - (target.wx * target.k), y: target.py - (target.wy * target.k) }, done: true };
}
