// PIXIE features/graph/graph-fit: the scale and centre that put the whole
// picture, labels included, inside its card. A label is drawn to the right of
// its dot at a fixed pixel size, so its room is reserved in pixels on the card
// rather than converted into world units: that keeps the fit a single
// calculation instead of a scale that chases its own label widths.
const DOT_EXTENT = 12;
const LABEL_SCALE_MAX = 1.4;

export function fitTarget(positions, {
  nodes = [], width = 0, height = 0, paddingY = 32,
  minScale = 0.1, maxScale = 4, labelWidth = () => 0,
} = {}) {
  const list = nodes.length ? nodes : [...positions.keys()].map((id) => ({ id, title: '' }));
  let x0 = Infinity;
  let x1 = -Infinity;
  let y0 = Infinity;
  let y1 = -Infinity;
  let widest = 0;
  for (const node of list) {
    const spot = positions.get(node.id);
    if (!spot) continue;
    x0 = Math.min(x0, spot.x);
    x1 = Math.max(x1, spot.x);
    y0 = Math.min(y0, spot.y);
    y1 = Math.max(y1, spot.y);
    widest = Math.max(widest, labelWidth(node) || 0);
  }
  if (!Number.isFinite(x0) || !Number.isFinite(y0)) {
    return { k: 1, cx: 0, cy: 0, px: width / 2, py: height / 2 };
  }
  // A label is centred under its dot, so it needs half its width on each side.
  const half = Math.max(DOT_EXTENT, (widest * LABEL_SCALE_MAX) / 2);
  const padLeft = half + 8;
  const padRight = half + 8;
  const usableWidth = Math.max(60, width - padLeft - padRight);
  const usableHeight = Math.max(60, height - (paddingY * 2));
  const spanX = Math.max(60, x1 - x0);
  const spanY = Math.max(60, y1 - y0);
  const k = Math.max(minScale, Math.min(maxScale,
    Math.min(usableWidth / spanX, usableHeight / spanY)));
  return {
    k,
    cx: (x0 + x1) / 2,
    cy: (y0 + y1) / 2,
    px: padLeft + (usableWidth / 2),
    py: height / 2,
  };
}
