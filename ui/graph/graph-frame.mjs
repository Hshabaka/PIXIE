// PIXIE ui/graph/graph-frame: one frame of the picture's own motion, handed to
// the loop before the physics steps. The dot under the finger springs after it,
// a released pan keeps its momentum and a zoom glides to its target; the numbers
// themselves live in features/graph/graph-motion and this file only applies them
// to the dots and the view it was given. A dot in the hand is the only thing this
// frame moves: the physics is paused for as long as he is arranging the picture,
// so nothing else shifts under his hand.
import { coasting, decay, ease, zoomStep } from '../../features/graph/graph-motion.mjs';

// The dot closing on the finger: most of the gap on a fast frame, nearly all of
// it on a slow one, and the whole of it when the reader asked for no motion. A
// pointer move closes the gap too, so a slow frame clock can never leave the dot
// trailing behind the finger.
export function closeOn(spot, target, dt, tau = 45, instant = false) {
  const pull = instant ? 1 : ease(dt, tau);
  spot.x += (target.x - spot.x) * pull;
  spot.y += (target.y - spot.y) * pull;
  spot.vx = 0;
  spot.vy = 0;
  return spot;
}

export function createFrame({
  state, positions, momentum, reducedMotion,
  getView = () => ({ x: 0, y: 0, k: 1 }), setView = () => {},
  dragTau = 45,
  // The pen, applied to whatever this frame moved: a coasting dot and the view
  // are held to the card here as well, so a flick cannot carry either off it.
  clampView = (next) => next, clampSpot = (spot) => spot,
}) {
  function beforeStep(dt) {
    let moved = false;
    // The page a drop would land on grows into place and settles back the moment
    // the hand leaves it: a step of its own, so it reads as a swell and not a pop.
    const growWant = state.dropTarget ? 1 : 0;
    if (Math.abs(growWant - state.dropGrow) > 0.002) {
      state.dropGrow += (growWant - state.dropGrow) * (reducedMotion() ? 1 : Math.min(1, dt / 70));
      moved = true;
    } else if (state.dropGrow !== growWant) {
      state.dropGrow = growWant;
      moved = true;
    }
    if (state.dragNode) {
      const spot = positions.get(state.dragNode.id);
      if (spot) clampSpot(closeOn(spot, state.dragNode.target, dt, dragTau, reducedMotion()));
      // A carried group travels as one piece: the companions of the dot in the
      // hand close on their places in the pile with the same spring, so the pile
      // settles with the dot instead of drifting after it.
      for (const [id, target] of state.dragGroup?.targets ?? []) {
        const mate = positions.get(id);
        if (mate) closeOn(mate, target, dt, dragTau, reducedMotion());
      }
      moved = true;
    }
    if (!state.press && (momentum.x || momentum.y)) {
      const share = decay(dt);
      const view = getView();
      setView(clampView({ ...view, x: view.x + momentum.x, y: view.y + momentum.y }));
      momentum.x *= share;
      momentum.y *= share;
      if (!coasting(momentum)) { momentum.x = 0; momentum.y = 0; }
      moved = true;
    }
    if (state.zoom) {
      const step = zoomStep(getView(), state.zoom, dt);
      setView(clampView(step.view));
      if (step.done) state.zoom = null;
      moved = true;
    }
    return moved;
  }

  // Whether anything of the picture's own motion is still running. The physics
  // has its own cooling; this is what keeps the loop awake beside it.
  function keepGoing() {
    return Boolean(state.dragNode || state.zoom || momentum.x || momentum.y
      || state.dropGrow > 0.002);
  }

  return { beforeStep, keepGoing };
}
