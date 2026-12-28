// PIXIE ui/graph/graph-input: the pointer and keyboard a live graph listens
// to. A press on a dot selects it and pins it; dragging moves it; releasing
// opens it. Arrow keys travel to the nearest dot in that direction, brackets
// cycle, Enter opens, and every selection is announced through one live region
// so the canvas is usable without a pointer.
// Behavioural reference: Ultima's graph input, over PIXIE's node shape.
export function spatialNext(nodes, fromIndex, dx, dy, allowed) {
  const from = nodes[fromIndex];
  let best = -1;
  let bestScore = Infinity;
  nodes.forEach((node, index) => {
    if (index === fromIndex || (allowed && !allowed(node))) return;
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

// Attach pointer handlers to the canvas. `at` maps an event to a canvas point,
// `hit` returns the node id under a point, and `onOpen` fires on release.
export function attachPointer(canvas, { at, hit, onSelect, onMove, onRelease }) {
  const down = (event) => {
    const id = hit(at(event));
    if (!id) return;
    canvas.setPointerCapture?.(event.pointerId);
    onSelect(id);
  };
  const move = (event) => onMove(at(event));
  const up = (event) => {
    canvas.releasePointerCapture?.(event.pointerId);
    onRelease();
  };
  canvas.addEventListener('pointerdown', down);
  canvas.addEventListener('pointermove', move);
  canvas.addEventListener('pointerup', up);
  canvas.addEventListener('pointercancel', up);
  return () => {
    canvas.removeEventListener('pointerdown', down);
    canvas.removeEventListener('pointermove', move);
    canvas.removeEventListener('pointerup', up);
    canvas.removeEventListener('pointercancel', up);
  };
}

// One announcement per selection: "Microsoft To Do, page, 3 of 9. Press Enter
// to open." The live region is the only thing a screen reader hears.
export function announce(live, node, index, total) {
  if (!live) return;
  if (!node) { live.textContent = ''; return; }
  const kind = node.kind === 'tag' ? `tag ${node.title}` : 'page';
  live.textContent = `${node.title}, ${kind}, ${index + 1} of ${total}. Press Enter to open.`;
}
