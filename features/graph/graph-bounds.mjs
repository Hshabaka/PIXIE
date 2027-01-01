// PIXIE features/graph/graph-bounds: the picture's pen. Nothing the graph draws
// may leave the card, whatever is done to it: the dots are kept inside a world
// box, and the view is kept so that box lands inside the canvas. Settling,
// dragging, a flick, a pan, a pinch, a rotation and the full-screen size all end
// in the same two clamps, so there is one rule instead of a special case per
// gesture. The room a card keeps clear is in pixels on the card, because a dot's
// radius and a label are drawn at a fixed pixel size whatever the zoom is.
const CARD_ROOM = Object.freeze({ top: 24, right: 18, bottom: 18, left: 18 });
// Breathing room around the outermost dot, in world units: the pen is larger
// than the picture it holds, and the soft wall pushes back inside a further
// margin, so no dot is drawn on the edge or lined up along it.
const PEN_PAD = 16;
const MIN_BOX = 40;
const MIN_SCALE = 0.05;

// The box the picture lives in: the bounds of the settled dots, padded. A mark
// is drawn as a disc around its place, so the box may be asked for the room each
// mark needs (`radius`, in world units, a Map by id or a function of id): without
// it the box holds only the centres, and the edge of a count circle is drawn
// outside the picture the fit was measured for.
// The room a mark asks for, asked once: a function of the id or a Map by id, and
// nothing at all when the caller keeps no room. Both the pen here and the fit in
// graph-fit.mjs measure the same way, so the rule is written once.
export function markRoom(radius) {
  if (!radius) return () => 0;
  return (id) => {
    const value = typeof radius === 'function' ? radius(id) : radius.get?.(id);
    return Number.isFinite(value) ? Math.max(0, value) : 0;
  };
}

export function penBox(positions, { pad = PEN_PAD, radius = null } = {}) {
  const room = markRoom(radius);
  let x0 = Infinity;
  let x1 = -Infinity;
  let y0 = Infinity;
  let y1 = -Infinity;
  for (const [id, spot] of positions) {
    if (!spot) continue;
    if (!Number.isFinite(spot.x) || !Number.isFinite(spot.y)) continue;
    const r = room(id);
    x0 = Math.min(x0, spot.x - r);
    x1 = Math.max(x1, spot.x + r);
    y0 = Math.min(y0, spot.y - r);
    y1 = Math.max(y1, spot.y + r);
  }
  if (!Number.isFinite(x0)) return { x0: 0, x1: MIN_BOX, y0: 0, y1: MIN_BOX };
  return {
    x0: x0 - pad, x1: x1 + pad, y0: y0 - pad, y1: y1 + pad,
  };
}

// A dot inside the pen, and its speed killed on the side it hit, so a wall is
// something the picture leans on instead of a place it keeps pushing at.
export function clampSpot(spot, box) {
  if (!spot || !box) return spot;
  if (spot.x < box.x0) { spot.x = box.x0; if (spot.vx < 0) spot.vx = 0; }
  else if (spot.x > box.x1) { spot.x = box.x1; if (spot.vx > 0) spot.vx = 0; }
  if (spot.y < box.y0) { spot.y = box.y0; if (spot.vy < 0) spot.vy = 0; }
  else if (spot.y > box.y1) { spot.y = box.y1; if (spot.vy > 0) spot.vy = 0; }
  return spot;
}

// The same point without its speed, for a drag target or a coasting dot.
export function clampPoint(point, box) {
  if (!point || !box) return point;
  return {
    x: Math.max(box.x0, Math.min(box.x1, point.x)),
    y: Math.max(box.y0, Math.min(box.y1, point.y)),
  };
}

// The scale the whole box needs to sit inside the card, and the smallest zoom
// that still shows all of it. Zooming in past this is the one thing that puts
// dots off the card, so the view never goes there.
export function fitScale(box, { width = 0, height = 0, room = CARD_ROOM } = {}) {
  const spanX = Math.max(1, box.x1 - box.x0);
  const spanY = Math.max(1, box.y1 - box.y0);
  const usableWidth = Math.max(20, width - room.left - room.right);
  const usableHeight = Math.max(20, height - room.top - room.bottom);
  return Math.max(MIN_SCALE, Math.min(usableWidth / spanX, usableHeight / spanY));
}

// How far past the whole-graph size the picture may be zoomed in. At or below
// the fit every dot is on the card; past it the picture is bigger than the card
// by design, so the outer dots may sit outside the view - which is what zooming
// in is for - and the view is held so the card never loses the picture.
const ZOOM_IN_ALLOW = 3;

// A view that keeps the picture where it should be: whole and on the card at the
// fit, and never lost off it when zoomed in past the fit.
export function clampView(view, box, { width = 0, height = 0, room = CARD_ROOM } = {}) {
  const base = view ?? { k: 1, x: 0, y: 0 };
  if (!box || !(width > 0) || !(height > 0)) return base;
  const fit = fitScale(box, { width, height, room });
  const k = Math.max(MIN_SCALE, Math.min(base.k, fit * ZOOM_IN_ALLOW));
  const left = box.x0 * k;
  const right = box.x1 * k;
  const top = box.y0 * k;
  const bottom = box.y1 * k;
  const usableWidth = Math.max(20, width - room.left - room.right);
  const usableHeight = Math.max(20, height - room.top - room.bottom);
  // While the picture is no wider than the card it is kept whole on it, and
  // centred: there is nothing to pan to, so a drag cannot park a whole picture
  // off to one side where it reads as broken and nothing puts it back. Once it
  // is wider than the card, the middle of the card is kept over the picture, so
  // a pan can reach any part of it and can never leave the picture entirely.
  const spanX = () => {
    if ((right - left) <= usableWidth) {
      const middle = (width - left - right) / 2;
      return [middle, middle];
    }
    return [(width / 2) - right, (width / 2) - left];
  };
  const spanY = () => {
    if ((bottom - top) <= usableHeight) {
      const middle = (height - top - bottom) / 2;
      return [middle, middle];
    }
    return [(height / 2) - bottom, (height / 2) - top];
  };
  const [loX, hiX] = spanX();
  const [loY, hiY] = spanY();
  const x = loX <= hiX ? Math.max(loX, Math.min(hiX, base.x)) : (loX + hiX) / 2;
  const y = loY <= hiY ? Math.max(loY, Math.min(hiY, base.y)) : (loY + hiY) / 2;
  return { k, x, y };
}
