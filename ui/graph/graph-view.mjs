// PIXIE ui/graph: Home's live graph. The model and the edge kinds arrive as
// data; this file owns the canvas element, the Theme colours the drawing uses,
// and the mount lifecycle. A tap reports the node it landed on; a new picture
// (different pages) remounts, the same picture keeps its motion.
import { mountGraph } from './graph-canvas.mjs';

const TOKENS = ['green', 'purple', 'pink', 'amber', 'rose', 'blue', 'teal', 'red', 'neutral'];
let controller = null;
let mountedKey = '';
let lastSelected = '';
let probe = null;

// Theme owns every colour: read the tag tokens once per mount through a probe
// element carrying data-tag-color, never by hardcoding a value here.
function readColors() {
  if (!probe) {
    probe = document.createElement('span');
    probe.hidden = true;
    document.body.append(probe);
  }
  const tokens = getComputedStyle(document.documentElement);
  const colors = {
    node: tokens.getPropertyValue('--pixie-muted').trim(),
    text: tokens.getPropertyValue('--pixie-text').trim(),
    accent: tokens.getPropertyValue('--pixie-accent').trim(),
    edge: tokens.getPropertyValue('--pixie-border').trim(),
    'edge-parent': tokens.getPropertyValue('--pixie-border').trim(),
    'edge-tag': tokens.getPropertyValue('--pixie-border').trim(),
    'edge-reference': tokens.getPropertyValue('--pixie-border').trim(),
    labelSize: Number.parseFloat(tokens.getPropertyValue('--pixie-graph-label-size')),
    background: tokens.getPropertyValue('--pixie-bg').trim(),
    labelFamily: tokens.getPropertyValue('--pixie-font').trim(),
  };
  for (const token of TOKENS) {
    probe.dataset.tagColor = token;
    colors[token] = getComputedStyle(probe).getPropertyValue('--tag-color').trim() || colors.node;
  }
  return colors;
}

function canvasFor(container) {
  const existing = container.querySelector('canvas.graph-surface');
  if (existing) return existing;
  const canvas = document.createElement('canvas');
  canvas.className = 'graph-surface';
  canvas.tabIndex = 0;
  // The canvas takes the arrow keys and Enter itself, so it reads as a widget
  // that handles its own keyboard rather than as a picture of one.
  canvas.setAttribute('role', 'application');
  container.replaceChildren(canvas);
  return canvas;
}

export function renderGraph(container, {
  graph, selectedId, onOpen = () => {}, onSelect = () => {},
}) {
  const nodes = graph?.nodes ?? [];
  const edges = graph?.edges ?? [];
  const key = nodes.map((node) => node.id).join(',') + `|${edges.length}`;
  const canvas = canvasFor(container);
  if (!nodes.length) {
    controller?.destroy();
    controller = null;
    mountedKey = '';
    container.replaceChildren();
    const empty = document.createElement('p');
    empty.className = 'outline-empty';
    empty.textContent = 'No pages yet.';
    container.append(empty);
    return null;
  }
  if (!controller || key !== mountedKey) {
    controller?.destroy();
    canvas.replaceWith(canvas.cloneNode(false));
    const fresh = canvasFor(container);
    controller = mountGraph(fresh, {
      nodes,
      edges,
      colors: readColors(),
      live: document.getElementById('graph-live'),
      reducedMotion: () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false,
      onOpen: (id) => {
        const node = nodes.find((item) => item.id === id);
        if (node) onOpen(node);
      },
      onSelect,
    });
    mountedKey = key;
    fresh.dataset.signature = key;
    // Read-only view of what is drawn, for tests and for anything that needs
    // to know where a dot is without reaching into the physics.
    fresh.graphSnapshot = () => controller.snapshot();
    fresh.graphIsolate = (seedId) => controller.isolate(seedId);
  }
  // Only a changed selection is pushed in: selecting the same node again would
  // re-announce it to the live region on every render of the Home screen.
  if (selectedId && selectedId !== lastSelected) controller.select(selectedId);
  lastSelected = selectedId ?? '';
  return controller;
}

export function graphSnapshot() {
  return controller?.snapshot() ?? null;
}

export function isolateGraph(seedId) {
  controller?.isolate(seedId);
}
