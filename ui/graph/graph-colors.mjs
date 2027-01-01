// PIXIE ui/graph/graph-colors: the Theme tokens the graph paints with, read
// once per mount. Theme owns every colour, so the drawer never hardcodes one:
// the tag palette arrives through a probe element carrying data-tag-color, and
// the rest are plain custom properties on the document root. A token the page
// did not load reads as an empty string and the drawer falls back to the text
// colour, never to a colour of its own.
const TAG_TOKENS = ['neutral', 'accent', 'green', 'violet', 'amber', 'rose',
  'blue', 'teal', 'red', 'indigo', 'sky', 'cyan', 'mint', 'lime', 'orange',
  'sand', 'brown', 'pink'];
const NAMED = {
  text: '--pixie-text',
  muted: '--pixie-muted',
  accent: '--pixie-accent',
  background: '--pixie-bg',
  border: '--pixie-border',
  surface: '--pixie-surface-raised',
  line: '--pixie-graph-line',
  root: '--pixie-graph-root',
  child: '--pixie-graph-child',
  move: '--pixie-graph-move',
  isolate: '--pixie-graph-isolate',
  parent: '--pixie-graph-parent',
  labelSize: '--pixie-graph-label-size',
  family: '--pixie-font',
};

let probe = null;

export function readColors() {
  if (!probe) {
    probe = document.createElement('span');
    probe.hidden = true;
    document.body.append(probe);
  }
  const tokens = getComputedStyle(document.documentElement);
  const colors = {};
  for (const [key, name] of Object.entries(NAMED)) {
    colors[key] = tokens.getPropertyValue(name).trim();
  }
  colors.labelSize = Number.parseFloat(colors.labelSize) || 13;
  for (const token of TAG_TOKENS) {
    probe.dataset.tagColor = token;
    colors[token] = getComputedStyle(probe).getPropertyValue('--tag-color').trim() || colors.text;
  }
  return colors;
}
