// PIXIE ui/outline/tree-lines: the lines of a tree, drawn as Ultima draws them
// The lines of a tree, drawn the way Ultima draws them: one SVG layer under the
// rows, a smooth curve out of each parent's dot down and across into its
// children, a thin spine joining the children of one parent, and a spine down
// the top-level rows when a list has more than one. The shape is his other
// app's, pulled across at his word (his note of 1 Jan): a quarter turn whose
// radius grows with the gap it has to cross, so a shallow gap turns tightly and
// a deep one swings wide, and the line always meets the middle of both dots.
//
// Everything is measured from the dots themselves, never from the rows: a row's
// height, padding or depth can change without the line leaving the dot.
const NS = 'http://www.w3.org/2000/svg';

function centreOf(element, origin) {
  const rect = element.getBoundingClientRect();
  return {
    x: rect.left + rect.width / 2 - origin.left,
    y: rect.top + rect.height / 2 - origin.top,
  };
}

// The colour a line wears: the colour its parent's dot is painted, so a branch
// carries its family's colour and an untagged branch keeps the plain grey.
function colourOf(dot) {
  const painted = getComputedStyle(dot).backgroundColor;
  return painted && painted !== 'rgba(0, 0, 0, 0)' ? painted : 'rgba(150, 165, 205, 0.55)';
}

// One path of the layer. Its class is set by the caller with classList, so the
// stylesheet rule and the code that wears it can be traced to each other.
function line(d, colour) {
  const path = document.createElementNS(NS, 'path');
  path.setAttribute('d', d);
  path.setAttribute('stroke', colour);
  return path;
}

// One parent's line: down out of its dot, round the corner, and across into the
// first child's dot; then a spine down to the last child so the branch reads as
// one piece. `b` and `z` are the first and last child's dots.
function elbowOf(a, b, z, colour) {
  const start = { x: a.x, y: a.y + 3.4 };
  const dir = Math.sign(b.x - a.x) || 1;
  const r = Math.max(0, Math.min(13, Math.abs(b.x - a.x) * 0.59, (b.y - start.y) * 0.63));
  const d = `M${a.x} ${start.y}V${b.y - r}`
    + `C${a.x} ${b.y - r * 0.39} ${a.x + dir * r * 0.46} ${b.y} ${a.x + dir * r} ${b.y}`
    + `H${b.x}`;
  const elbow = line(d, colour);
  elbow.classList.add('tree-line-elbow');
  const pieces = [elbow];
  if (b.y !== z.y) {
    const spine = line(`M${b.x} ${b.y}V${z.y}`, colour);
    spine.classList.add('tree-line-spine');
    pieces.push(spine);
  }
  return pieces;
}

// Draw the lines for one list. `rows` gives every row in the order they are
// read, `dotOf` finds a row's dot, `childrenOf` gives the rows hanging directly
// under one row, and `roots` (when given) the rows the spine runs between.
export function paintTreeLines(wrap, spec, attempt = 0) {
  const { rows, dotOf, childrenOf, roots = null } = spec;
  wrap.querySelector(':scope > svg.tree-lines')?.remove();
  const all = rows();
  const shown = all.filter((row) => row.getClientRects().length > 0);
  // A list is often built before the card it lives in is on the page: nothing
  // measures as anything yet, so the lines wait a few frames for it rather than
  // leaving the tree bare.
  if (!shown.length) {
    if (attempt < 4) requestAnimationFrame(() => paintTreeLines(wrap, spec, attempt + 1));
    return;
  }
  const svg = document.createElementNS(NS, 'svg');
  svg.classList.add('tree-lines');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('width', String(Math.max(wrap.scrollWidth, 1)));
  svg.setAttribute('height', String(Math.max(wrap.scrollHeight, 1)));
  wrap.prepend(svg);
  // Measured once the layer is in place: its own box is the origin, so a
  // scrolled list, a padded one and a bordered one all measure the same way.
  const origin = svg.getBoundingClientRect();
  if (!origin.height) {
    // Laid out but not on screen yet: one more try on the next frame, when the
    // card it lives in has its size.
    if (attempt < 4) requestAnimationFrame(() => paintTreeLines(wrap, spec, attempt + 1));
    return;
  }
  if (roots) {
    const top = roots().filter((row) => row.getClientRects().length > 0);
    if (top.length > 1) {
      const first = centreOf(dotOf(top[0]), origin);
      const last = centreOf(dotOf(top[top.length - 1]), origin);
      if (first.y !== last.y) {
        const trunk = line(`M${first.x} ${first.y}V${last.y}`, colourOf(dotOf(top[0])));
        trunk.classList.add('tree-line-root');
        svg.append(trunk);
      }
    }
  }
  for (const row of shown) {
    const kids = childrenOf(row).filter((child) => child.getClientRects().length > 0);
    const dot = dotOf(row);
    if (!kids.length || !dot) continue;
    const first = kids[0];
    const last = kids[kids.length - 1];
    const a = centreOf(dot, origin);
    const b = centreOf(dotOf(first), origin);
    const z = centreOf(dotOf(last), origin);
    for (const piece of elbowOf(a, b, z, colourOf(dot))) svg.append(piece);
  }
}
