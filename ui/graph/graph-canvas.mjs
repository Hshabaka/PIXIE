// PIXIE ui/graph/graph-canvas: one mounted picture. It owns the state a graph
// has (selection, highlight, the lifted dot, the press in progress), the fit
// that frames it, and the wiring between the loop, the pointer, the keyboard
// and the snapshot; the physics, the drawing, the loop and the keyboard each
// live in their own file.
import { initialLayout } from '../../features/graph/graph-layout.mjs';
import { initialPositions, tagRow } from '../../features/graph/graph-sim.mjs';
import { viewFamily } from '../../features/graph/graph-radial.mjs';

import { ZOOM_LIMITS, clampScale } from '../../features/graph/graph-zoom.mjs';
import {
  clampSpot, clampView, penBox,
} from '../../features/graph/graph-bounds.mjs';
import { nodeShown, onlyLookup, shownEdges } from '../../features/graph/graph-filters.mjs';
import { surface } from './graph-surface.mjs';
import {
  COUNT_RADIUS, DOT_GROWTH, DOT_HOME, DOT_PAGE, DOT_TAG, DOT_ZOOM_CAP, labelWidth,
} from './graph-draw.mjs';
import { arrangeSlots } from '../../features/graph/graph-arrange.mjs';
import { createViewApi } from './graph-view-api.mjs';
import { createCarry } from './graph-carry.mjs';
import { createCamera } from './graph-camera.mjs';
import { DRAG_TAU } from './graph-gesture.mjs';
import { createLoop } from './graph-loop.mjs';
import { pulledPositions } from './graph-pull.mjs';
import { closeOn, createFrame } from './graph-frame.mjs';

const ALPHA_START = 0.72;
// A second tap on the empty canvas, this soon after the first, is the one double
// tap the picture has: it puts everything back. A dot has none - a tap on a dot
// acts at once.
const EMPTY_TAP_MS = 300;
// How far a finger must have travelled for a release to keep momentum.
// A dot under the finger keeps the picture warm: the neighbours it pushes have
// to answer while it moves, not after it is let go. The warmth is a target the
// simulation eases toward, so there is no step change at the press or the
// release: the picture starts following and then quietly settles.
// How fast a dot may glide after a flick, in world units a frame.
// The dot chases the finger with this time constant: it springs after the
// pointer instead of teleporting, so the picture is dragged, not snapped. A
// longer time constant is a softer follow, and a soft one is what he asked for.
// How warm the picture is kept while a dot is in the hand. Warm enough that the
// dots it is joined to keep answering the drag, low enough that the picture
// breathes under the hand instead of boiling: a full re-heat on every pointer
// sample was the roughness he felt, and none at all is a dead picture.
// A picked group is carried as one piece: the other picked dots gather into a
// pile around the dot in the hand and travel with it. The pile is measured in
// pixels on the card, so it reads the same at any zoom, and its dots stand a
// hair apart rather than on top of each other: a count circle carries its name
// inside it, and two circles in one place would be two names in one place.
// The ring is drawn around a dot, so the outline it fits is one dot's size.
// Two presses on the screen within this window, close together, are the
// double tap: on a page it opens that page, on the empty canvas it clears the
// view and shows the whole graph again.
// How close a tap has to be to the Home dot to mean it. A dot is small; the
// thing a finger aims at is not.

