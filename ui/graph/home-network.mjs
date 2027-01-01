// PIXIE ui/graph/home-network: Home's own mark.
//
// This is Ultima's Home glyph, taken from Ultima's own dock rather than
// redrawn from his recording (Ultima js/home-network-dock.js: makeNetwork,
// geometryAngle, place, reroute and paint). The viewBox, the six marks around
// the one at the centre, the loose tab anchors, the camera perspective that
// sizes and fades a mark by its depth, the re-chosen edges with their fade,
// and the 30ms tick are all Ultima's, unchanged, so the mark moves the way his
// Home moves. Only the inks come from PIXIE's palette, and the box is sized to
// the dot it stands on, so a zoom carries it like every other mark.
//
// The graph's own lines are not touched: they are drawn on the canvas from the
// Home dot's place, and the mark stands over that place, so a line leaves the
// mark from the same point however the marks inside it drift.
import { svgNode } from '../dom.mjs';

// Six marks around the centre, in the two inks the recording shows.
const INKS = ['sky', 'sky', 'violet', 'sky', 'violet', 'sky'];
// How wide the mark is drawn for a dot of radius r: Ultima draws this glyph
// wider than the icon it sits on, so the box is a little under two dot
// diameters across.
const BOX = 3.4;
const TICK_MS = 30;

function geometryAngle(i, tabCount, n) {
  return -Math.PI / 2 + (i - ((tabCount - 1) / 2)) * ((2 * Math.PI) / n);
}

function makeNetwork() {
  const count = INKS.length;
  const tabCount = 0;
  const graph = svgNode('svg', {
    viewBox: '0 0 32 32', 'aria-hidden': 'true', 'data-corners': count,
  });
  graph.classList.add('geo-network');
  const lines = graph.appendChild(svgNode('g', {}));
  const nodes = graph.appendChild(svgNode('g', {}));
  const markerLayer = nodes.appendChild(svgNode('g', {}));
  const points = INKS.concat('home').map((ink, i) => {
    const branch = markerLayer.appendChild(svgNode('g', { 'data-ink': i === count ? 'home' : ink }));
    return {
      i,
      branch,
      node: (() => {
        const dot = branch.appendChild(svgNode('circle', {}));
        dot.classList.add('geo-network-node');
        return dot;
      })(),
      angle: geometryAngle(i, tabCount, count),
      isHome: i === count,
    };
  });
  const edges = [];
  points.forEach((_, a) => {
    for (let b = a + 1; b < points.length; b += 1) {
      edges.push({
        a,
        b,
        from: 0,
        to: 0,
        alpha: 0,
        line: (() => {
          const edge = svgNode('line', { 'data-edge': `${a}-${b}` });
          edge.classList.add('geo-network-edge');
          return edge;
        })(),
      });
    }
  });
  // Independent local motion around loose anchors, with camera perspective.
  function place(t) {
    points.forEach((p, i) => {
      const a = p.angle;
      const phase = i * 1.91;
      const f = 0.71 + (i * 0.127);
      const bx = p.isHome ? 0 : 10.15 * Math.cos(a);
      const by = p.isHome ? 0 : 10.15 * Math.sin(a);
      const x = bx + (p.isHome ? 3.05 : 4.25) * Math.sin((f * t) + phase) + (0.63 * Math.sin((t * 1.99) + i));
      const y = by + (p.isHome ? 2.25 : 3.46) * Math.cos((((f * 0.82) + 0.19) * t) - phase) + (0.64 * Math.cos((t * 1.48) - i));
      const z = (11.6 * Math.sin((((f * 0.65) + 0.48) * t) + (phase * 0.87))) + (2.6 * Math.cos((t * 1.38) - (i * 2.17)));
      const depth = 47 / (47 - z);
      const r = Math.hypot(x, y) * depth;
      const scale = depth * Math.min(1, r === 0 ? 1 : 13.55 / r);
      p.x = x; p.y = y; p.z = z;
      p.px = 16 + (x * scale);
      p.py = 16 + (y * scale);
      p.size = (p.isHome ? 2.42 : 1.78) * depth;
    });
  }
  let next = 0;
  let changed = 0;
  let epoch = 0;
  let lastSort = '';
  function tie(index, beat) {
    const x = Math.sin(((index + 1) * 12.9898) + ((beat + 1) * 78.233)) * 43758.5453;
    return x - Math.floor(x);
  }
  function reroute(t) {
    epoch += 1;
    let groups = points.map((p) => p.i);
    const order = edges.map((e, i) => {
      const a = points[e.a];
      const b = points[e.b];
      return { edge: e, cost: Math.hypot(a.x - b.x, a.y - b.y, (a.z - b.z) * 0.53) + (13 * tie(i, epoch)) };
    }).sort((a, b) => a.cost - b.cost);
    const chosen = new Set();
    const extras = [];
    order.forEach((choice) => {
      const e = choice.edge;
      const ga = groups[e.a];
      const gb = groups[e.b];
      if (ga === gb) { extras.push(e); return; }
      groups = groups.map((g) => (g === gb ? ga : g));
      chosen.add(e);
    });
    extras.slice(0, 2 + (epoch % 3 === 0 ? 1 : 0)).forEach((e) => chosen.add(e));
    edges.forEach((e) => { e.from = e.alpha; e.to = chosen.has(e) ? 1 : 0; });
    changed = t;
    next = t + 0.62 + (0.45 * tie(7, epoch));
  }
  function paint(t, still) {
    place(t);
    if (t >= next) reroute(t);
    graph.setAttribute('data-network-beat', String(epoch));
    const blend = still ? 1 : Math.min(1, (t - changed) / 0.19);
    edges.forEach((e) => {
      e.alpha = e.from + ((e.to - e.from) * blend);
      if (e.alpha < 0.016) { e.line.remove(); return; }
      const a = points[e.a];
      const b = points[e.b];
      if (!e.line.parentNode) lines.appendChild(e.line);
      e.line.setAttribute('x1', a.px.toFixed(2));
      e.line.setAttribute('y1', a.py.toFixed(2));
      e.line.setAttribute('x2', b.px.toFixed(2));
      e.line.setAttribute('y2', b.py.toFixed(2));
      const closeness = (a.z + b.z + 29) / 58;
      e.line.setAttribute('stroke-width', (0.60 + (0.46 * closeness)).toFixed(2));
      e.line.setAttribute('opacity', (e.alpha * (0.41 + (0.42 * closeness))).toFixed(2));
    });
    const ordered = points.slice().sort((a, b) => a.z - b.z);
    const key = ordered.map((p) => p.i).join(',');
    if (key !== lastSort) {
      lastSort = key;
      ordered.forEach((p) => { markerLayer.appendChild(p.branch); });
    }
    points.forEach((p) => {
      p.node.setAttribute('cx', p.px.toFixed(2));
      p.node.setAttribute('cy', p.py.toFixed(2));
      p.node.setAttribute('r', p.size.toFixed(2));
    });
  }
  return { graph, paint };
}

