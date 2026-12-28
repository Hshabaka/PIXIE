// PIXIE ui/graph/graph-keys: the keyboard the graph answers. Arrow keys travel
// to the nearest dot in that direction, Enter opens the selected one, and the
// canvas keeps focus so a keyboard user never has to find the pointer.
import { spatialNext } from './graph-input.mjs';

const STEPS = {
  ArrowRight: [1, 0], ArrowLeft: [-1, 0], ArrowDown: [0, 1], ArrowUp: [0, -1],
};

export function attachKeys(canvas, {
  nodes, positions, hidden = () => null, state, select, onOpen = () => {},
}) {
  function keydown(event) {
    const step = STEPS[event.key];
    if (step) {
      event.preventDefault();
      const skip = hidden();
      const from = nodes.findIndex((node) => node.id === state.focusId);
      const spots = nodes.map((node) => ({ ...node, ...positions.get(node.id) }));
      const next = spatialNext(spots, from, step[0], step[1], (node) => !skip?.has(node.id));
      if (next >= 0) select(nodes[next].id);
      return;
    }
    if (event.key === 'Enter' && state.selectedId) {
      event.preventDefault();
      // The root is the anchor, not a page: Enter on it never navigates.
      const node = nodes.find((item) => item.id === state.selectedId);
      if (node && node.kind !== 'root') onOpen(state.selectedId);
    }
  }
  canvas.addEventListener('keydown', keydown);
  return () => canvas.removeEventListener('keydown', keydown);
}
