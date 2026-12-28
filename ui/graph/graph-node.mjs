// PIXIE ui/graph: one graph node. A page node is its tag-colored
// dot and its title; a tag node is a smaller dot and "# Name". The
// dot color is the model's tag token, never a visual constant, so
// Theme stays the only place colors live. A selected node carries a
// ring, which is how the mockup marks the node the add button uses.
export function createGraphNode(node, { selected, x, y, width, onOpen }) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'graph-node';
  button.dataset.nodeId = node.id;
  button.dataset.kind = node.kind;
  button.dataset.color = node.colorToken;
  button.dataset.selected = selected ? 'true' : 'false';
  button.style.setProperty('--graph-x', `${Math.round(x)}px`);
  button.style.setProperty('--graph-y', `${Math.round(y)}px`);
  button.style.setProperty('--graph-w', `${Math.round(width)}px`);
  const dot = document.createElement('span');
  dot.className = 'graph-dot';
  const label = document.createElement('span');
  label.className = 'graph-label';
  label.textContent = node.title;
  button.append(dot, label);
  button.setAttribute('aria-label',
    node.kind === 'tag' ? `Tag ${node.title}` : `Open ${node.title}`);
  button.addEventListener('click', () => onOpen(node));
  return button;
}
