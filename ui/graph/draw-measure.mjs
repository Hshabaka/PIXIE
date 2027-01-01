// PIXIE ui/graph/draw-measure: how big a dot and its name are drawn - the dot
// by what it is and how many lines reach it, the name by the room the nearest
// dot leaves it, and both by where the zoom is centred. Every size the picture
// paints with is worked out here once a frame, so the drawing itself only asks.
export function createMeasure({
  nodes, edges, positions, view, highlight, focus, width, height,
  pressedId, dropTarget, dropGrow, countIds, pile,
  byId, screen, shown, levelOf, levelAlpha, sizes,
}) {
  // A page of a filtered way in is a signpost on the line: its dot is faint, its
  // name is not (his note of 30 Dec).
  const isPath = (id) => Boolean(byId.get(id)?.pathOf);
  const pileSet = new Set(pile ?? []);
  const dimOf = (id) => {
    if (pileSet.has(id)) return sizes.PILE_ALPHA;
    if (highlight) return levelAlpha('dot', levelOf(id));
    return isPath(id) ? sizes.CONTEXT_DOT : 1;
  };
  const degree = new Map();
  for (const edge of edges) {
    degree.set(edge.from, (degree.get(edge.from) ?? 0) + 1);
    degree.set(edge.to, (degree.get(edge.to) ?? 0) + 1);
  }
  // Home and the first parents under it are the shape of the picture: they are
  // drawn larger than every point below them, and their names larger with them.
  // A dot keeps its designed size at the scale the picture was framed at and
  // follows the zoom from there, a little more tightly than the names do, so a
  // picture pulled back stays a picture and not a field of discs.
  // A dot follows the zoom the way Ultima's do: it grows with the picture only
  // up to 1.5x and then stays that size on the screen.
  const dotScale = Math.min(sizes.DOT_ZOOM_CAP, Math.max(0.1, view.k));
  // The zoom focus: a dot near the point the fingers are zooming on grows more
  // than one far away, and one far away shrinks a little, so pushing in lands on
  // what the reader is looking at. It is 0 at the whole-graph size, so letting go
  // of the zoom puts the picture back exactly as it was.
  const focusAmount = focus?.amount ?? 0;
  const focusReach = Math.max(140, Math.min(width, height) * 0.55);
  const focusOf = (x, y) => {
    if (!focusAmount) return 1;
    const distance = Math.hypot(x - focus.x, y - focus.y);
    const weight = 1 / (1 + ((distance / focusReach) ** 2));
    return 1 + (focusAmount * ((0.3 * weight) - (0.15 * (1 - weight))));
  };
  const isCount = (node) => Boolean(countIds?.has(node.id));
  const dotRadius = (node) => dotScale
    * (isCount(node)
      ? sizes.COUNT_RADIUS
      : node.kind === 'tag'
        ? sizes.DOT_TAG
        : node.depth === 0
          ? sizes.DOT_HOME
          : sizes.DOT_PAGE + Math.min(sizes.DOT_GROWTH, Math.sqrt(degree.get(node.id) ?? 0) * sizes.DOT_GROWTH_SCALE))
    * (node.id === pressedId ? sizes.PRESS_GROW : 1)
    // The page a drop would land on grows where it stands, eased in by the frame
    // so it swells rather than jumps.
    * (node.id === dropTarget ? 1 + ((sizes.DROP_GROW - 1) * dropGrow) : 1)
    + (node.id === dropTarget ? sizes.DROP_ADD * dropGrow : 0);
  // One size for every name, as in Ultima: eleven pixels at the framed size, smaller as
  // the picture is pulled back, never larger than that.
  const labelCurve = Math.min(1, Math.max(0.1, view.k) / sizes.DOT_ZOOM_CAP);
  const labelSize = (node, spot) => sizes.LABEL_SIZE * labelCurve * focusOf(spot.x, spot.y);
  // How much room a name has: the distance to the nearest other dot on the
  // card. A wide family packs its dots closer than a name is wide, so the name
  // is drawn smaller there instead of over its neighbour's: the picture stays
  // readable when a parent has twenty children, and a normal family, whose
  // dots are far apart, keeps the full size.
  const nearestRoom = new Map();
  {
    const points = [];
    for (const node of nodes) {
      if (!shown(node.id)) continue;
      const spot = screen(positions.get(node.id));
      points.push({ id: node.id, x: spot.x, y: spot.y });
    }
    for (const point of points) {
      let nearest = Infinity;
      for (const other of points) {
        if (other.id === point.id) continue;
        const dx = other.x - point.x;
        const dy = other.y - point.y;
        const gap = Math.sqrt((dx * dx) + (dy * dy));
        if (gap < nearest) nearest = gap;
      }
      nearestRoom.set(point.id, nearest);
    }
  }
  const MIN_LABEL_SIZE = 7;
  const roomFor = (node, spot, natural, widthAtNatural) => {
    const room = nearestRoom.get(node.id);
    if (!Number.isFinite(room) || room <= 0) return natural;
    const wanted = Math.min(natural, (natural * Math.max(8, room - 6)) / Math.max(1, widthAtNatural));
    return Math.max(MIN_LABEL_SIZE, wanted);
  };
  return { focusOf, isCount, dotRadius, labelSize, roomFor, dimOf, pileSet };
}
