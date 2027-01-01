// PIXIE features/graph/graph-highlight: what one dropped dot keeps bright.
// The three drop targets are a view, never an edit. Isolate is the one he
// defined: from the dropped dot, the path of lines up through its parents to
// Home, plus every child that came out under it. Parent keeps only the path up,
// Child only the tree below. A kept page also keeps the tags it carries.
// What is kept comes back in two rings - `direct` is the dot and what one line
// away from it, the rest of `keys` is the second ring - and everything outside
// both is the third level, which stays on screen and fades.
import { indexGraph } from './graph-index.mjs';
import { TAG_PREFIX } from './graph-edges.mjs';

const HIGHLIGHT_MODES = Object.freeze(['parent', 'child', 'isolate']);

function chainInto(keep, parentOf, id) {
  let cursor = id;
  let guard = 0;
  while (cursor != null && guard < 10000) {
    keep.add(cursor);
    cursor = parentOf.get(cursor) ?? null;
    guard += 1;
  }
}

function subtreeInto(keep, childrenOf, id) {
  const stack = [id];
  const seen = new Set();
  while (stack.length) {
    const current = stack.pop();
    if (seen.has(current)) continue;
    seen.add(current);
    keep.add(current);
    for (const child of childrenOf.get(current) ?? []) stack.push(child);
  }
}

function keepTags(keep, edges) {
  for (const edge of edges) {
    if (edge.kind === 'tag' && keep.has(edge.from)) keep.add(edge.to);
  }
}

export function highlightSet(nodes, edges, key, mode) {
  if (!key || !HIGHLIGHT_MODES.includes(mode)) return null;
  if (!nodes.some((node) => node.id === key)) return null;
  const { parentOf, childrenOf } = indexGraph(edges);
  const keep = new Set();
  // A tag can be the dropped dot too: it keeps every page carrying it, and
  // those pages keep their own chains.
  if (key.startsWith(TAG_PREFIX)) {
    keep.add(key);
    const members = edges.filter((edge) => edge.kind === 'tag' && edge.to === key)
      .map((edge) => edge.from);
    for (const pageId of members) {
      chainInto(keep, parentOf, pageId);
      subtreeInto(keep, childrenOf, pageId);
    }
    return finish(nodes, edges, key, mode, keep);
  }
  if (mode === 'parent') {
    chainInto(keep, parentOf, key);
  } else if (mode === 'child') {
    subtreeInto(keep, childrenOf, key);
  } else {
    chainInto(keep, parentOf, key);
    subtreeInto(keep, childrenOf, key);
  }
  keepTags(keep, edges);
  return finish(nodes, edges, key, mode, keep);
}

function finish(nodes, edges, key, mode, keep) {
  const kept = nodes.filter((node) => keep.has(node.id)).map((node) => node.id);
  // The isolation has two rings and everything else. The first ring is the
  // chosen dot and every dot one line away from it, with those lines; the second
  // is the rest of what the isolation keeps - the parents above and the children
  // below that are further than one line out. The drawer paints the two rings and
  // the outside from one table, so a selection never looks brighter or dimmer
  // than another.
  const direct = new Set([key]);
  const directEdges = new Set();
  const keptEdges = [];
  edges.forEach((edge, position) => {
    if (!keep.has(edge.from) || !keep.has(edge.to)) return;
    keptEdges.push(position);
    if (edge.from === key || edge.to === key) {
      directEdges.add(position);
      direct.add(edge.from);
      direct.add(edge.to);
    }
  });
  return {
    seed: key,
    mode,
    keys: kept,
    edges: keptEdges,
    direct: [...direct],
    directEdges: [...directEdges],
  };
}
