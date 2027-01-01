// PIXIE ui/graph/graph-camera: where the picture stands and how big it is
// The camera: where the picture stands and how big it is. It frames the whole
// picture on the card, holds the view inside the pen whatever moved it, keeps a
// dot under the fingers in the middle of the screen as the picture is pushed in,
// and says which dot a pinch or a wheel landed on.
import { fitTarget } from '../../features/graph/graph-fit.mjs';
import { clampView, fitScale, penBox } from '../../features/graph/graph-bounds.mjs';

// How much of the way to the middle a focused dot is carried as the picture is
// pushed in: most of it, never all of it, so the pinch keeps its own point.
const FOCUS_CENTRE = 0.7;

export function createCamera({
  nodes, positions, viewPos, state, visible, rect, markRoom, rootOf, picturePositions,
  getView, setView, getFitK, setFitK, getBounds, setBounds, setFitBox,
}) {
  const pullAmount = (k) => Math.max(0, Math.min(1, ((k / getFitK()) - 1) / 1.2));

  function centred(landing) {
    const id = state.focusId;
    if (!id) return landing;
    const spot = positions.get(id);
    if (!spot) return landing;
    const amount = pullAmount(landing.k);
    if (amount <= 0.001) return landing;
    const box = rect();
    const sx = (spot.x * landing.k) + landing.x;
    const sy = (spot.y * landing.k) + landing.y;
    const share = FOCUS_CENTRE * amount;
    return held({
      k: landing.k,
      x: landing.x + (((box.width / 2) - sx) * share),
      y: landing.y + (((box.height / 2) - sy) * share),
    });
  }


  function fitFor(map) {
    const box = rect();
    const anchor = rootOf();
    const tagsOnCard = nodes.some((node) => node.kind === 'tag' && visible(node));
    const homeId = nodes.find((node) => node.kind === 'home')?.id ?? null;
    const anchored = Boolean(anchor) && anchor !== homeId;
    const radii = new Map();
    for (const node of nodes) {
      if (visible(node)) radii.set(node.id, markRoom(node));
    }
    const target = fitTarget(map, {
      nodes: nodes.filter(visible),
      width: box.width,
      height: box.height,
      anchorId: anchor && visible(nodes.find((node) => node.id === anchor) ?? {}) ? anchor : null,
      topPad: tagsOnCard ? 150 : 108,
      // A rooted view keeps a little more foot room than the whole graph: its
      // Home sits on the foot, and the room keeps that circle off the edge.
      bottomPad: anchored ? 84 : undefined,
      radiusOf: radii,
    });
    const pen = penBox(map, { radius: radii });
    // The framing never asks for more than the pen allows, so the picture opens
    // with every dot on the card; the zoom may go past that later, by hand.
    const k = Math.min(target.k || 1, fitScale(pen, box));
    // What fits is centred on the card: a wide card gets the picture in the
    // middle of it, and the clamp is only consulted when the picture is bigger
    // than the card and has to be held on it.
    const framed = {
      k,
      x: target.px - (target.cx * k),
      y: target.py - (target.cy * k),
    };
    const penW = (pen.x1 - pen.x0) * k;
    const penH = (pen.y1 - pen.y0) * k;
    return {
      view: (penW <= box.width && penH <= box.height) ? framed : clampView(framed, pen, box),
      pen,
      k,
    };
  }

  function fit() {
    // What is framed is what is drawn: a tag whose filter is off is not part of
    // the picture, so the place it used to hold must not widen the pen and push
    // the rest of the picture off centre.
    const landing = fitFor(picturePositions());
    setBounds(landing.pen);
    setView(landing.view);
    setFitK(landing.k);
    setFitBox({ w: rect().width, h: rect().height });
  }

  // Whatever moved the view - a pan, a flick, a pinch, a rotation, the
  // full-screen size - ends here, so the picture is always on the card. The zoom
  // never goes below the whole-graph size: pulling the picture in tighter than
  // its own framing is what would let two items touch.
  // Ultima lets a picture be pulled back past its framed size, so the zoom is
  // only held by the pen: below the fit the whole picture is simply smaller on
  // the card, and it stays centred there.
  const held = (next) => clampView(next, getBounds(), rect());

  const focusAmount = () => pullAmount(getView().k);

  // The dot nearest a screen point, within a finger's reach: the one a pinch or
  // a wheel lands on, and so the one the zoom is centred on.
  function dotNear(point) {
    let best = null;
    let bestDistance = 34;
    // The view is read once: the camera is handed a getter for it, because the
    // view itself belongs to the canvas and moves with every pan and zoom.
    const seen = getView();
    for (const node of nodes) {
      const spot = viewPos.get(node.id);
      if (!spot) continue;
      const x = (spot.x * seen.k) + seen.x;
      const y = (spot.y * seen.k) + seen.y;
      const distance = Math.hypot(point.x - x, point.y - y);
      if (distance < bestDistance) { bestDistance = distance; best = node.id; }
    }
    return best;
  }
  return {
    pullAmount, centred, fitFor, fit, held, focusAmount, dotNear,
  };
}
