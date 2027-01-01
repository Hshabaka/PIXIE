// PIXIE ui/graph/graph-loop: the animation loop. A fixed 1/60s step fed by
// real elapsed time, so 60Hz and 120Hz look the same and a dropped frame is
// caught up rather than stuttering. Before the physics steps, the canvas gets
// the frame's elapsed time: that is where a dragged dot springs after the
// finger, a flick coasts to a stop and a zoom glides to its target. The loop
// stops the moment there is nothing left to animate, and the frame it calls
// back paints only when something moved.
import { stepPositions } from '../../features/graph/graph-sim.mjs';

const STEP_MS = 1000 / 60;
// Ultima's cooling: warm while touched, cool once let go, and stop when the
// picture has come to rest. A settle runs three sub-steps a frame so it closes
// quickly; a touched picture runs one, so it follows the finger frame by frame.
const ALPHA_FLOOR = 0.025;
const COOL_TOUCHED = 0.945;
const COOL_IDLE = 0.965;
const SUB_TOUCHED = 1;
const SUB_IDLE = 3;
const MAX_STEPS = 4;
const BUDGET_MS = 4;

export function createLoop({
  nodes, positions, state,
  onFrame = () => {},
  beforeStep = () => false, keepGoing = () => false, reducedMotion = () => false,
  slots = () => null,
}) {
  let raf = 0;
  let last = 0;
  let acc = 0;

  // One frame of the picture, by elapsed time: the canvas's own motion first,
  // then the physics, in fixed slices, cooled by whether anything is being held.
  function advance(elapsed) {
    const motion = beforeStep(elapsed) === true;
    // A dot in the hand does not pause the physics: the picture answers the drag
    // the way Ultima's does, its linked dots drawn after the finger, while the
    // page itself never moves. Only the dot under the finger is held.
    const touched = Boolean(state.press || state.zoom || state.dragNode);
    acc += elapsed;
    let stepped = false;
    let steps = 0;
    const until = performance.now() + BUDGET_MS;
    // What one frame's sub-steps share, worked out once: the dot in the hand, the
    // group it holds and the circles the dots are held in do not change between
    // the sub-steps of a single frame.
    const dragId = state.dragNode?.id ?? null;
    const holdIds = state.dragTree ? new Set(state.dragTree) : null;
    const frameSlots = slots();
    while (acc >= STEP_MS && state.alpha > ALPHA_FLOOR && steps < MAX_STEPS) {
      const sub = touched ? SUB_TOUCHED : SUB_IDLE;
      for (let q = 0; q < sub; q += 1) {
        stepPositions(nodes, positions, { dragId, holdIds, slots: frameSlots });
        state.alpha *= touched ? COOL_TOUCHED : COOL_IDLE;
      }
      acc -= STEP_MS;
      steps += 1;
      stepped = true;
      // A budget guard: drop the backlog rather than spiral on a slow frame.
      if (performance.now() >= until) { acc = 0; break; }
    }
    if (stepped || motion) onFrame();
    return stepped || motion;
  }

  function tick(now) {
    raf = 0;
    const elapsed = last ? Math.min(100, now - last) : STEP_MS;
    last = now;
    const moved = advance(elapsed);
    if (state.alpha > ALPHA_FLOOR || keepGoing()) raf = requestAnimationFrame(tick);
    else { last = 0; acc = 0; }
    return moved;
  }

  return {
    tick,
    wake() {
      if (!raf && !reducedMotion()) { last = 0; raf = requestAnimationFrame(tick); }
    },
    stop() {
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
    },
  };
}