export function createHomeNetwork({ reducedMotion = () => false, spot = () => null } = {}) {
  const network = makeNetwork();
  const element = document.createElement('div');
  element.className = 'pixie-home-net';
  element.setAttribute('aria-hidden', 'true');
  element.append(network.graph);

  let raf = 0;
  let lastTick = -100;
  let origin = performance.now();
  let pausedAt = 0;
  let placed = '';

  // The box follows the Home dot on every frame the picture moves, so a zoom, a
  // pan or a spring-back carries the mark with it exactly as it carries a dot.
  function sync() {
    // The picture may not be mounted yet when the mark is made, and its place
    // is read from it: a mark with nowhere to stand stays out of the way.
    let at = null;
    try { at = spot(); } catch (error) { at = null; }
    if (!at) {
      if (placed !== 'off') { element.hidden = true; placed = 'off'; }
      return;
    }
    if (placed === 'off' || !placed) { element.hidden = false; placed = 'on'; }
    // The mark starts its clock the first time it is asked to stand somewhere:
    // before that it is not on the page, and a loop with nothing to draw would
    // only spin. Once it is on the page it keeps its own time.
    if (!raf) resume();
    const size = Math.max(8, at.r * BOX);
    element.style.left = `${at.x}px`;
    element.style.top = `${at.y}px`;
    element.style.width = `${size}px`;
    element.style.height = `${size}px`;
  }

  function visible() {
    return !document.hidden && element.isConnected;
  }
  function pause() {
    cancelAnimationFrame(raf);
    raf = 0;
    if (!pausedAt) pausedAt = performance.now();
  }
  function resume() {
    if (!visible()) { pause(); return; }
    if (pausedAt) { origin += performance.now() - pausedAt; pausedAt = 0; }
    if (!raf) raf = requestAnimationFrame(tick);
  }
  function tick(now) {
    raf = 0;
    if (!visible()) { pause(); return; }
    sync();
    if (!reducedMotion() && now - lastTick >= TICK_MS) {
      lastTick = now;
      network.paint((now - origin) / 1000, false);
    }
    resume();
  }

  network.paint(0, true);
  element.hidden = true;
  placed = 'off';
  resume();
  document.addEventListener('visibilitychange', resume);

  return {
    element,
    sync,
    destroy() {
      document.removeEventListener('visibilitychange', resume);
      pause();
      element.remove();
    },
  };
}
