// PIXIE ui/graph/graph-draw: one frame of the live graph on a 2D canvas.
// Edges first, then the dots, then the labels, so a line never crosses a
// title. A label sits centred under its dot at a constant screen size and is
// stroked with the background before it is filled, so it stays readable where
// a line passes under it. Colours and sizes come from Theme: this file paints
// and never decides a colour or a size of its own.
// Dot sizes follow the reference's proportions: a page grows with the number of
// lines it carries (4 up to 11), the anchor is 10, a tag is 6. Fixed 7- and
// 5-pixel dots read as specks next to the controls, whatever the viewport.
const DOT_ROOT = 10;
const DOT_TAG = 6;
const DOT_PAGE_BASE = 4;
const DOT_PAGE_GROWTH = 7;
const FOCUS_RING = 4;
const LABEL_OFFSET = 2;
const LABEL_MAX = 22;
const HALO = 3;
// A label is drawn at the Theme size down to 1.5x zoom and shrinks with the
// picture below it, the reference's own rule: a fixed screen size made every
// title in a small phone fit the same size as the dots, so the titles piled on
// each other while the dots shrank.
const LABEL_FULL_SCALE = 1.5;
const LABEL_MIN_SIZE = 7;

export function drawFrame(ctx, {
  nodes, edges, positions, view, focusId = null, selectedId = null,
  colors = {}, width = 0, height = 0, hidden = null,
}) {
  const shown = (id) => positions.has(id) && (!hidden || !hidden.has(id));
  const screen = (spot) => ({
    x: (spot.x * view.k) + view.x, y: (spot.y * view.k) + view.y,
  });
  // A dot's size comes from how many lines it carries, so a busy page is a
  // bigger dot the way it is in the reference. A dot keeps its drawn size up
  // to k 1.5 and shrinks with the picture above it, so a zoomed fit never turns
  // a dot into a disc.
  const degree = new Map();
  for (const edge of edges) {
    if (!shown(edge.from) || !shown(edge.to)) continue;
    degree.set(edge.from, (degree.get(edge.from) ?? 0) + 1);
    degree.set(edge.to, (degree.get(edge.to) ?? 0) + 1);
  }
  const dotRadius = (node) => {
    const lines = degree.get(node.id) ?? 0;
    const base = node.kind === 'root' ? DOT_ROOT
      : node.kind === 'tag' ? DOT_TAG
        : DOT_PAGE_BASE + Math.min(DOT_PAGE_GROWTH, Math.sqrt(lines) * 2);
    return view.k <= 1.5 ? base : (base * 1.5) / view.k;
  };
  // An untagged page is drawn in the text colour, exactly as the reference
  // draws it: a library with no tags yet is a picture of readable dots, not a
  // field of neutral grey that looks uncoloured. A tag keeps its own colour.
  const fillFor = (node) => {
    if (node.kind === 'tag') return colors[node.colorToken] ?? colors.text;
    if (node.kind === 'root') return colors.node;
    const token = node.colorToken && node.colorToken !== 'neutral' ? node.colorToken : null;
    return (token ? colors[token] : null) ?? colors.text;
  };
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
    const radius = dotRadius(node);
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
    ctx.fillStyle = fillFor(node);
    ctx.fill();
  }
  // Labels last, at a constant screen size, centred under their dot. A label
  // that would land on one already drawn is dropped for this frame, so the
  // picture never shows two titles on top of each other; the selected dot is
  // drawn first, so it always keeps its title.
  const size = Math.max(LABEL_MIN_SIZE, colors.labelSize * Math.min(1, view.k / LABEL_FULL_SCALE));
  ctx.font = `${size}px ${colors.labelFamily}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.lineWidth = HALO;
  ctx.strokeStyle = colors.background;
  const placed = [];
  const order = [...nodes].sort((a, b) => {
    const rank = (node) => (node.id === selectedId || node.id === focusId ? 0 : 1);
    return rank(a) - rank(b);
  });
  for (const node of order) {
    if (!shown(node.id)) continue;
    const spot = screen(positions.get(node.id));
    if (spot.x < -LABEL_MAX || spot.x > width + LABEL_MAX
      || spot.y < -LABEL_MAX || spot.y > height + LABEL_MAX) continue;
    const label = node.title.length > LABEL_MAX
      ? `${node.title.slice(0, LABEL_MAX - 1)}\u2026` : node.title;
    // A tag node's title already carries its hash (graph-edges builds it as
    // "# Name"), so the drawer never adds one of its own.
    const text = node.kind === 'tag' ? node.title : label;
    const y = spot.y + Math.max(2.5, dotRadius(node)) + LABEL_OFFSET;
    const half = ctx.measureText(text).width / 2;
    const box = { x0: spot.x - half, x1: spot.x + half, y0: y, y1: y + size };
    const collides = placed.some((other) => box.x0 < other.x1 && box.x1 > other.x0
      && box.y0 < other.y1 && box.y1 > other.y0);
    if (collides) continue;
    placed.push(box);
    ctx.strokeText(text, spot.x, y);
    ctx.fillStyle = node.kind === 'tag' ? fillFor(node) : colors.text;
    ctx.fillText(text, spot.x, y);
  }
  ctx.restore();
}
