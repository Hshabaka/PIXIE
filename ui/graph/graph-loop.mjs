// PIXIE ui/graph/graph-loop: the animation loop. A fixed 1/60s step fed by
// real elapsed time, so 60Hz and 120Hz look the same and a dropped frame is
// caught up rather than stuttering. It stops the moment there is nothing to
// animate, and the frame it calls back paints only when something moved.
import { settlePositions, stepPositions } from '../../features/graph/graph-sim.mjs';

const STEP_MS = 1000 / 60;
const ALPHA_FLOOR = 0.025;
const ALPHA_COOLING = 0.965;
const MAX_STEPS = 3;
const DRAG_EASE = 0.35;

export function createLoop({
  nodes, edges, positions, state, hidden = () => null,
  onFrame = () => {}, reducedMotion = () => false,
}) {
  let raf = 0;
  let last = 0;
  let acc = 0;

  function tick(now) {
    raf = 0;
    const elapsed = last ? Math.min(64, now - last) : STEP_MS;
    last = now;
    acc += elapsed;
    let stepped = false;
    // The dragged node eases toward the pointer instead of jumping to it, so
    // the springs around it have time to pull the neighbours along.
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
      const skip = hidden();
      stepPositions(nodes, edges, positions, {
        alpha: state.alpha, dragId: state.dragId, visible: (id) => !skip?.has(id),
      });
      state.alpha *= ALPHA_COOLING;
      acc -= STEP_MS;
      steps += 1;
      stepped = true;
    }
    if (stepped) onFrame();
    if (state.alpha > ALPHA_FLOOR || state.dragId) raf = requestAnimationFrame(tick);
    else { last = 0; acc = 0; }
  }

  return {
    tick,
    wake() {
      if (!raf && !reducedMotion()) { last = 0; raf = requestAnimationFrame(tick); }
    },
    settle() {
      const skip = hidden();
      settlePositions(nodes, edges, positions, { visible: (id) => !skip?.has(id) });
      state.alpha = ALPHA_FLOOR;
    },
    stop() {
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
    },
  };
}
