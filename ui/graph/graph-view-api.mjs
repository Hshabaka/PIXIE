// PIXIE ui/graph/graph-view-api: everything the picture offers the view it hangs
// in - the tap and the empty tap, the Home of the view and the way back to the
// whole graph, the isolation a search stands in, the filters, the keys and the
// pointer, and the small set of calls a page around it makes. It works on the
// scene the canvas keeps, so a step that moves the Home or the zoom is the same
// step the canvas paints.
import { highlightSet } from '../../features/graph/graph-highlight.mjs';
import { penBox } from '../../features/graph/graph-bounds.mjs';
import { attachGesture } from './graph-gesture.mjs';
import { attachKeys } from './graph-keys.mjs';
import { buildSnapshot } from './graph-snapshot.mjs';

export function createViewApi({
  canvas, nodes, edges, positions, state, shared, momentum, focus,
  camera, loop, carry, face, arrange, paint, zoomTo, rect, dropBox,
  visible, nodeById, held, hangsFrom, markBase, getViewPos, getDrawn, shown,
  reducedMotion, closeOn, dotZoomCap, emptyTapMs,
  onSelect, onTap, onEmptyTap, onReset, onCard, onHold,
  onDragMove, onDragEnd, onDrop, onDropTarget,
  onReparent, onReparentMany, onReparentRefused,
}) {
  let lastEmptyTapAt = 0;

  function select(id) {
    state.selectedId = id;
    onSelect(id);
    paint();
  }

  function tap(id) {
    state.selectedId = id;
    onSelect(id);
    onTap(id);
    paint();
  }

  function clear() {
    state.selectedId = null;
    state.highlight = null;
    onEmptyTap();
    onSelect(null);
    paint();
  }

  // A tap on empty canvas puts the card away but leaves an isolation standing:
  // only a double tap, Escape or Home brings the whole picture back.
  function tapEmpty() {
    const now = performance.now();
    const again = (now - lastEmptyTapAt) < emptyTapMs;
    lastEmptyTapAt = again ? 0 : now;
    state.selectedId = null;
    // An empty tap is the one gesture that puts a card away, so it is the one
    // that cancels a move in flight; a change of Home is not.
    onEmptyTap();
    onSelect(null);
    paint();
    if (again) onReset();
  }

  // Make a page the Home of the view, or pass null to show the whole graph.
  // The switch is a transition, not a jump: every dot glides from where it was
  // to the place the new picture gives it, and the camera eases to the framing
  // of the picture it is becoming, so the eye follows one movement instead of
  // being handed a new screen.
  function setRoot(id) {
    const next = id || null;
    if (next === shared.rootId) return;
    shared.rootId = next;
    state.selectedId = null;
    state.highlight = null;
    state.zoom = null;
    state.focusId = null;
    momentum.x = 0;
    momentum.y = 0;
    const box = rect();
    focus.x = box.width / 2;
    focus.y = box.height / 2;
    shared.touched = false;
    onSelect(null);
    const from = new Map();
    for (const [nodeId, spot] of positions) from.set(nodeId, { x: spot.x, y: spot.y });
    const fromView = { ...shared.view };
    // The places the picture is becoming, without putting the dots there yet.
    arrange({ settle: false });
    const landing = camera.fitFor(new Map([...shared.slots].filter(([nodeId]) => {
      const node = nodeById.get(nodeId);
      return !node || visible(node);
    })));
    shared.bounds = landing.pen;
    shared.fitK = landing.k;
    shared.fitBox = { w: box.width, h: box.height };
    const settleNow = () => {
      for (const [nodeId, slot] of shared.slots) {
        const spot = positions.get(nodeId);
        if (!spot) continue;
        spot.x = slot.x;
        spot.y = slot.y;
        spot.vx = 0;
        spot.vy = 0;
      }
      shared.view = landing.view;
      paint();
    };
    cancelAnimationFrame(shared.transition);
    shared.transition = 0;
    if (reducedMotion()) { settleNow(); return; }
    const start = performance.now();
    const ease = (t) => 1 - Math.pow(1 - t, 3);
    const tick = (now) => {
      const t = Math.min(1, (now - start) / 460);
      const e = ease(t);
      for (const [nodeId, slot] of shared.slots) {
        const spot = positions.get(nodeId);
        if (!spot) continue;
        const was = from.get(nodeId) ?? slot;
        spot.x = was.x + ((slot.x - was.x) * e);
        spot.y = was.y + ((slot.y - was.y) * e);
        spot.vx = 0;
        spot.vy = 0;
      }
      shared.view = {
        k: fromView.k + ((landing.view.k - fromView.k) * e),
        x: fromView.x + ((landing.view.x - fromView.x) * e),
        y: fromView.y + ((landing.view.y - fromView.y) * e),
      };
      paint();
      shared.transition = t < 1 ? requestAnimationFrame(tick) : 0;
    };
    shared.transition = requestAnimationFrame(tick);
  }

  // The whole picture, all at once: no Home of the view, no isolation, nothing
  // and the zoom back to the framing that holds everything on the card.
  function resetView() {
    state.zoom = null;
    state.focusId = null;
    state.highlight = null;
    state.selectedId = null;
    momentum.x = 0;
    momentum.y = 0;
    shared.touched = false;
    shared.rootId = null;
    const box = rect();
    focus.x = box.width / 2;
    focus.y = box.height / 2;
    arrange();
    camera.fit();
    onSelect(null);
    paint();
    loop.wake();
  }

  function highlight(id, mode) {
    state.highlight = highlightSet(nodes, edges, id, mode);
    state.selectedId = id;
    onSelect(id);
    paint();
  }

  function setFilters(next) {
    const tagsChanged = (next?.tags !== false) !== (shared.filters?.tags !== false);
    shared.filters = next;
    if (tagsChanged) {
      // Turning the tags on or off adds or takes away the row above the picture
      // and nothing else: no page dot moves, and the framing only makes room for
      // the row.
      arrange();
      camera.fit();
    }
    paint();
  }

  const detachPointer = attachGesture({
    canvas, state, getView: () => shared.view, positions, carry, loop, paint, zoomTo, tap, tapEmpty,
    rect, held, hangsFrom, getMomentum: () => momentum, setTouched: (next) => { shared.touched = next; },
    setView: (next) => { shared.view = next; },
    reducedMotion, closeOn,
    onHold, onDragMove, onDragEnd, onDrop, onDropTarget,
    onReparent, onReparentMany, onReparentRefused,
  });

  // Home is an anchor, not a page: the keyboard travels the pages, so Enter or
  // I can never land on Home and offer it an edit.
  const detachKeys = attachKeys(canvas, {
    nodes: () => nodes.filter((node) => node.kind !== 'tag' && node.kind !== 'home'),
    positions, state, select,
    onOpen: (id) => { select(id); onCard(id); },
    onClose: clear,
    onIsolate: (id) => highlight(id, 'isolate'),
  });

  // A new size keeps the view a reader has made for themselves; only an
  // untouched picture is framed again. A window resize and the shell laying the
  // page out are the same event as far as the picture is concerned, so both
  // come through here: the old window listener refitted every time, which threw
  // away a zoom the moment the window changed shape.
  function refresh() {
    dropBox();
    face.size();
    // The card changed shape, so the picture opens out to the new width instead
    // of keeping the old one. Only a picture nobody has touched re-settles: a
    // zoom is the reader's.
    if (!shared.touched) {
      shared.bounds = penBox(positions);
      arrange();
    }
    // A rotation or the full-screen size refits the picture unless the reader
    // has zoomed in past the whole-graph size: at or below it every dot must
    // stay on the card, so the picture is framed again for the new shape.
    if (!shared.touched || shared.view.k <= shared.fitK * 1.02) camera.fit(); else shared.view = held(shared.view);
    paint();
    loop.wake();
  }

  const resize = () => refresh();
  window.addEventListener('resize', resize);
  // The shell scrolls the page, and a pointer is measured from the window, not
  // from the card: a scroll moves the card's box under the picture, so the
  // reading is dropped rather than kept.
  const onScroll = () => dropBox();
  window.addEventListener('scroll', onScroll, true);
  // The page's own header and bar settle after the picture mounts, and the shell
  // can give the stage a different size without the window ever changing: the
  // framing follows the canvas itself, not only the window.
  const observer = typeof ResizeObserver === 'function'
    ? new ResizeObserver(() => refresh())
    : null;
  observer?.observe(canvas);

  return {
    refresh,
    setRoot,
    resetView,
    // A dot's own small marks are its own business: when a date, a reminder or
    // a repeat is set or cleared the picture keeps the framing it has and only
    // the marks under the dots are redrawn.
    setMarks: (byId) => {
      let changed = false;
      for (const node of nodes) {
        const next = byId.get(node.id);
        if (!next) continue;
        if ((node.marks ?? []).join('+') === next.join('+')) continue;
        node.marks = next;
        changed = true;
      }
      if (changed) paint();
    },
    // The dots a group acts on wear a broken ring, so a selection he is building
    // is something he can see on the picture and not only in the bar's count.
    setPicked: (ids) => { state.picked = new Set(ids ?? []); paint(); },
    // Where a dot is drawn on the card and how big its mark is, so a control that
    // stands around it can be put there: the ring a held dot wears is the one
    // thing drawn in the page rather than on the canvas.
    screenOf: (id) => {
      const spot = getViewPos().get(id);
      const node = nodeById.get(id);
      if (!spot || !node) return null;
      const scale = Math.min(dotZoomCap, Math.max(0.1, shared.view.k));
      const base = markBase(node);
      return {
        x: shared.view.x + (spot.x * shared.view.k),
        y: shared.view.y + (spot.y * shared.view.k),
        r: base * scale,
      };
    },
    // The space the tag row keeps on the card, so nothing the page floats over
    // the picture has to guess where the row begins.
    tagRowBounds: carry.tagRowBounds,
    setFilters,
    select,
    highlight,
    clear,
    snapshot: () => ({
      ...buildSnapshot({
        nodes, edges, positions: getViewPos(), state, view: shared.view, shownEdges: shown(),
      }),
      // What the picture is drawing right now, not every node it knows about.
      drawn: [...getDrawn()],
    }),
    zoomBy: (factor, point) => zoomTo(
      (state.zoom?.k ?? shared.view.k) * factor,
      point ?? { x: rect().width / 2, y: rect().height / 2 },
    ),
    destroy: () => {
      loop.stop();
      window.removeEventListener('resize', resize);
      window.removeEventListener('scroll', onScroll, true);
      observer?.disconnect();
      detachKeys();
      detachPointer();
    },
  };
}
