// PIXIE ui/graph/graph-canvas: one mounted picture. It owns the state a graph
// has (selection, focus, drag, isolation), the fit that frames it, and the
// wiring between the loop, the keyboard, the pointer and the snapshot; the
// physics, the drawing, the loop and the keyboard each live in their own file.
import { fitTarget } from '../../features/graph/graph-fit.mjs';
import { initialPositions } from '../../features/graph/graph-sim.mjs';
import { hitTest } from './graph-hit.mjs';
import { surface } from './graph-surface.mjs';
import { announce, attachPointer } from './graph-input.mjs';
import { attachKeys } from './graph-keys.mjs';
import { buildSnapshot } from './graph-snapshot.mjs';
import { createLoop } from './graph-loop.mjs';
import { hiddenIds, isolateFor } from './graph-isolate.mjs';
import { isTap } from '../../features/graph/graph-tap.mjs';

const ALPHA_START = 0.72;
const ALPHA_FLOOR = 0.025;
const LABEL_CHAR = 7;
const LABEL_CAP = 22;

// A label is drawn at the Theme label size; seven units per character is close
// enough to reserve its room, and it is used for framing only, never drawing.
function labelWidth(node) {
  return 10 + (Math.min(LABEL_CAP, node.title.length) * LABEL_CHAR);
}

export function mountGraph(canvas, {
  nodes, edges, colors = {}, reducedMotion = () => false,
  onOpen = () => {}, onSelect = () => {}, live = null,
}) {
  const face = surface(canvas);
  const positions = initialPositions(nodes);
  const state = {
    alpha: ALPHA_START, focusId: null, selectedId: null, isolated: null, dragId: null,
    dragFrom: null, dragTo: null, dragMoved: false,
  };
  let view = { x: 0, y: 0, k: 1 };

  const hidden = () => hiddenIds(nodes, state.isolated);

  // The root is the anchor, not a page: a tap or Enter on it never navigates.
  const openNode = (id) => {
    const node = nodes.find((item) => item.id === id);
    if (node && node.kind !== 'root') onOpen(id);
  };

  function rect() { return canvas.getBoundingClientRect(); }

  function easeFit(amount = 1) {
    const box = rect();
    const target = fitTarget(positions, {
      nodes, width: box.width, height: box.height, labelWidth,
    });
    const k = view.k + ((target.k - view.k) * amount);
    const x = target.px - (target.cx * k);
    const y = target.py - (target.cy * k);
    view = { k, x: view.x + ((x - view.x) * amount), y: view.y + ((y - view.y) * amount) };
  }

  function paint() {
    face.paint({
      nodes, edges, positions, view, colors,
      focusId: state.focusId, selectedId: state.selectedId, hidden: hidden(),
    });
    canvas.dataset.nodes = String(nodes.length);
    canvas.dataset.edges = String(edges.length);
    canvas.dataset.isolated = String(state.isolated ? state.isolated.keys.length : 0);
    canvas.dataset.selected = state.selectedId ?? '';
  }

  const loop = createLoop({
    nodes, edges, positions, state, hidden, reducedMotion,
    onFrame: () => { easeFit(0.18); paint(); },
  });

  function select(id) {
    state.selectedId = id;
    state.focusId = id;
    const shown = nodes.filter((node) => !hidden()?.has(node.id));
    announce(live, nodes.find((node) => node.id === id), shown.findIndex((node) => node.id === id), shown.length);
    onSelect(id);
    paint();
  }

  function isolate(seedId) {
    state.isolated = isolateFor(nodes, edges, seedId);
    state.alpha = Math.max(state.alpha, 0.35);
    easeFit(1);
    paint();
    loop.wake();
  }

  face.size();
  easeFit(1);
  paint();
  if (reducedMotion()) { loop.settle(); easeFit(1); paint(); } else loop.wake();

  const detachPointer = attachPointer(canvas, {
    at: (event) => {
      const box = rect();
      return { x: event.clientX - box.left, y: event.clientY - box.top };
    },
    hit: (point) => hitTest(nodes, positions, view, point, hidden()),
    onSelect: (id) => {
      state.dragId = id;
      state.dragFrom = null;
      state.dragTo = null;
      state.dragMoved = false;
      select(id);
    },
    onMove: (point) => {
      if (!state.dragId) return;
      if (!state.dragFrom) state.dragFrom = point;
      // A press that never travels past the slop is a tap, and a tap opens the
      // page; only real travel drags the node. The slop is generous because a
      // real finger rolls and a real mouse shifts, and a 4-pixel window turned
      // nearly every intended tap into a drag that opened nothing.
      if (!state.dragMoved
        && !isTap(Math.hypot(point.x - state.dragFrom.x, point.y - state.dragFrom.y))) {
        state.dragMoved = true;
      }
      if (!state.dragMoved) return;
      state.dragTo = { x: (point.x - view.x) / view.k, y: (point.y - view.y) / view.k };
      state.alpha = Math.max(state.alpha, 0.45);
      paint();
      loop.wake();
    },
    onRelease: () => {
      const dragged = state.dragId;
      const moved = state.dragMoved;
      state.dragId = null;
      state.dragTo = null;
      state.dragFrom = null;
      state.dragMoved = false;
      if (dragged && !moved) openNode(dragged);
      else paint();
    },
  });

  const detachKeys = attachKeys(canvas, {
    nodes, positions, hidden, state, select, onOpen: openNode,
  });

  const resize = () => { easeFit(1); paint(); };
  window.addEventListener('resize', resize);

  // Measure and frame again. A canvas that was sized while its card was
  // hidden comes back at the 1x1 fallback and paints nothing until this runs.
  const refresh = () => { face.size(); easeFit(1); paint(); loop.wake(); };

  return {
    refresh,
    snapshot: () => buildSnapshot({
      nodes, edges, positions, hidden: hidden(), state, view,
    }),
    isolate,
    select,
    clearIsolation: () => isolate(null),
    destroy: () => {
      loop.stop();
      window.removeEventListener('resize', resize);
      detachKeys();
      detachPointer();
    },
  };
}
