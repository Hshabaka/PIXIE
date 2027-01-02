// PIXIE tests: registry generator accuracy (seeded defects).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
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

test('registry: parenthesised awaited call is a value, not a function', () => {
  const text = [
    'async function outer() {',
    '  const deleted = (await ctx.mapBounded(items, async (item) => item.id)).filter(Boolean);',
    '  const pick = (item) => item.id;',
    '  return deleted;',
    '}',
  ].join('\n');
  const fns = functionsIn(text);
  assert.ok(!fns.some((fn) => fn.name === 'deleted'));
  assert.equal(fns.find((fn) => fn.name === 'pick').inputs, 'item');
});

test('registry: generated rows are complete and semantic, never truncated', () => {
  const registry = readFileSync(new URL('../docs/FUNCTION-REGISTRY.md', import.meta.url), 'utf8');
  assert.doesNotMatch(registry, /…|document \/ asset \(see file\)|entry point \/ reader|nothing \(leaf/);
  const spec = readFileSync(new URL('../SPEC.md', import.meta.url), 'utf8');
  assert.doesNotMatch(spec, /layer behavior owned by this module/);
});
