// PIXIE features/home/glyph-geometry: where the Home glyph's dots and lines
// sit at a moment in time. Pure numbers, no DOM, so the motion can be tested
// and the drawing stays a separate concern. The shape is a small network: one
// Home point in the middle, one point per destination around it, each drifting
// on its own phase, with depth that shrinks a dot as it goes back.
// Behavioural reference: Ultima's Home network glyph, rebuilt over PIXIE's
// destination list rather than copied.
const ANCHOR = 10.15;
const DRIFT = 4.25;
const DRIFT_HOME = 3.05;
const DEPTH = 47;
const FIT = 13.55;
const BOX = 16;
const HOME_SIZE = 2.42;
const NODE_SIZE = 1.78;

function round(value) {
  return Math.round(value * 100) / 100;
}

// One point per destination plus the Home point last. `phase` spreads the
// drift so no two dots move together.
export function glyphPoints(count, time, { home = true } = {}) {
  const total = Math.max(0, count);
  const points = [];
  for (let index = 0; index <= (home ? total : total - 1); index += 1) {
    const isHome = home && index === total;
    const angle = -Math.PI / 2 + (index - (total - 1) / 2) * ((2 * Math.PI) / Math.max(1, total));
    const phase = index * 1.91;
    const frequency = 0.71 + (index * 0.127);
    const anchorX = isHome ? 0 : ANCHOR * Math.cos(angle);
    const anchorY = isHome ? 0 : ANCHOR * Math.sin(angle);
    const drift = isHome ? DRIFT_HOME : DRIFT;
    const x = anchorX + (drift * Math.sin((frequency * time) + phase)) + (0.63 * Math.sin((time * 1.99) + index));
    const y = anchorY + (drift * Math.cos(((frequency * 0.82) + 0.19) * time - phase)) + (0.64 * Math.cos((time * 1.48) - index));
    const z = (11.6 * Math.sin(((frequency * 0.65) + 0.48) * time + (phase * 0.87))) + (2.6 * Math.cos((time * 1.38) - (index * 2.17)));
    const depth = DEPTH / (DEPTH - z);
    const radius = Math.hypot(x, y);
    const scale = depth * Math.min(1, radius === 0 ? 1 : FIT / radius);
    points.push({
      index,
      home: isHome,
      x: round(BOX + (x * scale)),
      y: round(BOX + (y * scale)),
      depth: round(depth),
      size: round((isHome ? HOME_SIZE : NODE_SIZE) * depth),
      angle: round(angle),
    });
  }
  return points;
}

// The lines: every pair is a candidate, and the ones closest in space win, so
// the glyph looks tied together instead of complete. `beat` changes which
// pairs win, which is what makes the shape breathe.
export function glyphEdges(points, beat = 0, extras = 2) {
  const pairs = [];
  for (let a = 0; a < points.length; a += 1) {
    for (let b = a + 1; b < points.length; b += 1) {
      const one = points[a];
      const other = points[b];
      const distance = Math.hypot(one.x - other.x, one.y - other.y);
      const jitter = Math.abs(Math.sin((a + 1) * 12.9898 + (beat + 1) * 78.233)) % 1;
      pairs.push({ a, b, cost: distance + (13 * jitter) });
    }
  }
  pairs.sort((one, other) => one.cost - other.cost);
  const chosen = [];
  const seen = new Set();
  for (const pair of pairs) {
    const key = `${pair.a}-${pair.b}`;
    if (seen.has(pair.a) || seen.has(pair.b)) { if (chosen.length < points.length - 1 + extras) chosen.push(pair); continue; }
    seen.add(pair.a);
    seen.add(pair.b);
    chosen.push(pair);
  }
  return chosen.slice(0, Math.max(1, points.length - 1 + extras));
}

// A dot in front of the middle reads heavier than one behind it.
export function edgeWeight(points, pair) {
  const closeness = (points[pair.a].depth + points[pair.b].depth - 1.3) / 1.4;
  return {
    width: round(0.6 + (0.46 * Math.max(0, Math.min(1, closeness)))),
    opacity: round(0.41 + (0.42 * Math.max(0, Math.min(1, closeness)))),
  };
}
