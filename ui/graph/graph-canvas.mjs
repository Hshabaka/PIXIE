// PIXIE ui/graph/graph-canvas: the live graph loop. A fixed 1/60s physics step
// fed by real elapsed time, so 60Hz and 120Hz look the same and a dropped
// frame is caught up rather than stuttering; the canvas repaints only while
// there is motion. The picture eases toward its fit every step, so it stays
// framed while the layout opens. State is exposed read-only for tests.
import { fitTarget } from '../../features/graph/graph-fit.mjs';
import { isolationSet } from '../../features/graph/graph-isolation.mjs';
import { initialPositions, settlePositions, stepPositions } from '../../features/graph/graph-sim.mjs';
import { hitTest } from './graph-draw.mjs';
import { surface } from './graph-surface.mjs';
import { announce, attachPointer, spatialNext } from './graph-input.mjs';

const STEP_MS = 1000 / 60;
const ALPHA_START = 0.72;
const ALPHA_FLOOR = 0.025;
const ALPHA_COOLING = 0.965;
const MAX_STEPS = 3;
const DRAG_SLOP = 4;
const DRAG_EASE = 0.35;
const LABEL_CHAR = 7;
const LABEL_CAP = 22;

// A label is drawn at the Theme label size; seven units per character is close enough to
// reserve its room, and it is used for framing only, never for drawing.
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
  let raf = 0;
  let last = 0;
  let acc = 0;
  let detach = () => {};

  const hidden = () => (state.isolated
    ? new Set(nodes.map((node) => node.id)
      .filter((id) => !state.isolated.keys.includes(id))) : null);

  function rect() {
    return canvas.getBoundingClientRect();
  }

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

  function tick(now) {
    raf = 0;
    const elapsed = last ? Math.min(64, now - last) : STEP_MS;
    last = now;
    acc += elapsed;
    let stepped = false;
    // The dragged node is eased toward the pointer instead of jumping to it,
    // so the springs around it have time to pull the neighbours along.
    if (state.dragId && state.dragTo) {
      const held = positions.get(state.dragId);
      if (held) {
        held.x += (state.dragTo.x - held.x) * DRAG_EASE;
        held.y += (state.dragTo.y - held.y) * DRAG_EASE;
        stepped = true;
      }
    }
    let steps = 0;
    while (acc >= STEP_MS && state.alpha > ALPHA_FLOOR && steps < MAX_STEPS) {
      stepPositions(nodes, edges, positions, {
        alpha: state.alpha, dragId: state.dragId, visible: (id) => !hidden()?.has(id),
      });
      state.alpha *= ALPHA_COOLING;
      acc -= STEP_MS;
      steps += 1;
      stepped = true;
    }
    if (stepped) { easeFit(0.18); paint(); }
    if (state.alpha > ALPHA_FLOOR || state.dragId) raf = requestAnimationFrame(tick);
    else { last = 0; acc = 0; }
  }

  function wake() {
    if (!raf && !reducedMotion()) { last = 0; raf = requestAnimationFrame(tick); }
  }

  function settle() {
    settlePositions(nodes, edges, positions, { visible: (id) => !hidden()?.has(id) });
    state.alpha = ALPHA_FLOOR;
    easeFit(1);
    paint();
  }

  function pointAt(event) {
    const box = rect();
    return { x: event.clientX - box.left, y: event.clientY - box.top };
  }

  function select(id) {
    state.selectedId = id;
    state.focusId = id;
    const shown = nodes.filter((node) => !hidden()?.has(node.id));
    announce(live, nodes.find((node) => node.id === id), shown.findIndex((node) => node.id === id), shown.length);
    onSelect(id);
    paint();
  }

  function snapshot() {
    const hiddenSet = hidden();
    return {
      positions: Object.fromEntries([...positions.entries()]
        .map(([id, spot]) => [id, { x: spot.x, y: spot.y }])),
      visible: nodes.filter((node) => !hiddenSet?.has(node.id)).map((node) => node.id),
      edges: edges.filter((edge) => !hiddenSet?.has(edge.from) && !hiddenSet?.has(edge.to))
        .map((edge) => `${edge.from}>${edge.to}:${edge.kind}`),
      focusId: state.focusId,
      selectedId: state.selectedId,
      isolated: state.isolated?.seed ?? null,
      view: { ...view },
      alpha: state.alpha,
    };
  }

  function isolate(seedId) {
    state.isolated = seedId ? { seed: seedId, ...isolationSet(nodes, edges, seedId) } : null;
    state.alpha = Math.max(state.alpha, 0.35);
    easeFit(1);
    paint();
    wake();
  }

  function keydown(event) {
    const steps = {
      ArrowRight: [1, 0], ArrowLeft: [-1, 0], ArrowDown: [0, 1], ArrowUp: [0, -1],
    };
    if (steps[event.key]) {
      event.preventDefault();
      const [dx, dy] = steps[event.key];
      const from = nodes.findIndex((node) => node.id === state.focusId);
      const spots = nodes.map((node) => ({ ...node, ...positions.get(node.id) }));
      const next = spatialNext(spots, from, dx, dy, (node) => !hidden()?.has(node.id));
      if (next >= 0) select(nodes[next].id);
      return;
    }
    if (event.key === 'Enter' && state.selectedId) {
      event.preventDefault();
      onOpen(state.selectedId);
    }
  }

  face.size();
  easeFit(1);
  paint();
  if (reducedMotion()) settle(); else wake();

  detach = attachPointer(canvas, {
    at: pointAt,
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
      // page; only real travel drags the node.
      if (!state.dragMoved
        && Math.hypot(point.x - state.dragFrom.x, point.y - state.dragFrom.y) > DRAG_SLOP) {
        state.dragMoved = true;
      }
      if (!state.dragMoved) return;
      state.dragTo = { x: (point.x - view.x) / view.k, y: (point.y - view.y) / view.k };
      state.alpha = Math.max(state.alpha, 0.45);
      paint();
      wake();
    },
    onRelease: () => {
      const dragged = state.dragId;
      const moved = state.dragMoved;
      state.dragId = null;
      state.dragTo = null;
      state.dragFrom = null;
      state.dragMoved = false;
      if (dragged && !moved) onOpen(dragged);
      else paint();
    },
  });
  canvas.addEventListener('keydown', keydown);
  const resize = () => { easeFit(1); paint(); };
  window.addEventListener('resize', resize);

  return {
    snapshot, isolate, select,
    clearIsolation: () => isolate(null),
    destroy: () => {
      if (raf) cancelAnimationFrame(raf);
      window.removeEventListener('resize', resize);
      canvas.removeEventListener('keydown', keydown);
      detach();
    },
  };
}
