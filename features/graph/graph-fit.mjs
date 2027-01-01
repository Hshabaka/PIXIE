// PIXIE features/graph/graph-fit: the scale and centre that put the whole
// picture, labels included, inside its card. A label is drawn centred above
// its dot at a fixed pixel size, so its room is reserved in pixels on the card
// rather than converted into world units: that keeps the fit a single
// calculation instead of a scale that chases its own label widths. Only the
// outermost dots on each side pay for a label, because only their labels can
// leave the picture.
// The anchor is Home: the picture is framed so Home sits on the card's own
// vertical centre line, just above the bottom edge, and the tree grows up from
// it. Framing on the middle of the bounding box instead puts Home wherever the
// lopsided tree happens to leave it, which is not where he wants it.
import { markRoom } from './graph-bounds.mjs';

const BOTTOM_PAD = 56;
const TOP_PAD = 44;

export function fitTarget(positions, {
  nodes = [], width = 0, height = 0, anchorId = null,
  bottomPad = BOTTOM_PAD, topPad = TOP_PAD, radiusOf = null,
} = {}) {
  const list = nodes.length ? nodes : [...positions.keys()].map((id) => ({ id, title: '' }));
  const placed = [];
  for (const node of list) {
    const spot = positions.get(node.id);
    if (spot) placed.push({ node, spot });
  }
  if (!placed.length) {
    return { k: 1, cx: 0, cy: 0, px: width / 2, py: height / 2 };
  }
  // A mark is drawn as a disc around its place, so the picture is measured to the
  // edge of the mark, not to its centre: a count circle's edge is the thing that
  // must stay on the card.
  const room = markRoom(radiusOf);
  const anchor = anchorId ? positions.get(anchorId) : null;
  let x0 = Infinity;
  let x1 = -Infinity;
  let y0 = Infinity;
  let y1 = -Infinity;
  for (const { node, spot } of placed) {
    const r = room(node.id);
    x0 = Math.min(x0, spot.x - r);
    x1 = Math.max(x1, spot.x + r);
    y0 = Math.min(y0, spot.y - r);
    y1 = Math.max(y1, spot.y + r);
  }
  // Ultima's own framing: the dots inside the card with a fixed side room kept
  // across for names and a fixed top and bottom, centred, and the zoom kept between
  // 0.1 and 2.2.
  // With an anchor the picture is measured from it, not from the box: the
  // furthest dot on either side sets the room it needs, so the anchor can sit on
  // the centre line with the whole tree still on the card.
  const spanAcross = Math.max(60, anchor ? 2 * Math.max(anchor.x - x0, x1 - anchor.x) : x1 - x0);
  const spanDown = Math.max(60, y1 - y0);
  // A narrow card cannot afford that side room for names and still show a
  // picture: on a phone the reserve is smaller, so the picture and its names are
  // read at a size a hand can use.
  const across = width < 700 ? 64 : 150;
  if (!anchor) {
    const usable = Math.max(120, height - topPad - bottomPad);
    let k = Math.max(0.1, Math.min(2.2, Math.min((width - across) / spanAcross, (height - 62) / spanDown)));
    // A picture taller than the room between the tag row and the foot is framed
    // for that room, not for the whole card: the tag row is not a place the
    // picture may grow into.
    if (spanDown * k > usable) k = usable / spanDown;
    const half = (spanDown * k) / 2;
    // A picture that fits is centred where it always was; one that reaches the
    // top or the foot is slid back inside instead of running off the card.
    const py = Math.max(topPad + half, Math.min(height - bottomPad - half, height / 2));
    return {
      k,
      cx: (x0 + x1) / 2,
      cy: (y0 + y1) / 2,
      px: width / 2,
      py,
    };
  }
  const k = Math.max(0.1, Math.min(2.2, Math.min(
    (width - across) / spanAcross,
    (height - topPad - bottomPad) / spanDown,
  )));
  // Anything that hangs below the anchor - a family wide enough to reach past
  // its own foot - lifts the anchor by exactly that much, so the whole picture
  // is on the card instead of running off the bottom.
  const below = Math.max(0, y1 - anchor.y);
  return {
    k,
    cx: anchor.x,
    cy: anchor.y,
    px: width / 2,
    py: height - bottomPad - (below * k),
  };
}
