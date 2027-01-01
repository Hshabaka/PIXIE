// PIXIE ui/graph/draw-edges: the lines of the picture - one stroke between two
// dots, meeting the edge of a mark rather than its centre, and the light a line
// carries when an isolation or the Home spine asks for it.
import { lineStyle } from './draw-lines.mjs';

export function createEdges({
  ctx, edges, positions, byId, colors, screen, shown,
  dotRadius, focusOf, isCount, levelAlpha,
  bright, brightEdges, directEdges,
}) {
  // Every line is dead straight, at rest and while a dot is dragged: the stretch
  // he sees is the line getting longer, not bending.
  // A line meets the edge of a mark, not its centre: the disc, the ring and the
  // count circle all keep the line out of themselves, so nothing is seen running
  // under a dot or through the name inside a circle.
  const edgeStop = (node) => {
    const spot = screen(positions.get(node.id));
    const radius = dotRadius(node) * focusOf(spot.x, spot.y);
    return radius + (isCount(node) ? 2.5 : 4);
  };
  const strokeEdge = (edge, alpha, grow = 0) => {
    const from = byId.get(edge.from);
    const to = byId.get(edge.to);
    const a = screen(positions.get(edge.from));
    const b = screen(positions.get(edge.to));
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const span = Math.hypot(dx, dy);
    if (span < 1) return;
    const ux = dx / span;
    const uy = dy / span;
    // A short line between two close dots keeps a middle to itself.
    const near = Math.min(span * 0.45, from ? edgeStop(from) : 0);
    const far = Math.min(span * 0.45, to ? edgeStop(to) : 0);
    lineStyle(ctx, edge, byId, colors, alpha, grow);
    ctx.moveTo(a.x + (ux * near), a.y + (uy * near));
    ctx.lineTo(b.x - (ux * far), b.y - (uy * far));
    ctx.stroke();
  };
  const lineAlpha = (edge, position) => {
    if (!bright) return 1;
    if (!brightEdges?.has(position)) return levelAlpha('line', 3);
    return levelAlpha('line', directEdges?.has(position) ? 1 : 2);
  };
  const drawnEdges = edges
    .map((edge, position) => ({ edge, position }))
    .filter(({ edge }) => shown(edge.from) && shown(edge.to));

  return { strokeEdge, lineAlpha, drawnEdges };
}
