// PIXIE tests/graph-interaction: the three rules a harness could not catch by
// calling the graph's own methods, because each one is about a real press, a
// real return to the screen, and a control drawn from a stale render. The
// shipped 0.6.63 passed every graph test and still failed all three by hand.
import test from 'node:test';
import assert from 'node:assert/strict';
import { TAP_SLOP, isTap } from '../features/graph/graph-tap.mjs';
import { needsResize } from '../features/graph/graph-size.mjs';
import { isolateControlState } from '../features/graph/graph-isolate-control.mjs';
import { readFileSync } from 'node:fs';

test('a real press with a few pixels of travel is still a tap', () => {
  assert.equal(TAP_SLOP, 28);
  for (const travel of [0, 1, 4, 6, 12, 28]) {
    assert.equal(isTap(travel), true, `${travel}px of travel is a tap`);
  }
  for (const travel of [29, 40, 120]) {
    assert.equal(isTap(travel), false, `${travel}px of travel is a drag`);
  }
  assert.equal(isTap(Number.NaN), false);
  assert.equal(isTap(-6), true);
});

test('a canvas measured while its card was hidden is measured again', () => {
  assert.equal(needsResize(1, 390, 1), true, 'the 1x1 fallback is measured again');
  assert.equal(needsResize(390, 390, 1), false, 'a correct size is left alone');
  assert.equal(needsResize(390, 390, 2), true, 'device pixel ratio is honoured');
  assert.equal(needsResize(1, 0, 1), false, 'a hidden card is left alone');
  assert.equal(needsResize(390, 390, 0), false);
});

test('the isolate control follows the selection, not the last render', () => {
  assert.deepEqual(isolateControlState(null, null),
    { hidden: true, pressed: false, label: 'ISOLATE' });
  assert.deepEqual(isolateControlState('page-aurora', null),
    { hidden: false, pressed: false, label: 'ISOLATE' });
  assert.deepEqual(isolateControlState('page-aurora', 'page-aurora'),
    { hidden: false, pressed: true, label: 'SHOW ALL' });
  assert.deepEqual(isolateControlState(null, 'page-aurora'),
    { hidden: false, pressed: true, label: 'SHOW ALL' });
});

test('every graph control the app wires is in the page and in its element map', () => {
  const page = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const app = readFileSync(new URL('../ui/app/elements.mjs', import.meta.url), 'utf8');
  const block = /ELEMENT_IDS = \[([\s\S]*?)\];/.exec(app)?.[1] ?? '';
  const ids = [...block.matchAll(/'([a-z0-9-]+)'/g)].map((match) => match[1]);
  // The shipped graph asked for 'graph-all' and 'graph-isolate' in its element
  // map, and neither id was in it, so both controls were dead: ISOLATE never
  // appeared and All never filtered. Every control the graph wires has to be
  // both in the page and in the map.
  const status = readFileSync(new URL('../ui/app/status.mjs', import.meta.url), 'utf8');
  for (const id of ['graph-parent', 'graph-tag', 'graph-reference', 'graph-all', 'graph-isolate']) {
    assert.ok(page.includes(`id="${id}"`), `${id} is in the page`);
    assert.ok(ids.includes(id), `${id} is in the element map`);
    // A disabled button takes no press, so an id that is never enabled is dead.
    assert.ok(status.includes(`'${id}'`), `${id} is enabled`);
  }
});
