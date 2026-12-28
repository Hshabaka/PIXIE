// PIXIE ui/graph: the Home graph canvas. Edges are drawn once in an
// SVG layer the size of the whole picture; nodes are real buttons
// placed in pixels, each with the width the layout reserved for it,
// so labels never share a slot. A picture still wider than its card
// after the layout narrows its labels is scaled once to the card, so
// no node ever sits past the card edge. Rendering only: the model
// and the layout arrive as data, and a node tap reports that node.
import { fitScale } from '../../features/graph/graph-layout.mjs';
import { createGraphNode } from './graph-node.mjs';

const SVG_NS = 'http://www.w3.org/2000/svg';

// A gentle curve between two nodes: control points sit above the
// lower end, so a parent-to-child line leaves its parent downward.
function curvePath(from, to) {
  const dx = Math.abs(to.x - from.x);
  const bend = Math.min(22, Math.max(6, dx * 0.35));
  const up = from.y < to.y ? from : to;
  const down = from.y < to.y ? to : from;
  return `M ${from.x} ${from.y} C ${up.x} ${up.y + bend}, ${down.x} ${down.y - bend}, ${to.x} ${to.y}`;
}

function edgeLayer(edges, byId, width, height) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.classList.add('graph-edges');
  svg.setAttribute('width', String(Math.ceil(width)));
  svg.setAttribute('height', String(Math.ceil(height)));
  svg.setAttribute('viewBox', `0 0 ${Math.ceil(width)} ${Math.ceil(height)}`);
  svg.setAttribute('aria-hidden', 'true');
  for (const edge of edges) {
    const from = byId.get(edge.from);
    const to = byId.get(edge.to);
    if (!from || !to) continue;
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', curvePath(from, to));
    path.classList.add('graph-edge');
    if (edge.kind === 'parent') path.classList.add('graph-edge-parent');
    else if (edge.kind === 'tag') path.classList.add('graph-edge-tag');
    else path.classList.add('graph-edge-reference');
    svg.append(path);
  }
  return svg;
}

// The bar thickness this browser actually draws, measured rather than assumed:
// a platform with overlay scrollbars reserves nothing, and a host that sized
// for a bar it never shows would leave a gap.
function scrollbarThickness(container) {
  const probe = document.createElement('div');
  probe.className = 'graph-scroll-probe';
  container.append(probe);
  const size = {
    height: Math.max(0, probe.offsetHeight - probe.clientHeight),
    width: Math.max(0, probe.offsetWidth - probe.clientWidth),
  };
  probe.remove();
  return size;
}

// The node the strip should open on: the selection, else the topmost root page.
function focusSpot(positions, selectedId) {
  return positions.find((spot) => spot.id === selectedId)
    ?? positions
      .filter((spot) => spot.kind === 'page')
      .sort((a, b) => a.y - b.y || a.x - b.x)[0]
    ?? positions[0]
    ?? null;
}

// Centre the strip on the node the user is looking at, once per picture.
// Decided from the picture width this render already knows, never from a
// scrollWidth that still holds the previous picture's geometry. Returns
// whether the strip was actually settled, so a call made before layout is not
// recorded as done.
function centreOn(container, positions, selectedId, scale, pictureWidth) {
  const clientWidth = container.clientWidth || 0;
  if (!(clientWidth > 0)) return false;
  if (pictureWidth <= clientWidth + 1) {
    container.scrollLeft = 0;
    return true;
  }
  const focus = focusSpot(positions, selectedId);
  if (!focus) return false;
  const half = (focus.w * scale) / 2;
  const left = (focus.x * scale) - half;
  // Already on screen: leave the strip at its start so nothing is clipped.
  if (left >= 0 && (left + (focus.w * scale)) <= clientWidth) {
    container.scrollLeft = 0;
    return true;
  }
  const furthest = Math.max(0, pictureWidth - clientWidth);
  container.scrollLeft = Math.min(furthest, Math.max(0, (focus.x * scale) - (clientWidth / 2)));
  return true;
}

export function renderGraph(container, {
  graph, layout, selectedId, onOpen,
}) {
  const nodes = graph?.nodes ?? [];
  const positions = layout?.positions ?? [];
  const byId = new Map(positions.map((spot) => [spot.id, spot]));
  const hostWidth = container.clientWidth || 0;
  const signature = JSON.stringify([nodes, graph?.edges, positions, selectedId, hostWidth]);
  if (container.dataset.signature === signature) return;
  container.dataset.signature = signature;
  if (!nodes.length) {
    const empty = document.createElement('p');
    empty.className = 'outline-empty';
    empty.textContent = 'No pages yet.';
    container.replaceChildren(empty);
    return;
  }
  const width = Math.max(1, layout?.width ?? 0);
  const height = Math.max(1, layout?.height ?? 0);
  const canvas = document.createElement('div');
  canvas.className = 'graph-canvas';
  const scale = fitScale(width, hostWidth);
  canvas.style.setProperty('--graph-w', `${Math.ceil(width)}px`);
  canvas.style.setProperty('--graph-h', `${Math.ceil(height)}px`);
  container.style.height = `${Math.ceil(height * scale)}px`;
  // A vertical scrollbar that arrives with the new height narrows the
  // card, so fit once more against the width that is actually left.
  const settled = container.clientWidth || 0;
  const finalScale = scale < 1 && settled > 0 ? fitScale(width, settled) : scale;
  canvas.style.setProperty('--graph-scale', String(finalScale));
  // The host is sized for the scrollbar it is about to show: a picture that
  // scrolls sideways spends one bar's thickness of height, and without that
  // allowance the shorter box pulls in a second, vertical bar and narrows the
  // card under the picture it just sized.
  const bar = scrollbarThickness(container);
  const scrollsSideways = (width * finalScale) > (container.clientWidth || 0) + 1;
  container.style.height = `${Math.ceil((height * finalScale) + (scrollsSideways ? bar.height : 0))}px`;
  canvas.append(edgeLayer(graph?.edges ?? [], byId, width, height));
  for (const node of nodes) {
    const spot = byId.get(node.id);
    if (!spot) continue;
    canvas.append(createGraphNode(node, {
      selected: node.id === selectedId || node.pageId === selectedId,
      x: spot.x,
      y: spot.y,
      width: spot.w,
      onOpen,
    }));
  }
  container.replaceChildren(canvas);
  // A sideways strip opens on the selected node, or on the topmost root page,
  // instead of at x=0 where the first column of children sits.
  const centreKey = `${nodes.map((node) => node.id).join(',')}|${selectedId ?? ''}`;
  if (container.dataset.centreKey !== centreKey) {
    const pictureWidth = width * finalScale;
    // Two frames: the first lands after the picture is laid out, the second
    // after the strip has a scrollable width to set.
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (centreOn(container, positions, selectedId, finalScale, pictureWidth)) {
        container.dataset.centreKey = centreKey;
      }
    }));
  }
}
