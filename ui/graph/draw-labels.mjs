// PIXIE ui/graph/draw-labels: the names on the picture, placed last so a line
// never crosses a word. One name per dot at a constant screen size, stroked
// with the background before it is filled; a name that would land on a dot or
// on another name is left off for that frame rather than printed over its
// neighbour, and comes back the moment the picture makes room for it.
import { ICON_PATHS } from '../icons.mjs';
import { markLayout } from './draw-marks.mjs';
import { LABEL_MAX } from '../../features/graph/graph-names.mjs';

// A name keeps this much clear air around it, so two names never touch.
const LABEL_AIR = 2;
const LABEL_GAP = 9;
// The halo a name is stroked with, so it stays readable over a line.
const HALO = 2.6;

// One icon path is the same path every frame: built once and kept, so a picture
// full of tag names draws its icons instead of building them again each frame.
const pathCache = new Map();
function pathOf(d) {
  let path = pathCache.get(d);
  if (!path) { path = new Path2D(d); pathCache.set(d, path); }
  return path;
}

// One glyph, drawn the same way wherever a name wears one: stroked in the
// background first so it stays readable over a line, then in its own ink. A
// name on a dot and a name inside a count ring both wear it, so the mark looks
// the same wherever it stands.
export function drawGlyph(ctx, { paths, x, y, size, ink, background }) {
  ctx.save();
  ctx.translate(x - (size / 2), y - (size / 2));
  ctx.scale(size / 24, size / 24);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = background;
  ctx.lineWidth = 4.6;
  for (const path of paths) ctx.stroke(pathOf(path));
  ctx.strokeStyle = ink;
  ctx.lineWidth = 2.2;
  for (const path of paths) ctx.stroke(pathOf(path));
  ctx.restore();
}

