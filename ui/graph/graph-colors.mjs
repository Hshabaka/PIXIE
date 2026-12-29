// PIXIE ui/graph/graph-colors: the Theme tokens the graph paints with, read
// once per mount. Theme owns every colour, so the drawer never hardcodes one:
// the tag palette arrives through a probe element carrying data-tag-color, and
// the rest are plain custom properties on the document root.
const TOKENS = ['green', 'purple', 'pink', 'amber', 'rose', 'blue', 'teal', 'red', 'neutral'];
let probe = null;

export function readColors() {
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
