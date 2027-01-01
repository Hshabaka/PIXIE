// PIXIE features/graph/graph-sim: the picture's motion, as plain numbers. The
// places themselves come from graph-radial - the picture is a set of circles,
// not a simulation - so nothing here pushes or pulls. A dot that has been moved
// eases back to the place the layout gives it, a dot in the hand stays under the
// finger, and the tags stand in their row above the pages and never move.
// The air the row keeps above the topmost page of the view: a count circle is a
// wide mark, so the tags stand a circle's own height above it.
import { HOME_ID } from './graph-edges.mjs';

const TAG_ROW_LIFT = 118;
const TAG_ROW_STEP = 62;

// The tag row: one row above the pages, on the same vertical axis as Home, and
// spread evenly around that axis - half the tags either side - so the row is
// centred whatever its count (his note of 1 Jan: with four tags the old fill -
// middle, then right, then left - pushed the row off to the right and the last
// tag ran into the edge of the card). It is
// measured from the pages and laid out again only when the picture is arranged,
// never while it is being dragged - a row that slid sideways with every page he
// moved was worse than a row in the way.
export function tagRow(nodes, positions, anchorId = HOME_ID) {
  const tags = nodes.filter((node) => node.kind === 'tag' && positions.has(node.id));
  if (!tags.length) return null;
  let left = Infinity;
  let right = -Infinity;
  let top = Infinity;
  for (const node of nodes) {
    if (node.kind === 'tag') continue;
    const spot = positions.get(node.id);
    if (!spot) continue;
    left = Math.min(left, spot.x);
    right = Math.max(right, spot.x);
    top = Math.min(top, spot.y);
  }
  if (!Number.isFinite(top)) return null;
  const anchor = positions.get(anchorId);
  const middle = anchor ? anchor.x : (left + right) / 2;
  // The row stands a fixed distance above the Home of the view, not above the
  // topmost page: the tags and Home are the two fixed ends of the picture, so
  // the row never drops down to close a gap a shallow family leaves. A family
  // taller than that fixed distance lifts the row with it, so a wide family can
  // never reach into the tags.
  // The row stands one gap above the topmost page of the view. A family that
  // grows lifts the row with it, and a small family leaves no void between the
  // tags and the picture: the two ends of the card stay the tags and Home.
  const y = top - TAG_ROW_LIFT;
  const slots = new Map();
  tags.forEach((node, index) => {
    // Evenly spread about the axis: one tag sits on it, two straddle it, and the
    // row grows outward by the same step on both sides as tags are added.
    const step = index - ((tags.length - 1) / 2);
    slots.set(node.id, { x: middle + (step * TAG_ROW_STEP), y });
  });
  return slots;
}

export function initialPositions(nodes, layout) {
  const positions = new Map();
  for (const node of nodes) {
    const spot = layout?.positions?.get(node.id) ?? { x: 0, y: 0 };
    positions.set(node.id, { x: spot.x, y: spot.y, vx: 0, vy: 0 });
  }
  return positions;
}

// One step of the picture: every dot eases toward the place its circle gives it.
// The dot in the hand is the one exception - it goes where the finger is - and
// the moment it is let go it joins the others and returns to its slot.
export function stepPositions(nodes, positions, {
  dragId = null, holdIds = null, slots = null, ease = 0.28,
} = {}) {
  for (const node of nodes) {
    if (node.id === dragId) continue;
    // A family travels as one piece: while the dot in the hand is held, the
    // dots that hang below it are held too, at the distance the drag gives
    // them. Easing them back to their slots mid-drag would leave the family
    // lagging behind its own parent.
    if (holdIds && holdIds.has(node.id)) continue;
    const spot = positions.get(node.id);
    const slot = slots?.get(node.id);
    if (!spot || !slot) continue;
    spot.x += (slot.x - spot.x) * ease;
    spot.y += (slot.y - spot.y) * ease;
    spot.vx = 0;
    spot.vy = 0;
  }
  return positions;
}
