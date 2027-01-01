// PIXIE features/graph/graph-radial: where every node stands. The picture is
// one page and what hangs from it, not a tree of dots: the page itself is the
// centre, the pages under it stand on one circle above it, the pages it hangs
// from stand below it on the same axis, and the tags keep their row at the top.
// A page that has children is drawn as a count circle, so the room a family
// needs is its circles at one size: every child stands on that one circle and
// the circle grows until the widest family fits at that spacing. Nothing is
// counted away and nothing is squeezed - a family of twenty gets a wider circle,
// not fewer circles.
const MIN_RADIUS = 168;
// The room one mark asks for on the circle: a count circle is a wide mark, a
// page with nothing under it is a point.
export const CIRCLE_PITCH = 132;
export const DOT_PITCH = 78;
// How far below the focus the page it hangs from stands.
const STEP_DOWN = 112;
// The half circle above the page: Home is the foot of the picture and everything
// under a page stands above it.
const FAN = Math.PI;

// Who hangs under whom, and which page the picture stands on: the tree edges of
// one view, read the same way by the layout and by the family it keeps.
function familyIndex(nodes, edges, rootId) {
  const known = new Set(nodes.map((node) => node.id));
  const kids = new Map();
  const parentOf = new Map();
  for (const edge of edges) {
    if (edge.kind !== 'root' && edge.kind !== 'parent') continue;
    if (!known.has(edge.from) || !known.has(edge.to)) continue;
    if (!kids.has(edge.from)) kids.set(edge.from, []);
    kids.get(edge.from).push(edge.to);
    parentOf.set(edge.to, edge.from);
  }
  const home = nodes.find((node) => node.kind === 'home');
  const root = rootId && known.has(rootId) ? rootId : (home?.id ?? null);
  return { kids, parentOf, root };
}

export function radialSlots(nodes, edges, { rootId = null, pitch = () => CIRCLE_PITCH } = {}) {
  const { kids, parentOf, root } = familyIndex(nodes, edges, rootId);
  const slots = new Map();
  if (!root) return slots;
  slots.set(root, { x: 0, y: 0 });
  const family = kids.get(root) ?? [];
  if (family.length) {
    // Each child asks for the room its own mark needs, and the circle is as big
    // as the whole family asks for: a family of points is a tight ring, a family
    // of count circles a wide one, and no two marks ever share ground.
    const wants = family.map((kid) => Math.max(1, pitch(kid)));
    const total = wants.reduce((sum, value) => sum + value, 0);
    const radius = Math.max(MIN_RADIUS, (total / FAN));
    let run = 0;
    family.forEach((kid, index) => {
      const angle = (-FAN / 2) + (((run + (wants[index] / 2)) / total) * FAN);
      run += wants[index];
      slots.set(kid, {
        x: Math.sin(angle) * radius,
        y: -(Math.cos(angle) * radius),
      });
    });
  }
  // The way back: the page this one hangs from, then that page's own parent, up
  // to Home. The path is drawn as plain dots under the focus, so the picture
  // always says where in the tree it is standing.
  let cursor = root;
  for (let step = 1; step < 24; step += 1) {
    const up = parentOf.get(cursor);
    if (!up || slots.has(up)) break;
    slots.set(up, { x: 0, y: step * STEP_DOWN });
    cursor = up;
  }
  return slots;
}

// The pages a view keeps on the card: the page it stands on, the pages under it,
// and the pages it hangs from. One level in each direction - what is deeper is
// read by entering the page, not by drawing it.
export function viewFamily(nodes, edges, rootId = null) {
  const { kids, parentOf, root } = familyIndex(nodes, edges, rootId);
  const here = new Set();
  if (!root) return here;
  here.add(root);
  for (const kid of kids.get(root) ?? []) here.add(kid);
  let cursor = root;
  for (let step = 0; step < 24; step += 1) {
    const up = parentOf.get(cursor);
    if (!up || here.has(up)) break;
    here.add(up);
    cursor = up;
  }
  return here;
}

// How many pages hang under each node: a page's own children, and a tag's pages.
// The count circle says this number, so it is read from the whole graph and not
// from what one view happens to show.
export function childCounts(nodes, edges) {
  const known = new Set(nodes.map((node) => node.id));
  const counts = new Map();
  const bump = (id) => counts.set(id, (counts.get(id) ?? 0) + 1);
  for (const edge of edges) {
    if (!known.has(edge.from) || !known.has(edge.to)) continue;
    if (edge.kind === 'root' || edge.kind === 'parent') bump(edge.from);
    else if (edge.kind === 'tag') bump(edge.to);
  }
  return counts;
}
