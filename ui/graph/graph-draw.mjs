// PIXIE ui/graph/graph-draw: one frame of the live graph on a 2D canvas.
// Edges first, then the dots, then the labels, so a line never crosses a
// title. Colours come from the node's tag token, resolved by the caller from
// Theme: this file paints and never decides a colour of its own.
const DOT_PAGE = 7;
const DOT_TAG = 5;
const FOCUS_RING = 4;
const LABEL_GAP = 10;
const LABEL_MAX = 22;

export function drawFrame(ctx, {
  nodes, edges, positions, view, focusId = null, selectedId = null,
  colors = {}, width = 0, height = 0, hidden = null,
}) {
  const shown = (id) => positions.has(id) && (!hidden || !hidden.has(id));
  const screen = (spot) => ({
    x: (spot.x * view.k) + view.x, y: (spot.y * view.k) + view.y,
  });
  ctx.clearRect(0, 0, width, height);
  ctx.save();
  ctx.lineWidth = 1.2;
  for (const edge of edges) {
    if (!shown(edge.from) || !shown(edge.to)) continue;
    const a = screen(positions.get(edge.from));
    const b = screen(positions.get(edge.to));
    ctx.beginPath();
    ctx.strokeStyle = colors[`edge-${edge.kind}`] ?? colors.edge;
    ctx.setLineDash(edge.kind === 'reference' ? [5, 5] : []);
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
  }
  ctx.setLineDash([]);
  for (const node of nodes) {
    if (!shown(node.id)) continue;
    const spot = screen(positions.get(node.id));
    const radius = (node.kind === 'tag' ? DOT_TAG : DOT_PAGE) * view.k;
    if (node.id === selectedId || node.id === focusId) {
      ctx.beginPath();
      ctx.arc(spot.x, spot.y, radius + FOCUS_RING, 0, Math.PI * 2);
      ctx.strokeStyle = colors.accent;
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.lineWidth = 1.2;
    }
    ctx.beginPath();
    ctx.arc(spot.x, spot.y, Math.max(2.5, radius), 0, Math.PI * 2);
    ctx.fillStyle = colors[node.colorToken] ?? colors.node;
    ctx.fill();
    const label = node.title.length > LABEL_MAX
      ? `${node.title.slice(0, LABEL_MAX - 1)}\u2026` : node.title;
    ctx.font = `${Math.round(colors.labelSize * Math.min(1.4, Math.max(0.85, view.k)))}px ${colors.labelFamily}`;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.fillStyle = colors.text;
    ctx.fillText(node.kind === 'tag' ? `# ${label}` : label, spot.x + radius + LABEL_GAP, spot.y);
  }
  ctx.restore();
}

// The dot under a screen point, nearest first, or null.
export function hitTest(nodes, positions, view, point, hidden = null) {
  let best = null;
  let bestDistance = Infinity;
  for (const node of nodes) {
    if (!positions.has(node.id) || (hidden && hidden.has(node.id))) continue;
    const spot = positions.get(node.id);
    const x = (spot.x * view.k) + view.x;
    const y = (spot.y * view.k) + view.y;
    const distance = Math.hypot(point.x - x, point.y - y);
    if (distance < 18 && distance < bestDistance) {
      bestDistance = distance;
      best = node.id;
    }
  }
  return best;
}
