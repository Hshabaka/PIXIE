// PIXIE ui/graph/graph-draw: one frame of the graph on the canvas
import { COPY } from '../copy.mjs';
import { CHIP_OFFSET, drawChips, drawMarks, markLayout } from './draw-marks.mjs';
import { drawGlyph, drawLabels } from './draw-labels.mjs';
import { ICON_PATHS } from '../icons.mjs';
import { labelWidth } from '../../features/graph/graph-names.mjs';
import { createMeasure } from './draw-measure.mjs';
import { createEdges } from './draw-edges.mjs';

// PIXIE ui/graph/graph-draw: one frame of the graph on a 2D canvas. Lines
// first, then the dots, then the labels above them, so a line never crosses a
// word. A label sits centred above its dot at a constant screen size and is
// stroked with the background before it is filled, so it stays readable where
// a line passes under it. Colours and sizes come from Theme: this file paints
// and never decides a colour of its own. A page's tags are not repeated as
// text on the dot: every tag is its own dot with its own dashed line, and a
// second copy of the name above the page only cluttered the picture.
// The four line kinds are drawn as he described them: Home to a first parent
// clear, a first parent down to a child fainter, a page to a tag dashed in the
// tag's own colour, and a reference dotted so it never reads as a tag line.
// A dropped dot fades everything it does not keep; the faded nodes stay drawn,
// because the drop is a view and nothing leaves the picture.
// One size per kind, and a clear step between them: Home is the anchor, a
// first-level parent is the next thing you look at, a child is a point, and a
// tag is the smallest mark on the picture.
// Ultima's own sizes, in its own units: Home 10, a tag 6, and a page from 4 with
// how many lines reach it, up to 11. A dot is drawn at its size and grows with
// the zoom only up to 1.5x, so pushing in does not turn the picture into a field
// of discs, and a name is eleven pixels at the framed size and shrinks with the zoom
// below it.
// A page that has pages under it is drawn as its count: one ring, the number,
// and the word under it. The ring is the size of the mark, not of the count, so
// a family of two and a family of twenty are drawn at the same weight and the
// picture never turns into a field of different-sized discs.
export const COUNT_RADIUS = 46;
const COUNT_RING = 1.6;
const COUNT_NAME = 0.30;
const COUNT_WORD = 0.24;
export const DOT_HOME = 10;
export const DOT_TAG = 6;
export const DOT_PAGE = 4;
export const DOT_GROWTH = 7;
const DOT_GROWTH_SCALE = 2;
export const DOT_ZOOM_CAP = 1.5;
const LABEL_SIZE = 11;
const RING = 5;
// How wide a name is, and the cap it is drawn under, live in one place
// (features/graph/graph-names.mjs) so the arrangement and the drawing agree. It is
// handed on from here, where the rest of the picture already reads it.
export { labelWidth };
// The isolation matrix. One selection, three levels, one table: level 1 is the
// chosen dot and what is one line away from it, level 2 is the rest of what the
// isolation keeps (parents above, children below), level 3 is everything
// outside it. Dots, names, tag marks and lines each read this table, so no
// selection ever reads brighter or dimmer than another.
//
//            level 1   level 2   level 3
//   dot        1.00      0.62      0.14
//   name       1.00      0.62      0.14
//   mark       0.95      0.50      0.10
//   line       1.00      0.50      0.12
const LEVELS = Object.freeze({
  dot: [1, 0.62, 0.14],
  label: [1, 0.62, 0.14],
  mark: [0.95, 0.5, 0.1],
  line: [1, 0.5, 0.12],
});
const levelAlpha = (kind, level) => LEVELS[kind][level - 1];
// The first ring of an isolation carries a soft light of its own, so the chosen
// dot and the dots one line from it are the first thing the eye reads.
const FOCUS_HALO = 0.3;
const FOCUS_REACH = 2.9;
// The chosen dot's own lines: a soft glow under the stroke, wide enough to read
// as light and not as a second line.
const GLOW = 0.34;
const GLOW_WIDTH = 6.5;
// The line from Home to a first parent is the picture's spine: the clearer of the
// two tree lines, with a light of its own under the stroke.
const ROOT_GLOW = 0.08;
const ROOT_GLOW_WIDTH = 3;
// A pressed dot is drawn this much larger than it sits: the press answers the
// finger before it means anything.
const PRESS_GROW = 1.16;
// A filtered picture draws the way Home reaches each answer as a path: the line
// to it is the softest grey the picture has, and the pages on that way stand on
// it as faint dots with their names beside them (his note of 30 Dec).
const CONTEXT_DOT = 0.34;
// The rest of a carried group: gathered behind the dot in the hand, so the pile
// reads as one thing moving and the dot he is holding stays the one he reads.
const PILE_ALPHA = 0.5;
// The page a carried dot (or group) would land on: it grows in its own place, so
// the moment before letting go says where the pages will go (his note of 30 Dec).
const DROP_GROW = 0.45;
// A page with nothing under it is a small point, so a share of its own size is
// not enough to see: the swell is pixels on the card as well, which a point and
// a count circle both feel (his note of 31 Dec: it must be unmistakable).
const DROP_ADD = 12;



