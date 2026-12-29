// PIXIE features/graph: what counts as a tap on the live graph. A real press
// travels a few pixels even when the person means to tap, because a finger
// rolls and a mouse shifts on the button; a travel past the slop is a drag.
// Behavioural reference: Ultima's 28-pixel tap window, not a 4-pixel slop that turned
// every real tap into a drag.
export const TAP_SLOP = 28;

export function isTap(distance) {
  return Number.isFinite(distance) && Math.abs(distance) <= TAP_SLOP;
}
