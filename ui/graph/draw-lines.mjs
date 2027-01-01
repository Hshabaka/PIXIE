// PIXIE ui/graph/draw-lines: one style per line kind
// One style per line kind, in one place: the kind decides the stroke, not the
// shape the picture happens to be in. Home to a first parent is clear, a parent
// down to a child fainter, a page to a tag dashed in the tag's own colour, and a
// reference dotted so it never reads as a tag line.
// The dashes each kind of line wears, and the weights, in screen pixels. His
// note of 30 Dec: the parent and child lines are a soft light grey, not thick -
// the tree is the picture's scaffolding, not its subject - so both step down
// from Ultima's 2.6 to a hairline pair.
const TAG_DASH = 5;
const ROOT_WIDTH = 1.2;
const PARENT_WIDTH = 1.0;
const TAG_WIDTH = 1.1;
// A tag line and a reference line are the faintest lines on the picture: they
// are the page's own notes, not the tree.
const TAG_ALPHA = 0.4;
const PARENT_ALPHA = 0.3;
const ROOT_ALPHA = 0.55;
// A filtered picture draws the way Home reaches each answer as a path: the line
// to it is the softest grey the picture has (his note of 30 Dec).
const CONTEXT_LINE = 0.26;

// One style per line kind, in one place: the kind decides the stroke, not the
// shape the picture happens to be in.
function lineStyle(ctx, edge, byId, colors, alpha, grow = 0) {
  ctx.beginPath();
  ctx.lineWidth = (edge.kind === 'tag'
    ? TAG_WIDTH
    : edge.kind === 'root' ? ROOT_WIDTH : PARENT_WIDTH) + grow;
  if (edge.context) {
    // The way to a filtered answer: the softest grey the picture has.
    ctx.strokeStyle = colors.line;
    ctx.globalAlpha = alpha * CONTEXT_LINE;
    ctx.setLineDash([]);
    return;
  }
  if (edge.kind === 'tag') {
    ctx.strokeStyle = (colors[byId.get(edge.to)?.colorToken] ?? colors.line);
    ctx.globalAlpha = alpha * TAG_ALPHA;
    ctx.setLineDash([TAG_DASH, TAG_DASH]);
  } else if (edge.kind === 'root') {
    ctx.strokeStyle = colors.root || colors.parent || colors.line;
    ctx.globalAlpha = alpha * ROOT_ALPHA;
    ctx.setLineDash([]);
  } else {
    ctx.strokeStyle = colors.line;
    ctx.globalAlpha = alpha * PARENT_ALPHA;
    ctx.setLineDash([]);
  }
}

export { lineStyle };
