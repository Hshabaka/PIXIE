// PIXIE features/graph/graph-names: how wide a page's name is on the card, in
// screen pixels, so the places that must keep clear of a name can ask before
// anything is measured - the room a carried dot needs, the pen the picture is kept
// inside, and the space between two pages of a branch clump (his note of 1 Jan:
// widen the clump so no name is dropped).
//
// The drawing uses the same two numbers, so a name that fits in the space this
// file asks for is drawn at its full size.
export const LABEL_MAX = 22;
const LABEL_CHAR = 7;

export function labelWidth(node) {
  return 10 + (Math.min(LABEL_MAX, String(node?.title ?? '').length) * LABEL_CHAR);
}
