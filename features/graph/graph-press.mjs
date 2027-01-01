// PIXIE features/graph/graph-press: what one press means, from three numbers.
// A press that stays put on a dot is a tap; held longer without moving it is
// the long press that opens the ring; moved off a dot it pans the picture, and
// moved from a dot it drags that dot, which the canvas handles before it ever
// asks what a release means. A real finger rolls and a
// real mouse shifts on the button, so the slop is generous: a few pixels of
// travel must never turn an intended tap into a lift.
const TAP_SLOP = 14;
// The empty picture asks for a longer drag before it reads as a pan: a thumb
// resting on the card rolls a few pixels, and that must never slide the whole
// picture out from under him. A dot keeps the shorter slop, because a dot is
// picked up and put down, not swiped.
export const PAN_SLOP = 28;
export const HOLD_MS = 450;

export function travelled(from, to) {
  if (!from || !to) return 0;
  return Math.hypot(to.x - from.x, to.y - from.y);
}

export function isTapDistance(distance) {
  return Number.isFinite(distance) && Math.abs(distance) <= TAP_SLOP;
}

// `onNode` is whether the press started on a dot, `distance` how far it has
// travelled since, `elapsed` how long it has been held in milliseconds.
export function pressIntent({ onNode = false, distance = 0, elapsed = 0 } = {}) {
  const still = isTapDistance(distance);
  if (onNode) {
    if (still && elapsed >= HOLD_MS) return 'hold';
    return still ? 'tap' : 'pan';
  }
  return distance > PAN_SLOP ? 'pan' : 'none';
}
