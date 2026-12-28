// PIXIE ui/graph: the Home graph canvas. Edges are drawn once in an
// SVG layer the size of the whole picture; nodes are real buttons
// placed in pixels, each with the width the layout reserved for it,
// so labels never share a slot. A picture wider than the card scrolls
// sideways instead of shrinking the text. Rendering only: the model
// and the layout arrive as data, and a node tap reports that node.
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

export function renderGraph(container, {
  graph, layout, selectedId, onOpen,
}) {
  const nodes = graph?.nodes ?? [];
  const positions = layout?.positions ?? [];
  const byId = new Map(positions.map((spot) => [spot.id, spot]));
  const signature = JSON.stringify([nodes, graph?.edges, positions, selectedId]);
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
  canvas.style.setProperty('--graph-w', `${Math.ceil(width)}px`);
  canvas.style.setProperty('--graph-h', `${Math.ceil(height)}px`);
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
}
