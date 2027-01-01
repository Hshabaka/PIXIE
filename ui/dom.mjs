// PIXIE ui/dom: the two node builders the whole interface is made with.
//
// One way to make an element, one way to make an SVG node, so a builder never
// has to be rewritten beside the place that uses it. Both take the same three
// things - the tag, the text (or nothing), and the class - and neither sets
// anything the caller can set itself.
const SVG_NS = 'http://www.w3.org/2000/svg';

export function el(tag, text, cls) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
}

export function svgNode(name, attrs = {}, text) {
  const node = document.createElementNS(SVG_NS, name);
  for (const key of Object.keys(attrs)) node.setAttribute(key, attrs[key]);
  if (text !== undefined) node.textContent = text;
  return node;
}