export function drawLabels(ctx, {
  nodes, positions, screen, shown, isCount, dotRadius, focusOf, levelOf, levelAlpha,
  labelSize, roomFor, fillFor, pileSet, selectedId, width, height, labelScale, colors, pileAlpha,
}) {
// Labels last, at a constant screen size. A label that would land
// on one already drawn is dropped for this frame, so the picture never shows
// two titles on top of each other; the selected dot is placed first.
const order = [];
for (const node of nodes) if (node.id === selectedId) order.push(node);
for (const node of nodes) if (node.id !== selectedId) order.push(node);
// A name never lands on a dot either, its own excepted: a word printed across
// a neighbour reads as neither the word nor the dot, and a family of seventy
// on a phone would otherwise be a field of white with titles over it.
const dots = [];
for (const node of nodes) {
  if (!shown(node.id)) continue;
  const spot = screen(positions.get(node.id));
  const reach = (dotRadius(node) * focusOf(spot.x, spot.y)) + 2;
  dots.push({ x0: spot.x - reach, x1: spot.x + reach, y0: spot.y - reach, y1: spot.y + reach });
  // A page's small marks are part of its shape: a name keeps clear of them as
  // it keeps clear of the dot, so no icon is ever printed inside a word.
  if (!isCount(node) && (node.marks?.length || node.task)) {
    for (const mark of markLayout(node.marks, dotRadius(node) * focusOf(spot.x, spot.y), false, node.task)) {
      const half = (mark.size / 2) + 1;
      dots.push({
        x0: spot.x + mark.x - half, x1: spot.x + mark.x + half,
        y0: spot.y + mark.y - half, y1: spot.y + mark.y + half,
      });
    }
  }
}
const placed = [];
for (const node of order) {
  if (!shown(node.id)) continue;
  // A count circle carries its own name inside it: no second one outside.
  if (isCount(node)) continue;
  const spot = screen(positions.get(node.id));
  const radius = dotRadius(node) * focusOf(spot.x, spot.y);
  const alpha = levelAlpha('label', levelOf(node.id)) * (pileSet.has(node.id) ? pileAlpha : 1);
  ctx.globalAlpha = alpha;
  const label = node.title.length > LABEL_MAX
    ? `${node.title.slice(0, LABEL_MAX - 1)}\u2026` : node.title;
  const natural = labelSize(node, spot);
  ctx.font = `${natural}px ${colors.family}`;
  const naturalWidth = ctx.measureText(label).width;
  const size = roomFor(node, spot, natural, naturalWidth);
  ctx.font = `${size}px ${colors.family}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'bottom';
  // Note 74: a tag that wears an icon shows it where the '#' would stand, at
  // the size of the letters and in the tag's own ink. The mark is part of the
  // label's width, so a name keeps clear of its neighbours with the icon on.
  const iconPaths = node.icon ? ICON_PATHS[node.icon] : null;
  const iconSize = iconPaths ? size * 0.95 : 0;
  const iconGap = iconPaths ? size * 0.3 : 0;
  const textShift = iconPaths ? (iconSize + iconGap) / 2 : 0;
  const half = (ctx.measureText(label).width / 2) + textShift;
  // A label stays on the card and keeps its dot named. It is tried above the
  // dot first, then below it: a name is only ever dropped when both places
  // are taken, so a tag can no longer lose its word to a neighbour.
  // Above the dot first, then below it, then to either side: a name is only
  // dropped when all four places are taken.
  // A name rides the line: it is tried on the dot's own axis first, then one
  // row further up it, and again, so several pages standing on one node read as
  // a column of names on the line instead of a ring of words around the icon
  // (his note of 1 Jan). A row is a line of text plus the air a name keeps.
  const ROW = size + LABEL_AIR + 3;
  const above = { dy: -(radius + LABEL_GAP), x: spot.x };
  const below = { dy: radius + LABEL_GAP + size, x: spot.x };
  const ladder = (start, direction) => [0, 1, 2, 3]
    .map((step) => ({ dy: start.dy + (direction * step * ROW), x: spot.x }));
  const leftOf = { dy: -size / 2, x: spot.x - radius - LABEL_GAP - half - 2 };
  const rightOf = { dy: -size / 2, x: spot.x + radius + LABEL_GAP + half + 2 };
  // Home's word goes under its mark (note 69): the mark there is a glyph of
  // its own, drawn taller than a dot, and the word reads as its caption.
  const spots = node.kind === 'home'
    ? [...ladder(below, 1), ...ladder(above, -1), leftOf, rightOf]
    : [...ladder(above, -1), ...ladder(below, 1), leftOf, rightOf];
  let chosen = null;
  for (const option of spots) {
    // A dot at the edge of the card keeps its name on the card: the word is
    // slid inward by as much as it would have hung over the side, so no label
    // is ever cut in half. The picture can be panned after the fit, so this
    // cannot be left to the fit's padding alone.
    const labelX = Math.max(half + 4, Math.min(width - half - 4, option.x));
    const labelY = Math.max(size + 3, Math.min(height - 4, spot.y + option.dy));
    // Names keep a hair of air between them: boxes that merely touch still
    // read as one word, so the free-space test uses the box grown by a pixel
    // or two on every side.
    const box = {
      x0: labelX - half - LABEL_AIR, x1: labelX + half + LABEL_AIR,
      y0: labelY - size - LABEL_AIR, y1: labelY + LABEL_AIR,
    };
    const hits = (other) => box.x0 < other.x1 && box.x1 > other.x0
      && box.y0 < other.y1 && box.y1 > other.y0;
    let collides = false;
    for (let i = 0; i < placed.length && !collides; i += 1) if (hits(placed[i])) collides = true;
    for (let i = 0; i < dots.length && !collides; i += 1) if (hits(dots[i])) collides = true;
    if (!collides) { chosen = { labelX, labelY, box }; break; }
  }
  // A name that has no room at all, even shrunk to the floor, is left off for
  // this frame rather than printed over its neighbour: a family of twenty on a
  // phone cannot show twenty names, and two names on top of each other read as
  // neither. The dot keeps its place and its line, and the name comes back the
  // moment there is room for it (zooming in spreads the dots).
  // A name with no free place is left off this frame rather than printed over
  // its neighbour - only the dot he is acting on keeps its word wherever it
  // lands. Two names on top of each other read as neither.
  if (!chosen && node.id !== selectedId) continue;
  if (!chosen) {
    const option = spots[0];
    const labelX = Math.max(half + 4, Math.min(width - half - 4, option.x));
    const labelY = Math.max(size + 3, Math.min(height - 4, spot.y + option.dy));
    chosen = { labelX, labelY, box: { x0: labelX - half, x1: labelX + half, y0: labelY - size, y1: labelY } };
  }
  const { labelX, labelY } = chosen;
  placed.push(chosen.box);
  if (iconPaths) {
    // The icon sits at the left of the word, centred on the letters.
    drawGlyph(ctx, {
      paths: iconPaths,
      x: labelX - half + (iconSize / 2),
      y: labelY - (size / 2),
      size: iconSize,
      ink: fillFor(node),
      background: colors.background,
    });
  }
  const wordX = labelX + textShift;
  ctx.lineWidth = HALO * labelScale;
  ctx.strokeStyle = colors.background;
  ctx.strokeText(label, wordX, labelY);
  ctx.fillStyle = node.kind === 'tag' ? fillFor(node) : colors.text;
  ctx.fillText(label, wordX, labelY);
}
ctx.globalAlpha = 1;
}
