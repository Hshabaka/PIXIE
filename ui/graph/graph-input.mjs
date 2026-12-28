// PIXIE ui/graph/graph-input: the pointer and keyboard a live graph listens
// to. A press on a dot selects it and pins it; dragging past a few pixels
// moves it, and a press that stays put opens it on release. Arrow keys travel
// to the nearest dot in that direction and Enter opens the selected one, so
// the canvas is usable without a pointer.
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
  // The tag title already carries its hash, so the kind is named once and the
  // title is never prefixed a second time. The root is not a page, so it is
  // never offered as something Enter opens.
  const kind = node.kind === 'tag' ? 'tag' : node.kind === 'root' ? 'root' : 'page';
  const openable = node.kind === 'root' ? '' : ' Press Enter to open.';
  live.textContent = `${node.title}, ${kind}, ${index + 1} of ${total}.${openable}`;
}
