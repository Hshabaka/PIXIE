// PIXIE tests: registry generator accuracy (seeded defects).
import test from 'node:test';
import assert from 'node:assert/strict';
import { functionsIn, importSpecifiers } from '../tools/spec-registry.mjs';

test('registry: awaited calls are not functions; returns are own-body only', () => {
  const text = [
    'async function outer() {',
    '  const deleted = await ctx.mapBounded(items, async (item) => {',
    '    return item.id; // return "comment fragment"',
    '  });',
    '  const cards = await load();',
    '  const label = "return string fragment";',
    '  return deleted;',
    '}',
    'const handlers = {',
    '  first: () => alpha,',
    '  second: () => { return beta; },',
    '};',
  ].join('\n');
  const fns = functionsIn(text);
  assert.ok(!fns.some((fn) => fn.name === 'deleted' || fn.name === 'cards'));
  const outer = fns.find((fn) => fn.name === 'outer');
  assert.equal(outer.output, 'deleted');
  assert.equal(fns.find((fn) => fn.name === 'first').output, 'alpha');
  assert.equal(fns.find((fn) => fn.name === 'second').output, 'beta');
});

test('registry: duplicate imports collapse', () => {
  const line = (name) => ['imp', 'ort { ', name, " } from './x.mjs';"].join('');
  const text = [line('a'), line('b'), ['exp','ort { a } from ', "'./x.mjs';"].join('')].join('\n');
  assert.deepEqual(importSpecifiers(text), ['./x.mjs']);
});
