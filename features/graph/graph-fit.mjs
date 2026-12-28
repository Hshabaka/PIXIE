// PIXIE features/graph/graph-fit: the scale and centre that put the whole
// picture, labels included, inside its card. A label is drawn centred under
// its dot at a fixed pixel size, so its room is reserved in pixels on the card
// rather than converted into world units: that keeps the fit a single
// calculation instead of a scale that chases its own label widths. Only the
// outermost dots on each side pay for a label, because only their labels can
// leave the picture: reserving the widest label on both sides would shrink
// every node to make room for a label that sits in the middle.
const DOT_EXTENT = 12;
const LABEL_SCALE_MAX = 1.4;
const EDGE_GAP = 8;
const PAD_SHARE_MAX = 0.34;
const USABLE_FLOOR = 60;

export function fitTarget(positions, {
  nodes = [], width = 0, height = 0, paddingY = 32,
  minScale = 0.1, maxScale = 2.2, labelWidth = () => 0,
} = {}) {
  const list = nodes.length ? nodes : [...positions.keys()].map((id) => ({ id, title: '' }));
  const placed = [];
  for (const node of list) {
    const spot = positions.get(node.id);
    if (spot) placed.push({ node, spot });
  }
  if (!placed.length) {
    return { k: 1, cx: 0, cy: 0, px: width / 2, py: height / 2 };
  }
  let x0 = Infinity;
  let x1 = -Infinity;
  let y0 = Infinity;
  let y1 = -Infinity;
  let leftNode = placed[0].node;
  let rightNode = placed[0].node;
  for (const { node, spot } of placed) {
    if (spot.x < x0) { x0 = spot.x; leftNode = node; }
    if (spot.x > x1) { x1 = spot.x; rightNode = node; }
    y0 = Math.min(y0, spot.y);
    y1 = Math.max(y1, spot.y);
  }
  const labelHalf = (node) => Math.max(DOT_EXTENT, ((labelWidth(node) || 0) * LABEL_SCALE_MAX) / 2);
  const cap = Math.max(DOT_EXTENT + EDGE_GAP, width * PAD_SHARE_MAX);
  const padLeft = Math.min(labelHalf(leftNode) + EDGE_GAP, cap);
  const padRight = Math.min(labelHalf(rightNode) + EDGE_GAP, cap);
  const usableWidth = Math.max(USABLE_FLOOR, width - padLeft - padRight);
  const usableHeight = Math.max(USABLE_FLOOR, height - (paddingY * 2));
  const spanX = Math.max(USABLE_FLOOR, x1 - x0);
  const spanY = Math.max(USABLE_FLOOR, y1 - y0);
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
