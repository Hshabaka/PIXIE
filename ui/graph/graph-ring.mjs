// PIXIE ui/graph/graph-ring: the ring a held dot wears
// The ring a held dot wears: its own actions, one to each side of the dot, each
// only as big as its icon. The ring belongs to its dot, not to the place the dot
// was when it opened - it is put where the dot is drawn on every frame the
// picture moves, so a zoom or a drag carries it along.
import { COPY, MARKS } from '../copy.mjs';
import { createIcon } from '../icons.mjs';

export function createRing({
  stage, getController, kindOfId, onAction, onPicked, closeActions,
}) {
  const ring = document.createElement('div');
  ring.className = 'graph-ring';
  ring.hidden = true;
  // The one dot the ring stands around, or null.
  let target = null;

  // Move stands above the dot, Tag to its right and Delete to its left (his note
  // of 1 Jan, fifth round: the three marks turn one place round, so Delete is
  // where Edit used to be). The same way round every time, so the hand learns
  // where to go without reading the icons. A tag has no pages under it, so it
  // offers Delete and Edit - its own name and colour - and with Delete on the
  // left, Edit takes the place below. A page no longer offers Edit: a page is
  // edited inside itself (his note of 31 Dec, fourth round addition).
  const RING = { page: ['move', 'delete', 'tag'], tag: ['delete', 'edit'], home: [] };
  const RING_SIDE = { move: 'up', tag: 'right', delete: 'left', edit: 'down' };
  const ringButtons = new Map();
  function ringButton(name, label, content) {
    const element = document.createElement('button');
    element.type = 'button';
    element.className = `graph-ring-btn is-${RING_SIDE[name]}`;
    element.dataset.action = name;
    element.setAttribute('aria-label', label);
    if (content.icon) element.append(createIcon(content.icon));
    else element.textContent = content.text;
    element.addEventListener('click', () => onAction(name));
    ring.append(element);
    ringButtons.set(name, element);
  }
  ringButton('move', COPY.graph.ring.move, { icon: 'move' });
  ringButton('delete', COPY.graph.ring.delete, { icon: 'delete' });
  ringButton('tag', COPY.graph.ring.tag, { text: MARKS.tag });
  ringButton('edit', COPY.graph.ring.edit, { icon: 'edit' });
  // Where the ring stands: centred on its dot, but never so close to an edge
  // that a button is cut off. A dot by the edge gets its ring nudged inward.
  const RING_EDGE = 4;
  // How far outside its mark the buttons stand, and how big one is: the buttons
  // clear the mark they surround, so a count circle's name stays readable.
  // Note 66: a button around a held dot is a finger's size, not a mouse's - a finger's width
  // across with a smaller glyph - and it stands clear of the mark it acts on.
  const RING_GAP = 16;
  const RING_BUTTON = 44;
  function sizeRing(spot) {
    const size = Math.round(2 * (spot.r + RING_GAP + (RING_BUTTON / 2)));
    ring.style.width = `${size}px`;
    ring.style.height = `${size}px`;
  }
  function placeRing(spot) {
    const box = stage.getBoundingClientRect();
    // The buttons stand on the ring's edge, so half the button reaches past it:
    // the edge the ring is kept inside is the button's, not the box's.
    const half = (ring.offsetWidth / 2) + (RING_BUTTON / 2);
    const lowX = half + RING_EDGE;
    const lowY = half + RING_EDGE;
    const x = Math.min(Math.max(spot.x, lowX), Math.max(lowX, box.width - lowX));
    const y = Math.min(Math.max(spot.y, lowY), Math.max(lowY, box.height - lowY));
    ring.style.left = `${x}px`;
    ring.style.top = `${y}px`;
  }
  // The ring is tied to its dot, not to the place the dot was when it opened: it
  // is put where the dot is drawn on every frame the picture paints, so a zoom or
  // a drag carries it along. The picture says when it has painted, so a picture
  // standing still costs the ring nothing.
  function follow() {
    if (!target) return;
    const spot = getController()?.screenOf(target);
    if (spot) { sizeRing(spot); placeRing(spot); }
  }
  function openRing(id) {
    const list = RING[kindOfId(id)] ?? [];
    if (!list.length) return;
    const spot = getController()?.screenOf(id);
    if (!spot) return;
    closeActions();
    target = id;
    onPicked(id);
    for (const [name, element] of ringButtons) element.hidden = !list.includes(name);
    sizeRing(spot);
    ring.hidden = false;
    placeRing(spot);
  }
  function closeRing() {
    if (!target) return;
    target = null;
    ring.hidden = true;
  }
  return {
    element: ring,
    open: openRing,
    close: closeRing,
    follow,
    get target() { return target; },
  };
}