export function drawFrame(ctx, {
  nodes, edges, positions, view, colors = {}, selectedId = null,
  highlight = null, filters = null, picked = null,
  labelScale = 1, focus = null, width = 0, height = 0, dropTarget = null,
  pressedId = null, counts = null, countIds = null, pile = null, dropGrow = 1,
}) {
  const screen = (spot) => ({
    x: (spot.x * view.k) + view.x, y: (spot.y * view.k) + view.y,
  });
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const bright = highlight ? new Set(highlight.keys) : null;
  const brightEdges = highlight ? new Set(highlight.edges) : null;
  const direct = highlight ? new Set(highlight.direct ?? []) : null;
  const directEdges = highlight ? new Set(highlight.directEdges ?? []) : null;
  const shown = (id) => {
    const node = byId.get(id);
    if (!node || !positions.has(id)) return false;
    return !(node.kind === 'tag' && filters?.tags === false);
  };
  const levelOf = (id) => {
    if (!highlight) return 1;
    if (direct?.has(id)) return 1;
    return bright.has(id) ? 2 : 3;
  };
  const { focusOf, isCount, dotRadius, labelSize, roomFor, dimOf, pileSet } = createMeasure({
    nodes, edges, positions, view, highlight, focus, width, height,
    pressedId, dropTarget, dropGrow, countIds, pile,
    byId, screen, shown, levelOf, levelAlpha,
    sizes: {
      DOT_ZOOM_CAP, COUNT_RADIUS, DOT_TAG, DOT_HOME, DOT_PAGE, DOT_GROWTH,
      DOT_GROWTH_SCALE, PRESS_GROW, DROP_GROW, DROP_ADD, LABEL_SIZE, PILE_ALPHA, CONTEXT_DOT,
    },
  });

  const fillFor = (node) => colors[node.colorToken] ?? colors.text;

  ctx.clearRect(0, 0, width, height);
  ctx.save();
  // No light stands behind the picture: the card is its own ground (his note of
  // 1 Jan, fifth round). The soft ball that used to sit in the middle of every
  // graph view - fixed to the screen, so it stayed put under the zoom - is gone.
  // The isolated dot's own lines are the last thing drawn, over everything else,
  // so they are never cut by a line that only passes nearby.
  const seed = highlight?.mode === 'isolate' ? highlight.seed : null;
  const onSeed = (edge) => Boolean(seed) && (edge.from === seed || edge.to === seed);
  const { strokeEdge, lineAlpha, drawnEdges } = createEdges({
    ctx, edges, positions, byId, colors, screen, shown,
    dotRadius, focusOf, isCount, levelAlpha,
    bright, brightEdges, directEdges,
  });

  for (const { edge, position } of drawnEdges) {
    if (seed && onSeed(edge)) continue;
    // The spine is lit from under: the line from Home to a first parent is what
    // the picture is built on, so it carries a soft glow of its own.
    if (edge.kind === 'root' && !edge.context) strokeEdge(edge, lineAlpha(edge, position) * ROOT_GLOW, ROOT_GLOW_WIDTH);
    strokeEdge(edge, lineAlpha(edge, position));
  }
  for (const { edge, position } of drawnEdges) {
    if (!seed || !onSeed(edge)) continue;
    strokeEdge(edge, GLOW, GLOW_WIDTH);
    strokeEdge(edge, lineAlpha(edge, position));
  }
  ctx.setLineDash([]);
  ctx.globalAlpha = 1;
  ctx.lineWidth = 1.2;
  // The page a drop would land on is drawn last, over the dots in the hand: it
  // grows where it stands, and a swell hidden under the carried dots says
  // nothing at all (his note of 31 Dec).
  const dotOrder = dropTarget
    ? [...nodes.filter((node) => node.id !== dropTarget), ...nodes.filter((node) => node.id === dropTarget)]
    : nodes;
  for (const node of dotOrder) {
    if (!shown(node.id)) continue;
    const spot = screen(positions.get(node.id));
    const radius = dotRadius(node) * focusOf(spot.x, spot.y);
    ctx.globalAlpha = dimOf(node.id);
    // The first ring of an isolation - the chosen dot and the dots one line from
    // it - carries a soft light of its own colour, so where the isolation starts
    // is read before anything else.
    if (highlight && levelOf(node.id) === 1) {
      const reach = radius * FOCUS_REACH;
      const glow = ctx.createRadialGradient(spot.x, spot.y, radius * 0.4, spot.x, spot.y, reach);
      glow.addColorStop(0, fillFor(node));
      glow.addColorStop(0.45, fillFor(node));
      glow.addColorStop(1, 'transparent');
      ctx.save();
      ctx.globalAlpha = FOCUS_HALO * dimOf(node.id);
      ctx.beginPath();
      ctx.arc(spot.x, spot.y, reach, 0, Math.PI * 2);
      ctx.fillStyle = glow;
      ctx.fill();
      ctx.restore();
    }
    if (node.depth === 0) {
      // Home is the centre of the picture: it carries a faint light of its own
      // so the eye lands there first, without a ring or a label of its own.
      const halo = ctx.createRadialGradient(spot.x, spot.y, radius * 0.6, spot.x, spot.y, radius * 4.2);
      halo.addColorStop(0, fillFor(node));
      halo.addColorStop(0.35, fillFor(node));
      halo.addColorStop(1, 'transparent');
      ctx.save();
      ctx.globalAlpha = 0.16 * dimOf(node.id);
      ctx.beginPath();
      ctx.arc(spot.x, spot.y, radius * 4.2, 0, Math.PI * 2);
      ctx.fillStyle = halo;
      ctx.fill();
      ctx.restore();
    }
    if (dropTarget === node.id) {
      // A soft light under it, so the page that would take the drop is read
      // before the ring is: the same accent, at the strength of a glow.
      const bloom = ctx.createRadialGradient(spot.x, spot.y, radius * 0.5, spot.x, spot.y, radius * 2.6);
      bloom.addColorStop(0, colors.accent);
      bloom.addColorStop(0.55, colors.accent);
      bloom.addColorStop(1, 'transparent');
      ctx.save();
      ctx.globalAlpha = 0.5 * dropGrow;
      ctx.beginPath();
      ctx.arc(spot.x, spot.y, radius * 2.6, 0, Math.PI * 2);
      ctx.fillStyle = bloom;
      ctx.fill();
      ctx.restore();
      ctx.beginPath();
      ctx.arc(spot.x, spot.y, radius + (RING * 1.8), 0, Math.PI * 2);
      ctx.setLineDash([5, 3]);
      ctx.strokeStyle = colors.accent;
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.lineWidth = 1.2;
    }
    // Home wears this circle as part of its mark, not as a sign of being picked
    // (note 72): it stands around the animated glyph whether Home is selected or
    // not, so the mark reads as one object at every moment. It is a hairline at
    // a low light (his refinement, 312784773) - the circle is the mark's edge,
    // not a thing to look at.
    if (node.kind === 'home') {
      ctx.save();
      ctx.globalAlpha = 0.28 * dimOf(node.id);
      ctx.beginPath();
      ctx.arc(spot.x, spot.y, radius + RING, 0, Math.PI * 2);
      ctx.strokeStyle = colors.accent;
      ctx.lineWidth = 0.9;
      ctx.stroke();
      ctx.restore();
    }
    // The chosen dot wears a firmer ring in the same ink, so what he is acting on
    // still reads at once and the faint Home circle never has to carry that job.
    if (node.id === selectedId) {
      ctx.beginPath();
      ctx.arc(spot.x, spot.y, radius + RING, 0, Math.PI * 2);
      ctx.strokeStyle = colors.accent;
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.lineWidth = 1.2;
    }
    if (isCount(node)) {
      // The count circle: a quiet disc, a ring in the page's own colour, the
      // number in the middle and the word under it. It reads as one calm object
      // at any zoom, and it says how much is inside without opening anything.
      const tint = fillFor(node);
      const disc = ctx.createRadialGradient(spot.x, spot.y - (radius * 0.3), radius * 0.1, spot.x, spot.y, radius);
      disc.addColorStop(0, tint);
      disc.addColorStop(1, tint);
      ctx.save();
      // A solid chip first, in the picture's own ground, so the line that leads
      // to the page stops at the ring instead of running through its name.
      ctx.beginPath();
      ctx.arc(spot.x, spot.y, radius, 0, Math.PI * 2);
      ctx.globalAlpha = 0.94 * dimOf(node.id);
      ctx.fillStyle = colors.background;
      ctx.fill();
      ctx.globalAlpha = 0.13 * dimOf(node.id);
      ctx.fillStyle = disc;
      ctx.fill();
      ctx.restore();
      ctx.beginPath();
      ctx.arc(spot.x, spot.y, radius, 0, Math.PI * 2);
      ctx.strokeStyle = colors.background;
      ctx.lineWidth = 3;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(spot.x, spot.y, radius, 0, Math.PI * 2);
      ctx.strokeStyle = tint;
      ctx.globalAlpha = 0.92 * dimOf(node.id);
      ctx.lineWidth = COUNT_RING;
      ctx.stroke();
      ctx.globalAlpha = dimOf(node.id);
      // Inside the circle: the page's name on top, how many pages it holds
      // under it. The name is the title of the mark and the count its caption,
      // so the ring reads as one named thing instead of a number to guess at.
      const countNow = counts?.get(node.id) ?? 0;
      let nameSize = Math.max(9, Math.min(16, radius * COUNT_NAME));
      const countSize = Math.max(8, Math.min(12.5, radius * COUNT_WORD));
      const room = radius * 1.62;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      // A name that is long for its ring is set a little smaller before it is
      // ever cut: the whole name reads, and only a name that still does not fit
      // at the smallest size is shortened.
      let shownName = node.title ?? '';
      // A ring has no room for a name mark outside it, so a page that wears one
      // wears it inside the ring, at the left of its name - the same place a
      // tag's icon stands at the left of a tag's word (his note of 1 Jan).
      const glyphPaths = node.icon ? ICON_PATHS[node.icon] : null;
      ctx.font = `600 ${nameSize}px ${colors.family}`;
      while (nameSize > 9 && ctx.measureText(shownName).width + (glyphPaths ? nameSize * 1.4 : 0) > room) {
        nameSize -= 0.5;
        ctx.font = `600 ${nameSize}px ${colors.family}`;
      }
      const glyphSize = glyphPaths ? nameSize * 1.05 : 0;
      const glyphGap = glyphPaths ? nameSize * 0.35 : 0;
      const roomForName = room - (glyphPaths ? glyphSize + glyphGap : 0);
      if (ctx.measureText(shownName).width > roomForName) {
        let cut = shownName;
        while (cut.length > 1 && ctx.measureText(`${cut}\u2026`).width > roomForName) cut = cut.slice(0, -1);
        shownName = `${cut.trimEnd()}\u2026`;
      }
      // The glyph and the name are one line of type: the pair is centred on the
      // ring's own axis, so the mark never pushes the name off the middle.
      const nameWidth = ctx.measureText(shownName).width;
      const pairWidth = nameWidth + (glyphPaths ? glyphSize + glyphGap : 0);
      const pairLeft = spot.x - (pairWidth / 2);
      const nameLine = spot.y - (radius * 0.20);
      if (glyphPaths) {
        drawGlyph(ctx, {
          paths: glyphPaths,
          x: pairLeft + (glyphSize / 2),
          y: nameLine,
          size: glyphSize,
          ink: colors.text,
          background: colors.background,
        });
      }
      ctx.fillStyle = colors.text;
      ctx.fillText(shownName, pairLeft + (glyphPaths ? glyphSize + glyphGap : 0) + (nameWidth / 2), nameLine);
      ctx.font = `500 ${countSize}px ${colors.family}`;
      ctx.fillStyle = colors.muted || colors.text;
      ctx.globalAlpha = 0.78 * dimOf(node.id);
      ctx.fillText(COPY.graph.canvas.pagesOn(countNow), spot.x, spot.y + (radius * 0.25));
      ctx.globalAlpha = dimOf(node.id);
      ctx.lineWidth = 1.2;
      ctx.textBaseline = 'bottom';
    } else if (node.kind === 'home') {
      // Home wears its own mark, the animated network drawn in the page over
      // this spot (ui/graph/home-network.mjs), so the canvas leaves the place
      // empty: the lines still arrive here, and the mark stands over them.
    } else {
      ctx.beginPath();
      ctx.arc(spot.x, spot.y, Math.max(2.5, radius), 0, Math.PI * 2);
      ctx.fillStyle = fillFor(node);
      ctx.fill();
      // A ring in the page colour separates the dot from the line under it.
      ctx.beginPath();
      ctx.arc(spot.x, spot.y, Math.max(2.5, radius) + 2.5, 0, Math.PI * 2);
      ctx.strokeStyle = colors.background;
      ctx.lineWidth = 2.5;
      ctx.stroke();
      ctx.lineWidth = 1.2;
    }
    // A dot in a picked group wears a broken ring, wider than the ring a tap
    // leaves: several dots at once read as one group he is about to act on.
    if (picked?.has(node.id)) {
      // The picked dot carries a soft light of the accent colour before it
      // carries the ring: the group reads as one lit thing, and the light is
      // drawn from the dot's own spot, so it travels with a zoom, a move and a
      // dot in the hand.
      const reach = radius + (RING * 4.6);
      const glow = ctx.createRadialGradient(spot.x, spot.y, radius * 0.85, spot.x, spot.y, reach);
      glow.addColorStop(0, colors.accent);
      glow.addColorStop(0.55, colors.accent);
      glow.addColorStop(1, 'transparent');
      ctx.save();
      ctx.globalAlpha = 0.3 * levelAlpha('mark', levelOf(node.id)) * dimOf(node.id);
      ctx.beginPath();
      ctx.arc(spot.x, spot.y, reach, 0, Math.PI * 2);
      ctx.fillStyle = glow;
      ctx.fill();
      ctx.restore();
      ctx.beginPath();
      ctx.arc(spot.x, spot.y, radius + (RING * 1.9), 0, Math.PI * 2);
      ctx.strokeStyle = colors.accent;
      ctx.globalAlpha = 0.95 * levelAlpha('mark', levelOf(node.id));
      ctx.lineWidth = 2.2;
      ctx.setLineDash([4, 3]);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.globalAlpha = dimOf(node.id);
      ctx.lineWidth = 1.2;
    }
    if (node.kind === 'tag') {
      // A tag is the smallest mark on the picture, so it carries a ring of its
      // own colour: it reads as a label for the pages around it, not as a page.
      ctx.beginPath();
      ctx.arc(spot.x, spot.y, radius + 3.5, 0, Math.PI * 2);
      ctx.strokeStyle = fillFor(node);
      ctx.globalAlpha = 0.6 * levelAlpha('mark', levelOf(node.id));
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.globalAlpha = dimOf(node.id);
      ctx.lineWidth = 1.2;
    }
    if (node.kind === 'page' && node.chips?.length && !isCount(node)) {
      // A page wears its tags as a faint ring, split evenly between them: two
      // tags share the circle in halves, three in thirds, and so on. The dot
      // itself is the first tag's colour, the ring says the rest.
      drawChips(ctx, {
        x: spot.x,
        y: spot.y,
        radius: radius + CHIP_OFFSET,
        chips: node.chips,
        colors,
        alpha: levelAlpha('mark', levelOf(node.id)),
      });
      ctx.globalAlpha = dimOf(node.id);
    }
    // When the page is, on the page's own mark: the icons are part of the dot,
    // drawn from the same spot and the same radius, so they follow a zoom, a
    // move and a dot in the hand without a position of their own.
    const marks = markLayout(node.marks, radius, isCount(node), node.task);
    if (marks.length) {
      drawMarks(ctx, marks, spot.x, spot.y, fillFor(node),
        levelAlpha('mark', levelOf(node.id)) * dimOf(node.id));
    }
  }
  ctx.globalAlpha = 1;

  drawLabels(ctx, {
    nodes, positions, screen, shown, isCount, dotRadius, focusOf, levelOf, levelAlpha,
    labelSize, roomFor, fillFor, pileSet, selectedId, width, height, labelScale, colors,
    pileAlpha: PILE_ALPHA,
  });
  ctx.globalAlpha = 1;

  ctx.restore();
}
