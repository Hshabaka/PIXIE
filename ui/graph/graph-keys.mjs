// PIXIE ui/graph/graph-keys: the keyboard the graph answers. Arrow keys travel
// to the nearest dot in that direction, Enter opens the selected dot's card, I
// isolates the selected dot - the pointer-free way to reach the one view a
// drag alone would offer - Escape closes whatever is open, and the canvas
// keeps focus so a keyboard user never has to find the pointer. The dots the
// arrows may reach are asked for on every key, because Home joins them while a
// move is being chosen and leaves them again after.
function spatialNext(nodes, fromIndex, dx, dy) {
  const from = nodes[fromIndex];
  if (!from) return -1;
  let best = -1;
  let bestScore = Infinity;
  nodes.forEach((node, index) => {
    if (index === fromIndex) return;
    const vx = node.x - from.x;
    const vy = node.y - from.y;
    const along = (vx * dx) + (vy * dy);
    if (along <= 1) return;
    const perp = Math.abs((vx * dy) - (vy * dx));
    const score = ((perp * perp) / along) + (along * 0.25);
    if (score < bestScore) { bestScore = score; best = index; }
  });
  return best;
}

const STEPS = {
  ArrowRight: [1, 0], ArrowLeft: [-1, 0], ArrowDown: [0, 1], ArrowUp: [0, -1],
};

export function attachKeys(canvas, {
  nodes, positions, state, select, onOpen = () => {}, onClose = () => {},
  onIsolate = () => {},
}) {
  const reachable = () => (typeof nodes === 'function' ? nodes() : nodes);
  function keydown(event) {
    const dots = reachable();
    const step = STEPS[event.key];
    if (step) {
      event.preventDefault();
      const from = dots.findIndex((node) => node.id === state.selectedId);
      const spots = dots.map((node) => ({ ...node, ...(positions.get(node.id) ?? {}) }));
      const next = spatialNext(spots, from, step[0], step[1]);
      if (next >= 0) select(dots[next].id);
      return;
    }
    if (event.key === 'Enter' && state.selectedId) {
      event.preventDefault();
      onOpen(state.selectedId);
      return;
    }
    if (event.key === 'i' && state.selectedId) {
      event.preventDefault();
      onIsolate(state.selectedId);
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      onClose();
    }
  }
  canvas.addEventListener('keydown', keydown);
  return () => canvas.removeEventListener('keydown', keydown);
}
