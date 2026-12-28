// PIXIE ui/home/network-glyph: Ultima's Home glyph, rebuilt as an SVG whose
// dots and lines are placed by features/home/glyph-geometry. The motion is
// driven here and nowhere else, it runs only while the glyph is on screen, and
// reduced motion gets one still frame. The button around it carries the name,
// so the drawing itself is decoration for a screen reader.
import { edgeWeight, glyphEdges, glyphPoints } from '../../features/home/glyph-geometry.mjs';

const SVG_NS = 'http://www.w3.org/2000/svg';
const TICK_MS = 30;
const BEAT_S = 0.62;

function element(name, attrs) {
  const node = document.createElementNS(SVG_NS, name);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
  return node;
}

// Ultima's glyph always draws the same five destinations and a Home point,
// whatever the app happens to hold: the icon is a mark, not a chart of the
// data, so the count is fixed here rather than read from the page list.
export const GLYPH_DESTINATIONS = 5;

export function mountGlyph(host, { count = GLYPH_DESTINATIONS, reducedMotion = () => false } = {}) {
  const svg = element('svg', { viewBox: '0 0 32 32', 'aria-hidden': 'true' });
  svg.classList.add('geo-home');
  svg.classList.add('geo-network');
  const lineLayer = svg.appendChild(element('g', {}));
  lineLayer.classList.add('geo-network-edges');
  const dotLayer = svg.appendChild(element('g', {}));
  dotLayer.classList.add('geo-network-nodes');
  const dots = [];
  for (let index = 0; index <= count; index += 1) {
    const dot = dotLayer.appendChild(element('circle', {}));
    dot.classList.add('geo-network-node');
    // Two shades, the way Ultima alternates its dots: the Home point sits in
    // the accent and the destinations take the quieter tone.
    if (index === count) dot.classList.add('geo-network-home');
    else dot.classList.add('geo-network-far');
    dots.push(dot);
  }
  host.replaceChildren(svg);

  let raf = 0;
  let last = 0;
  let started = 0;
  let beat = 0;
  let nextBeat = 0;

  function draw(seconds) {
    const points = glyphPoints(count, seconds);
    const edges = glyphEdges(points, beat);
    lineLayer.replaceChildren(...edges.map((pair) => {
      const weight = edgeWeight(points, pair);
      const line = element('line', {
        x1: points[pair.a].x,
        y1: points[pair.a].y,
        x2: points[pair.b].x,
        y2: points[pair.b].y,
        'stroke-width': weight.width,
        opacity: weight.opacity,
      });
      line.classList.add('geo-network-edge');
      return line;
    }));
    points.forEach((point, index) => {
      const dot = dots[index];
      dot.setAttribute('cx', point.x);
      dot.setAttribute('cy', point.y);
      dot.setAttribute('r', point.size);
    });
    return points;
  }

  function tick(now) {
    raf = 0;
    if (document.hidden || !host.isConnected) return;
    if (now - last >= TICK_MS) {
      last = now;
      const seconds = (now - started) / 1000;
      if (seconds >= nextBeat) {
        beat += 1;
        nextBeat = seconds + BEAT_S + (Math.random() * 0.45);
      }
      draw(seconds);
    }
    raf = requestAnimationFrame(tick);
  }

  function start() {
    started = performance.now();
    last = 0;
    nextBeat = BEAT_S;
    draw(0);
    if (!reducedMotion()) raf = requestAnimationFrame(tick);
  }

  start();
  return {
    svg,
    destroy() {
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
      svg.remove();
    },
  };
}
