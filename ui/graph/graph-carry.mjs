// PIXIE ui/graph/graph-carry: what a carried dot may do
// What a carried dot may do: the room it has on the card, the room a whole pile
// needs, the dot under the hand, the level of the tag row, and the picked pages
// that travel as one piece. Geometry only: it reads the picture and never moves
// it.
import { COUNT_RADIUS, DOT_ZOOM_CAP } from './graph-draw.mjs';
import { grabOffset, hitTest, kindOf, nodeOf, worldPoint } from './graph-hit.mjs';

// A picked group is carried as one piece: the other picked dots gather into a
// pile around the dot in the hand and travel with it. The pile is measured in
// pixels on the card, so it reads the same at any zoom, and its dots stand a
// hair apart rather than on top of each other.
const PILE_AIR = 6;

export function createCarry({
  nodes, positions, viewPos, state, visible, rect, labelWidth, markBase,
  getView, getFitK, getCountIds,
}) {
  const kind = (id) => kindOf(nodes, id);
  const here = (point) => worldPoint(getView(), point);
  const markScale = () => Math.max(0.6, Math.min(1.35, getView().k / getFitK()));
  // The room a dragged dot may use: the whole card, less the room its own name
  // needs, so a dot can be put at the edge without half a name hanging off it.
  function dragBox(id) {
    const node = nodeOf(nodes, id);
    const box = rect();
    const k = getView().k || 1;
    const halfPx = Math.min(((node ? labelWidth(node) : 40) / 2) + 10, box.width * 0.42);
    const sidePx = 14;
    const topPx = 24;
    const x0 = ((0 - getView().x) / k) + (halfPx / k);
    const x1 = ((box.width - getView().x) / k) - (halfPx / k);
    const y0 = ((0 - getView().y) / k) + (topPx / k);
    const y1 = ((box.height - getView().y) / k) - (sidePx / k);
    return {
      x0: Math.min(x0, x1), x1: Math.max(x0, x1),
      y0: Math.min(y0, y1), y1: Math.max(y0, y1),
    };
  }

  // The room a whole pile needs inside the room its dot in the hand needs: a
  // group carried to the edge of the card keeps its shape instead of folding
  // onto itself, and no dot of it leaves the card.
  function shrinkBox(box, room) {
    const midX = (box.x0 + box.x1) / 2;
    const midY = (box.y0 + box.y1) / 2;
    return {
      x0: Math.min(box.x0 + room, midX),
      x1: Math.max(box.x1 - room, midX),
      y0: Math.min(box.y0 + room, midY),
      y1: Math.max(box.y1 - room, midY),
    };
  }

  // A dot whose filter is off is not on the picture, so nothing can be tapped or
  // held there: the empty space where a hidden tag used to be answers as empty
  // canvas, instead of opening that tag's ring.
  const reachOf = (node) => (getCountIds().has(node.id) ? (COUNT_RADIUS * Math.min(1.5, getView().k)) + 10 : 22);
  const hit = (point) => hitTest(nodes.filter(visible), viewPos, getView(), point, reachOf);
  // What a dot in the hand is over: the dot in the hand is never the answer,
  // because it is under the finger by definition. Without this, a drop only
  // landed when the finger happened to sit nearer the target's centre than the
  // carried dot's own, so a drop that looked right could quietly do nothing.
  const hitUnder = (point, exclude) => hitTest(
    nodes.filter((node) => visible(node) && node.id !== exclude), viewPos, getView(), point, reachOf,
  );
  // The level of the tag row on the card: a dot in the hand that reaches it is
  // close enough to the bar for the drop to be worth aiming at, so the bar grows
  // for that moment. A row that is filtered away has no level to reach.
  function tagRowBounds() {
    const row = { top: Infinity, left: Infinity, right: -Infinity };
    for (const node of nodes) {
      if (node.kind !== 'tag' || !visible(node)) continue;
      const spot = viewPos.get(node.id);
      if (!spot) continue;
      const x = (spot.x * getView().k) + getView().x;
      row.top = Math.min(row.top, (spot.y * getView().k) + getView().y);
      row.left = Math.min(row.left, x);
      row.right = Math.max(row.right, x);
    }
    if (!Number.isFinite(row.top)) return null;
    // A name is drawn above its dot and wider than it, so the row it keeps
    // reaches a name's width past the outermost dots.
    return { top: row.top, left: row.left - 70, right: row.right + 70 };
  }
  const grab = (id, point) => grabOffset(positions, getView(), id, point);

  // The picked pages a drag carries as one: the dot in the hand is one of them
  // and there are at least two. A tag in the group is not carried - a tag is not
  // a page and has no parent to change - so only the pages travel.
  function groupOf(id) {
    if (!state.picked || state.picked.size < 2) return null;
    if (!state.picked.has(id) || kind(id) !== 'page') return null;
    const ids = [...state.picked].filter((pick) => kind(pick) === 'page');
    return ids.length >= 2 ? ids : null;
  }

  // Where each companion of the dot in the hand stands while the group is in the
  // air: a ring around it, so the dot he is holding keeps the middle and the
  // rest of the pile reads as one thing gathered with it.
  function pileOffsets(ids, heldId) {
    const others = ids.filter((id) => id !== heldId);
    const k = getView().k || 1;
    const scale = Math.min(DOT_ZOOM_CAP, Math.max(0.1, k));
    const roomOf = (id) => {
      const node = nodeOf(nodes, id);
      return node ? markBase(node) * scale : 10;
    };
    // The ring the pile stands on: far enough that the widest mark in it clears
    // the dot in the hand, and no further.
    const radius = (roomOf(heldId) + Math.max(...others.map(roomOf)) + PILE_AIR) / k;
    const out = new Map();
    others.forEach((id, index) => {
      // One companion stands beside the dot in the hand; more than one ring
      // around it, starting above so the name under the held dot stays clear.
      const angle = others.length === 1 ? 0 : (-Math.PI / 2) + ((Math.PI * 2 * index) / others.length);
      out.set(id, { dx: Math.cos(angle) * radius, dy: Math.sin(angle) * radius });
    });
    return out;
  }

  // Where the camera stands for a given set of dot places: the whole picture,
  // names included, inside the card, Home of the view on the centre line above
  // the foot. It is worked out from the places it is given, so a transition can
  // ask for the camera of a picture that has not been drawn yet.
  // The room a mark is drawn in around its own place, in world units. The fit
  // has to hold the whole mark on the card: measuring to the centres alone drew
  // a wide family's outermost count circle half off the card's edge on a phone.
  // The drawn radius is a pixel size times the zoom, which is at most the base
  // size in world units, so the base size is what the framing reserves.
  // The size a mark is drawn at, before the zoom: a count circle is the widest,
  // Home is the anchor, a tag is the smallest mark, and a page grows with the
  // lines that reach it. The framing and the controls that stand around a dot
  // both read it from here.
  return {
    kind, here, markScale, dragBox, shrinkBox, reachOf, hit, hitUnder,
    tagRowBounds, grab, groupOf, pileOffsets,
  };
}