export function mountGraph(canvas, {
  nodes, edges, colors = {}, filters, reducedMotion = () => false,
  onSelect = () => {}, onEmptyTap = () => {}, onTap = () => {}, onReset = () => {}, onCard = () => {},
  onHold = () => {}, onDragMove = () => {}, onDragEnd = () => {}, onDrop = () => false,
  onReparent = () => {}, onReparentMany = () => {}, onReparentRefused = () => {},
  onDropTarget = () => {},
  root = null, onPaint = () => {},
}) {
  const face = surface(canvas);
  // Every dot by its id, once: the picture asks for a node by id on every frame
  // and on every pointer move, and a scan per question is the picture squared.
  const nodeById = new Map(nodes.map((node) => [node.id, node]));
  // Who hangs from whom, for the drop that makes a page a child of another: a
  // page can never be dropped onto itself or onto one of its own descendants,
  // or the tree would close into a ring and nothing under it could be reached.
  const parentOf = new Map();
  const kidsOf = new Map();
  for (const edge of edges) {
    if (edge.kind !== 'parent' && edge.kind !== 'root') continue;
    parentOf.set(edge.to, edge.from);
    if (!kidsOf.has(edge.from)) kidsOf.set(edge.from, []);
    kidsOf.get(edge.from).push(edge.to);
  }
  // What hangs under a dot, kept: a drag asks this of every page in the hand on
  // every pointer move, and the lines do not change while the picture is mounted.
  const hangCache = new Map();
  const hangsFrom = (id) => {
    const known = hangCache.get(id);
    if (known) return known;
    const kin = new Set();
    const stack = [id];
    while (stack.length) {
      const cursor = stack.pop();
      for (const child of kidsOf.get(cursor) ?? []) {
        if (kin.has(child)) continue;
        kin.add(child);
        stack.push(child);
      }
    }
    hangCache.set(id, kin);
    return kin;
  };
  // The Home of the view: null shows the whole graph from the real Home, a page id
  // shows only that page's family with the page where Home stands. A picture
  // mounted while a page is the Home starts there, so adding a page never drops
  // the reader back to the whole graph.
  let rootId = root;
  const homeId = nodes.find((node) => node.kind === 'home')?.id ?? null;
  const rootOf = () => (rootId && nodeById.has(rootId) ? rootId : homeId);
  const positions = initialPositions(nodes, initialLayout(nodes));
  const state = {
    alpha: ALPHA_START, selectedId: null, highlight: null, press: null,
    dragNode: null, dragGroup: null, dragTree: null, dropTarget: null, zoom: null,
    // How far the page under a carried dot has grown: eased by the frame, so the
    // target swells into place instead of jumping.
    dropGrow: 0,
    picked: new Set(),
    // The dot the zoom is centred on: its neighbours are drawn in toward it
    // while the picture is pushed in, so the lines that reach it shorten and
    // the dots it is joined to stay where he can see them.
    focusId: null,
  };
  let view = { x: 0, y: 0, k: 1 };
  // The pen the picture lives in: every dot is held inside it and the view is
  // held so the pen stays on the card. Nothing drawn can leave the picture.
  let bounds = null;
  // The nodes of the picture as it was last arranged. Everything the view keeps
  // gets a place: nothing is counted away, so there is no share to remember.
  let laidOut = new Set();
  // How many pages hang under each node, and which of them wear a count circle.
  // A count is read from the whole graph, so a page deep in the tree still says
  // what is inside it.
  let counts = new Map();
  let countIds = new Set();
  // Where every dot stands: the circles the layout gives the pages, and the tag
  // row above them. Worked out when the picture is arranged, never per frame and
  // never while dragging.
  let slots = null;
  // Where the fingers last were while zooming: the dots and names around that
  // point grow as the picture is pushed in, and everything further away shrinks.
  const focus = { x: 0, y: 0 };
  // The scale the whole picture was framed at: a name is drawn at its designed
  // size at this scale, and grows or shrinks with the zoom from there.
  let fitK = 1;
  // The card size the picture was last framed for: a frame drawn for another
  // size is framed again the moment the columns are painted, so a switch that
  // caught the stage mid-layout cannot leave the tree off the card.
  let fitBox = { w: 0, h: 0 };
  // The picture's own momentum: what a released pan keeps, and whether the
  // view has been moved by hand at all (a resize refits only an untouched one).
  const momentum = { x: 0, y: 0 };
  // A change of the Home of the view is a transition in flight, not a jump: the
  // frame it is on is kept here so a second change can take the first one's place.
  let transition = 0;
  let touched = false;
  let currentFilters = filters;

  const shown = () => shownEdges(edges, currentFilters);
  const onlyOf = onlyLookup(edges);
  // A tag with its filter off is not in the picture at all: it is not drawn, not
  // pushed and not fitted, so the pages settle into the space it would have used.
  // The card holds one level of the tree: the page the view stands on, the pages
  // under it, and the page it hangs from. A count circle stands in for the rest.
  // The pages of one view's own family, worked out once for a root. The predicate
  // below asks this of every dot, several times a frame: building the family per
  // dot made the picture's arrangement grow with its own size squared.
  let familyRoot;
  let family = null;
  const familyOf = (root) => {
    if (family && familyRoot === root) return family;
    familyRoot = root;
    family = viewFamily(nodes, edges, root);
    return family;
  };
  const visible = (node) => {
    if (!nodeShown(node, currentFilters)) return false;
    const only = onlyOf(currentFilters); // a tag tap stands its pages alone
    if (only && node.kind !== 'home' && !only.has(node.id)) return false;
    // A page of a filtered way in stands on the line from Home to its answer, so
    // it is on the card wherever the family rule would put it.
    if (node.pathOf) return true;
    const root = rootOf();
    if (!root) return true;
    // Tags are the fixed row above the picture: they stay while the view moves.
    if (node.kind === 'tag') return true;
    return familyOf(root).has(node.id);
  };

  // What is drawn is not always where the physics left a dot (graph-pull.mjs).
  // What is drawn, in one map for the picture's life: the modules that ask where
  // a dot stands hold it, so a replaced map would leave them reading a stale one.
  const viewPos = new Map(positions);
  let drawn = new Set(); // the dots the last frame drew; a counted page is not one


  // The card's box, read once and kept: a layout read on every pointer move is a
  // reflow. A resize, a scroll or a painted frame drops the reading.
  let box = null;
  function rect() {
    if (!box) box = canvas.getBoundingClientRect();
    return box;
  }
  function dropBox() { box = null; }

  // Where every dot belongs: the circles of the radial layout, and the tag row
  // measured above the pages those circles produce. The row is measured from
  // where the pages ended up, so it never chases its own tail.
  function arrange({ settle = true } = {}) {
    const laid = arrangeSlots({
      nodes,
      edges,
      root: rootOf(),
      rootOf,
      visible,
      markBase,
      positions,
      tagRow,
      settle,
      box: rect(),
      pictureBox,
      setCountIds: (next) => { countIds = next; },
    });
    slots = laid.slots;
    counts = laid.counts;
    countIds = laid.countIds;
    laidOut = laid.laidOut;
    bounds = laid.bounds;
  }

  // What is drawn: a tag whose filter is off is not in the picture, so it must
  // not widen the box the others are held in.
  function picturePositions() {
    return new Map([...positions].filter(([id]) => {
      const node = nodeById.get(id);
      return !node || visible(node);
    }));
  }

  const pictureBox = () => penBox(picturePositions());

  function relayout({ place = false } = {}) {
    if (place) {
      const spiral = initialLayout(nodes).positions;
      for (const [id, spot] of positions) {
        const target = spiral.get(id);
        if (!target) continue;
        spot.x = target.x;
        spot.y = target.y;
        spot.vx = 0;
        spot.vy = 0;
      }
    }
  }

  // The dot the zoom is centred on is carried toward the middle of the card as
  // the picture is pushed in, so the dot he zoomed onto and the dots joined to
  // it end up on the screen he is looking at instead of at its edge. It is a
  // share of the distance, never a snap: the pinch keeps its own point, and the
  // picture follows it most of the way.
  const FOCUS_CENTRE = 0.7;
  // How far past the whole-graph size a scale is, as a share: the one number the
  // drawn pull, the zoom's landing and the centred focus all read.
  const camera = createCamera({
    nodes, positions, viewPos, state, visible, rect, rootOf, picturePositions,
    markRoom: (node) => markRoom(node),
    getView: () => view,
    setView: (next) => { view = next; },
    getFitK: () => fitK,
    setFitK: (next) => { fitK = next; },
    getBounds: () => bounds,
    setBounds: (next) => { bounds = next; },
    setFitBox: (next) => { fitBox = next; },
  });
  const { pullAmount, focusAmount, held, dotNear } = camera;
  // Every dot is grabbable - Home and tags too - so the picture is a picture
  // and not a fixed diagram. Only a page can be lifted off it.
  const carry = createCarry({
    nodes, positions, viewPos, state, visible, rect, labelWidth,
    markBase: (node) => markBase(node),
    getView: () => view,
    getFitK: () => fitK,
    getCountIds: () => countIds,
  });
  const { kind, here, markScale } = carry;
  const markBase = (node) => (countIds.has(node.id)
    ? COUNT_RADIUS
    : node.kind === 'tag'
      ? DOT_TAG
      : node.depth === 0
        ? DOT_HOME
        : DOT_PAGE + DOT_GROWTH);
  const markRoom = (node) => markBase(node);

  function paint() {
    const amount = focusAmount();
    dropBox();
    const pulled = pulledPositions({ positions, edges, focusId: state.focusId, amount });
    viewPos.clear();
    for (const [id, spot] of pulled) viewPos.set(id, spot);
    // The picture's dots and the lines between them, gathered in one pass: what
    // is drawn is this view's own family, and a line whose ends are not both in
    // it is not drawn at all.
    const pictureNodes = [];
    const inPicture = new Set();
    for (const node of nodes) {
      if (!visible(node) || !laidOut.has(node.id)) continue;
      pictureNodes.push(node);
      inPicture.add(node.id);
    }
    drawn = inPicture;
    const pictureEdges = [];
    for (const edge of shown()) {
      if (inPicture.has(edge.from) && inPicture.has(edge.to)) pictureEdges.push(edge);
    }
    face.paint({
      // Only the dots of this view are drawn: a page outside the Home of the
      // view is not part of the picture, and neither is a line that reaches it.
      nodes: pictureNodes, edges: pictureEdges, positions: viewPos, view, colors,
      selectedId: state.selectedId, highlight: state.highlight, picked: state.picked,
      filters: currentFilters,
      dropTarget: state.dropTarget,
      pressedId: state.press?.id ?? null,
      // The rest of a carried group is drawn quieter than the dot in the hand,
      // so a pile reads as one thing gathered and not as two marks in a clash.
      pile: state.dragGroup ? state.dragGroup.ids.filter((id) => id !== state.dragGroup.held) : null,
      dropGrow: state.dropGrow,
      // A name follows the zoom: smaller when the picture is pulled back,
      // larger when it is pushed in, kept within readable limits.
      labelScale: markScale(),
      counts,
      countIds,
      // The focus grows with how far past the whole-graph size the zoom has gone.
      focus: { x: focus.x, y: focus.y, amount },
    });
    // A mark the page draws over the picture follows the frame it belongs to:
    // the canvas says when it has painted, and where its dots now stand.
    onPaint();
  }

  // `direct` is the fingers' own pinch: it lands on every move instead of
  // gliding. A glide under a moving pinch lags the fingers, and because each
  // step anchors the world point it can see while the previous step is still
  // on its way, the picture slides out from under them.
  function zoomTo(scale, point, direct = false) {
    focus.x = point.x;
    focus.y = point.y;
    // Zooming on a dot pulls its neighbours in; zooming on nothing, or back out
    // to the whole graph, leaves every dot where it belongs. The dot is chosen
    // when the zoom starts and kept for as long as it lasts: the picture slides
    // under the fingers as it grows, so asking again on every step would lose
    // the dot halfway through the pinch.
    if (scale <= fitK * 1.02) state.focusId = null;
    else if (!state.focusId) state.focusId = camera.dotNear(point);
    const world = carry.here(point);
    // The zoom is his, within the picture: never pulled in past the size that
    // holds the whole picture.
    const limits = {
      min: Math.max(ZOOM_LIMITS.min, fitK),
      max: Math.max(fitK, ZOOM_LIMITS.max),
    };
    const k = clampScale(scale, limits);
    touched = true;
    // A glide keeps the scale it was asked for only as far as the pen allows:
    // the landing is the held view, so the zoom cannot pass the whole graph.
    // The anchor is then read back off that landing, so a focus that carried
    // the picture toward the middle still glides to it instead of being undone
    // by the last frame.
    const landing = camera.centred(held({ k, x: point.x - (world.x * k), y: point.y - (world.y * k) }));
    // A reader who asked for no motion gets the zoom at once; everyone else
    // watches it glide.
    if (direct || reducedMotion()) {
      view = landing;
      state.zoom = null;
      paint();
      return;
    }
    state.zoom = {
      k: landing.k,
      wx: world.x,
      wy: world.y,
      px: landing.x + (world.x * landing.k),
      py: landing.y + (world.y * landing.k),
    };
    loop.wake();
  }

  const frame = createFrame({
    state, positions, momentum, reducedMotion,
    getView: () => view,
    setView: (next) => { view = next; },
    dragTau: DRAG_TAU,
    clampView: held,
    // A dot in the hand is held by the card; everything else the frame moves is
    // held by the pen.
    clampSpot: (spot) => clampSpot(spot, state.dragNode ? carry.dragBox(state.dragNode.id) : bounds),
  });

  const loop = createLoop({
    nodes, positions, state, reducedMotion,
    slots: () => slots,
    onFrame: paint,
    beforeStep: frame.beforeStep,
    keepGoing: () => frame.keepGoing(),
  });

  // One tap on a dot makes it the Home of the view, at once: there is no second
  // meaning on a dot for the tap to wait out. The empty canvas keeps one double
  // tap - two taps there put the whole picture back - and a single tap there
  // still only puts the card away.
  // The scene a step of the view changes: the Home it stands on, the framing, the
  // zoom and the transition in flight. The view's own module reads and writes
  // these through the one object, so a change made there is the change painted
  // here.
  const shared = {
    get rootId() { return rootId; }, set rootId(next) { rootId = next; },
    get view() { return view; }, set view(next) { view = next; },
    get bounds() { return bounds; }, set bounds(next) { bounds = next; },
    get fitK() { return fitK; }, set fitK(next) { fitK = next; },
    get fitBox() { return fitBox; }, set fitBox(next) { fitBox = next; },
    get touched() { return touched; }, set touched(next) { touched = next; },
    get transition() { return transition; }, set transition(next) { transition = next; },
    get filters() { return currentFilters; }, set filters(next) { currentFilters = next; },
    get slots() { return slots; }, set slots(next) { slots = next; },
  };

  const api = createViewApi({
    canvas, nodes, edges, positions, state, shared, momentum, focus,
    camera, loop, carry, face, arrange, paint, zoomTo, rect, dropBox,
    visible, nodeById, held, hangsFrom, markBase,
    getViewPos: () => viewPos, shown, getDrawn: () => drawn,
    reducedMotion, closeOn, dotZoomCap: DOT_ZOOM_CAP, emptyTapMs: EMPTY_TAP_MS,
    onSelect, onTap, onEmptyTap, onReset, onCard, onHold,
    onDragMove, onDragEnd, onDrop, onDropTarget,
    onReparent, onReparentMany, onReparentRefused,
  });

  face.size();
  relayout({ place: true });
  // The picture opens settled, so the fit that frames it is measured on the
  // shape the reader actually sees: the whole graph, every dot on the card.
  arrange();
  camera.fit();
  paint();
  // The strip and the bar above the stage are still settling when the picture
  // mounts, so the first frame after layout measures and frames again instead
  // of leaving the picture drawn for a box that never existed.
  // ...and only while the picture is still untouched: a zoom or a pan made in
  // that first frame must not be undone by the frame that follows it.
  requestAnimationFrame(() => api.refresh());

  return api;
}
