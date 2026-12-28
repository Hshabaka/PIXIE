// PIXIE features/graph: deterministic graph placement.
// Pure geometry over the graph model, in pixels so a label never has
// to fight another for the same space: every node reserves its dot
// plus an estimated label width, leaves take the next slot, and a
// parent sits over the middle of its children. A tag node sits under
// the middle of the pages that carry it and steps clear of them.
// Nothing is random and nothing depends on insertion order, so the
// same pages always draw the same picture.
const DOT = 18;
const GAP_X = 14;
const MIN_GAP_X = 2;
const GAP_Y = 76;
const PAD = 16;
const CHAR = 7.4;
const MIN_LABEL = 78;
const MAX_LABEL = 200;
// When even the smallest gaps do not fit, the label slot gives way
// next: the DOM truncates it with an ellipsis, so the card never has
// to scroll sideways to show a title.
const NARROW_LABEL = 60;
// Below this the labels stop being readable, so the picture keeps its
// natural size and the card scrolls instead of shrinking further.
export const FIT_FLOOR = 0.85;
const LABEL_STEPS = [MAX_LABEL, 170, 140, 116, 92, 74, NARROW_LABEL];

export function labelWidth(title) {
  const length = String(title ?? '').length;
  return Math.min(MAX_LABEL, Math.max(MIN_LABEL, length * CHAR));
}

function childrenIndex(nodes, edges) {
  const byParent = new Map();
  const ids = new Set(nodes.map((node) => node.id));
  for (const edge of edges) {
    if (edge.kind !== 'parent') continue;
    if (!ids.has(edge.from) || !ids.has(edge.to)) continue;
    if (!byParent.has(edge.from)) byParent.set(edge.from, []);
    byParent.get(edge.from).push(edge.to);
  }
  return byParent;
}

// Iterative tidy-tree walk in pixels: a leaf takes the next slot, a
// parent sits over the middle of its children. Iterative so a deep
// chain never depends on call-stack depth.
function placePages(pageNodes, byParent, gapX, widthOf) {
  const width = new Map(pageNodes.map((node) => [node.id, widthOf(node.title)]));
  const placed = new Map();
  const childOf = new Set();
  for (const list of byParent.values()) for (const id of list) childOf.add(id);
  const roots = pageNodes.filter((node) => !childOf.has(node.id)).map((node) => node.id);
  let cursor = PAD;
  for (const rootId of roots) {
    const stack = [{ id: rootId, depth: 0, phase: 'enter' }];
    while (stack.length) {
      const frame = stack.pop();
      const kids = byParent.get(frame.id) ?? [];
      if (frame.phase === 'enter' && kids.length) {
        stack.push({ ...frame, phase: 'exit' });
        for (let index = kids.length - 1; index >= 0; index -= 1) {
          stack.push({ id: kids[index], depth: frame.depth + 1, phase: 'enter' });
        }
        continue;
      }
      if (frame.phase === 'enter') {
        const w = width.get(frame.id) ?? DOT;
        placed.set(frame.id, { depth: frame.depth, x: cursor + (w / 2) });
        cursor += w + gapX;
        continue;
      }
      const kidX = kids.map((id) => placed.get(id)?.x).filter(Number.isFinite);
      const middle = kidX.length ? (Math.min(...kidX) + Math.max(...kidX)) / 2 : cursor;
      placed.set(frame.id, { depth: frame.depth, x: middle });
    }
  }
  return { placed, right: cursor };
}

function clearOf(point, taken) {
  return !taken.some((other) => Math.abs(other.x - point.x) < (other.w / 2) + (point.w / 2) + 8
    && Math.abs(other.y - point.y) < GAP_Y / 2);
}

// `maxWidth` is the width the picture has to live in. When it only
// just does not fit, the gaps between siblings give way before the
// text does; when even the smallest gaps do not fit, the label slot
// narrows and the DOM truncates the title, so the picture always fits
// the card it is drawn in.
// The width the picture may narrow itself into, or 0 to keep its
// natural width: a card so narrow that the labels would fall below the
// floor is not worth fitting, so it scrolls at full size instead.
export function fitWidth(naturalWidth, hostWidth) {
  if (!(hostWidth > 0) || naturalWidth <= hostWidth) return 0;
  return hostWidth / naturalWidth >= FIT_FLOOR ? hostWidth : 0;
}

// How much the finished picture is scaled into its card, 1 when it
// already fits or when fitting would fall below the floor.
export function fitScale(pictureWidth, hostWidth) {
  if (!(hostWidth > 0) || pictureWidth <= hostWidth) return 1;
  const scale = hostWidth / pictureWidth;
  return scale >= FIT_FLOOR ? scale : 1;
}

export function layoutGraph(graph, { maxWidth = 0 } = {}) {
  const nodes = (graph?.nodes ?? []).filter((node) => node && node.id);
  const edges = graph?.edges ?? [];
  if (!nodes.length) return { positions: [], width: 0, height: 0 };
  const pageNodes = nodes.filter((node) => node.kind === 'page');
  const tagNodes = nodes.filter((node) => node.kind === 'tag');
  const byParent = childrenIndex(nodes, edges);
  let gapX = GAP_X;
  let cap = MAX_LABEL;
  const widthOf = (title) => DOT + Math.min(cap, Math.max(NARROW_LABEL, String(title ?? '').length * CHAR));
  let attempt = placePages(pageNodes, byParent, gapX, widthOf);
  for (let round = 0; round < 4 && maxWidth > 0 && attempt.right + PAD > maxWidth
    && gapX > MIN_GAP_X; round += 1) {
    const ratio = maxWidth / attempt.right;
    gapX = Math.max(MIN_GAP_X, Math.floor(gapX * ratio));
    attempt = placePages(pageNodes, byParent, gapX, widthOf);
  }
  for (let step = 1; step < LABEL_STEPS.length && maxWidth > 0
    && attempt.right + PAD > maxWidth; step += 1) {
    cap = LABEL_STEPS[step];
    attempt = placePages(pageNodes, byParent, gapX, widthOf);
  }
  const { placed, right } = attempt;
  const positions = [];
  for (const node of pageNodes) {
    const spot = placed.get(node.id) ?? { depth: 0, x: PAD };
    positions.push({
      id: node.id,
      kind: 'page',
      w: widthOf(node.title),
      x: spot.x,
      y: PAD + (spot.depth * GAP_Y),
    });
  }
  const byId = new Map(positions.map((spot) => [spot.id, spot]));
  const tagOrder = tagNodes.slice().sort((a, b) => a.id.localeCompare(b.id));
  for (const node of tagOrder) {
    const members = edges
      .filter((edge) => edge.kind === 'tag' && edge.to === node.id)
      .map((edge) => byId.get(edge.from))
      .filter(Boolean);
    if (!members.length) continue;
    const w = widthOf(node.title);
    const x = members.reduce((sum, spot) => sum + spot.x, 0) / members.length;
    let y = members.reduce((sum, spot) => Math.max(sum, spot.y), 0) + GAP_Y;
    let guard = 0;
    while (!clearOf({ x, y, w }, positions) && guard < 60) { y += GAP_Y / 2; guard += 1; }
    positions.push({ id: node.id, kind: 'tag', w, x, y });
  }
  const width = Math.max(right, ...positions.map((spot) => spot.x + (spot.w / 2))) + PAD;
  const height = Math.max(...positions.map((spot) => spot.y)) + PAD + 8;
  return { positions, width, height };
}
