// PIXIE features/graph/graph-arrange: where every dot belongs: the radial circles and the tag row
// Where every dot belongs: the circles of the radial layout, the tag row above
// the pages those circles produce, and the place a filtered branch keeps
// together. It is one arrangement, worked out from the graph alone: it writes
// nothing on the picture except the places it is asked for.
import {
  CIRCLE_PITCH, DOT_PITCH, childCounts, radialSlots,
} from './graph-radial.mjs';
import { labelWidth } from './graph-names.mjs';
import { HOME_ID } from './graph-edges.mjs';

// The air two pages of one branch keep between their marks when a filter is on:
// they stand side by side, a mark's width apart (his note of 31 Dec), and never
// closer than their two names need, so no name is squeezed out of the clump (his
// note of 1 Jan).
const BRANCH_AIR = 10;
const NAME_AIR = 10;
// How much room an opened-out clump keeps between itself and any page outside it.
const BRANCH_CLEAR = 18;

export function arrangeSlots({
  nodes, edges, root, rootOf, visible, markBase, positions, tagRow, settle, box, pictureBox, setCountIds,
}) {
    // The circles are drawn from the Home of the view: a page made the root
    // stands where Home stands, and only the one level under it is laid out.
    const inView = nodes.filter(visible);
    const nodeById = new Map(nodes.map((node) => [node.id, node]));
    const ids = new Set(inView.map((node) => node.id));
    // The line the root hangs from is kept: the pages above it stand under it on
    // the card, so that line is what says where in the tree the view is standing.
    const viewEdges = edges.filter((edge) => ids.has(edge.from) && ids.has(edge.to));
    const laidOut = new Set(ids);
    // Every page that has pages under it wears its count, and the count is read
    // from the whole graph so a circle says what is inside it even when the view
    // shows one level.
    const counts = childCounts(nodes, edges);
    const countIds = new Set();
    // The marks are measured from these ids, so they are handed out the moment
    // they are known.
    setCountIds(countIds);
    for (const edge of viewEdges) {
      if (edge.kind !== 'root' && edge.kind !== 'parent') continue;
      if (edge.from !== root) continue;
      if ((counts.get(edge.to) ?? 0) > 0) countIds.add(edge.to);
    }
    const radial = radialSlots(inView, viewEdges, {
      rootId: root,
      pitch: (id) => ((counts.get(id) ?? 0) > 0 ? CIRCLE_PITCH : DOT_PITCH),
    });
    const slots = new Map(radial);
    // A filtered picture keeps the pages that hang from the same page together:
    // each branch's own directions are pulled in toward the one direction the
    // branch stands in, so a branch reads as one clump instead of its pages
    // being spread across the whole fan as if they were unrelated (his note of
    // 31 Dec). The order inside a branch never changes, and nothing moves off
    // the circle it was on.
    const branches = new Map();
    for (const node of inView) {
      if (!node.parentKey) continue;
      if (!branches.has(node.parentKey)) branches.set(node.parentKey, []);
      branches.get(node.parentKey).push(node.id);
    }
    const anchorSpot = slots.get(root);
    // A tag is not a page: it stands in the row above the card, and a clump is not
    // kept clear of it.
    const tagIds = new Set(nodes.filter((node) => node.kind === 'tag').map((node) => node.id));
    if (anchorSpot) {
      for (const members of branches.values()) {
        if (members.length < 2) continue;
        const places = [];
        let sumX = 0;
        let sumY = 0;
        for (const id of members) {
          const spot = slots.get(id);
          if (!spot) continue;
          const dx = spot.x - anchorSpot.x;
          const dy = spot.y - anchorSpot.y;
          const reach = Math.hypot(dx, dy) || 1;
          sumX += dx / reach;
          sumY += dy / reach;
          const node = nodeById.get(id);
          places.push({ id, reach, base: node ? markBase(node) : 10, name: node ? labelWidth(node) : 40 });
        }
        if (places.length < 2) continue;
        // The direction the branch stands in, and then its pages side by side
        // around it: one clump per parent, in the order the pages were already in,
        // so nothing of the branch is spread across the fan any more.
        const mean = Math.atan2(sumX, -sumY);
        // Where the clump would stand with a given spacing, the pages kept on their
        // own circles around the branch's one direction.
        const spread = (widen) => {
          const offsets = [];
          let run = 0;
          places.forEach((place, index) => {
            if (index > 0) {
              const before = places[index - 1];
              const marks = before.base + place.base + BRANCH_AIR;
              // Two marks keep their own air; two names keep theirs. The wider of
              // the two decides, so a clump of long names opens out instead of
              // hiding one of them behind its neighbour (his note of 1 Jan).
              const gap = widen ? Math.max(marks, ((before.name + place.name) / 2) + NAME_AIR) : marks;
              // The nearer of the two circles turns the angle: an angle that is wide
              // enough on the far circle is too narrow on the near one.
              run += gap / Math.max(80, Math.min(before.reach, place.reach));
            }
            offsets.push(run);
          });
          const half = (offsets[offsets.length - 1] ?? 0) / 2;
          return places.map((place, index) => {
            const turned = mean - half + offsets[index];
            return {
              id: place.id,
              base: place.base,
              x: anchorSpot.x + (Math.sin(turned) * place.reach),
              y: anchorSpot.y - (Math.cos(turned) * place.reach),
            };
          });
        };
        // Opening a clump out for its names must not put it on another page: a
        // tighter clump with a squeezed name reads better than two pages drawn as
        // one. So the wide spacing is taken only where it stays clear of everything
        // that is not in this clump.
        const inClump = new Set(members);
        const clear = (spots) => spots.every((spot) => {
          for (const [id, other] of slots) {
            if (inClump.has(id) || tagIds.has(id)) continue;
            if (Math.hypot(other.x - spot.x, other.y - spot.y) < spot.base + BRANCH_CLEAR) return false;
          }
          return true;
        });
        const wide = spread(true);
        const chosen = clear(wide) ? wide : spread(false);
        for (const spot of chosen) slots.set(spot.id, { x: spot.x, y: spot.y });
      }
    }
    // The pages of a filtered way in stand on the line from Home to the answer,
    // evenly between the two: they are placed after the circles, because the
    // line they stand on is the one the answer's own place makes.
    //
    // The foot of that line is Home in every view. It used to be read from the
    // view's own root, which is the same thing at Home and wrong the moment a
    // page is the Home of the view: the root and the answer are then the same
    // dot, so every page of the way in landed on the answer and its name was
    // printed over the icon (his note of 1 Jan: Notes has to be a dot on the
    // line, the way the unfiltered picture draws it).
    for (const node of inView) {
      if (!node.pathOf) continue;
      const from = slots.get(HOME_ID) ?? slots.get(rootOf() ?? HOME_ID);
      const to = slots.get(node.pathOf);
      if (!from || !to) continue;
      const t = node.pathT ?? 0.5;
      slots.set(node.id, { x: from.x + ((to.x - from.x) * t), y: from.y + ((to.y - from.y) * t) });
    }
    // The row is measured from the places the pages are taking, not from where
    // they still are: a transition keeps the old places for a moment, and a row
    // hung from those would drop with them. The tags are in the map so the row
    // is built for them, but only the pages are measured.
    const rowBase = new Map(slots);
    for (const node of nodes) {
      if (node.kind === 'tag' && positions.has(node.id)) rowBase.set(node.id, positions.get(node.id));
    }
    // A tag stands in the row only while a dot on the card carries it (note 45).
    // Home is the one place that rule bends: it is where he taps a tag to see
    // the pages that carry it (note 59), and the pages are folded into their
    // parent's count circle there, so the row would be empty and there would be
    // nothing to tap. So at Home the row is every tag; inside a family it is the
    // tags its dots actually carry.
    const carried = new Set();
    for (const edge of edges) {
      if (edge.kind === 'tag' && slots.has(edge.from)) carried.add(edge.to);
    }
    if (!root || root === HOME_ID) {
      for (const node of nodes) if (node.kind === 'tag') carried.add(node.id);
    }
    const rowNodes = inView.filter((node) => node.kind !== 'tag' || carried.has(node.id));
    for (const [id, slot] of tagRow(rowNodes, rowBase, root ?? HOME_ID) ?? []) {
      slots.set(id, slot);
    }
    // A child the family's own arc could not hold has no place on the card: it
    // is counted on the parent's dot instead of being drawn where it used to
    // stand. This runs once the row has its places too, so a tag is never
    // mistaken for a page the arcs could not hold.
    for (const node of nodes) {
      if (visible(node) && !slots.has(node.id)) laidOut.delete(node.id);
    }
    if (settle) {
      for (const [id, slot] of slots) {
        const spot = positions.get(id);
        if (!spot) continue;
        spot.x = slot.x;
        spot.y = slot.y;
        spot.vx = 0;
        spot.vy = 0;
      }
    }
    return {
      slots, counts, countIds, laidOut, bounds: pictureBox(),
    };
  }
