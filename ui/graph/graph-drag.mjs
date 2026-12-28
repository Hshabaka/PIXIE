// PIXIE ui/graph/graph-drag: the pointer drag as its own state machine. A
// press selects and pins a dot, travel past a few pixels makes it a drag, and
// the pinned dot eases toward the pointer instead of jumping to it so the
// springs around it have time to pull the neighbours along. A press that never
// travels is a tap, and the caller decides what a tap opens.
const SLOP = 4;
const EASE = 0.35;

export function createDrag({
  state, positions, view, slop = SLOP, ease = EASE,
}) {
  // The view is re-fitted as the picture opens, so it is read per move rather
  // than captured once.
  const viewOf = typeof view === 'function' ? view : () => view;
  return {
    press(id) {
      state.dragId = id;
      state.dragFrom = null;
      state.dragTo = null;
      state.dragMoved = false;
    },
    // Returns true once the press has become a drag, so the caller knows to
    // wake the loop and repaint.
    move(point) {
      if (!state.dragId) return false;
      if (!state.dragFrom) state.dragFrom = point;
      if (!state.dragMoved
        && Math.hypot(point.x - state.dragFrom.x, point.y - state.dragFrom.y) > slop) {
        state.dragMoved = true;
      }
      if (!state.dragMoved) return false;
      const now = viewOf();
      state.dragTo = { x: (point.x - now.x) / now.k, y: (point.y - now.y) / now.k };
      state.alpha = Math.max(state.alpha, 0.45);
      return true;
    },
    // One frame of the eased follow. Returns true when the held dot moved, so
    // the loop repaints; a press that has not become a drag moves nothing.
    follow() {
      if (!state.dragId || !state.dragTo) return false;
      const held = positions.get(state.dragId);
      if (!held) return false;
      held.x += (state.dragTo.x - held.x) * ease;
      held.y += (state.dragTo.y - held.y) * ease;
      return true;
    },
    // Ends the press and says whether it was a tap or a drag.
    release() {
      const id = state.dragId;
      const moved = state.dragMoved;
      state.dragId = null;
      state.dragTo = null;
      state.dragFrom = null;
      state.dragMoved = false;
      return { id, moved };
    },
  };
}
