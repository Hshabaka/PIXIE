// PIXIE tests: local Graph simulator fidelity.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createGraphSimulator } from './simulator/graph-simulator.mjs';

test('simulator seeds, lists paths, paginates children, injects faults', async () => {
  const sim = createGraphSimulator({ pageSize: 2 });
  sim.seed('pages/a.json', '{"a":1}\n');
  sim.seed('pages/b.json', '{"b":2}\n');
  sim.seed('pages/c.json', '{"c":3}\n');
  assert.equal(sim.readPath('pages/b.json'), '{"b":2}\n');
  assert.deepEqual(sim.listPaths().filter((p) => p.startsWith('pages/')),
    ['pages/a.json', 'pages/b.json', 'pages/c.json']);
  const pagesFolder = [...sim.items.values()].find((item) => item.name === 'pages');
  const first = await (await sim.fetchFn(
    `https://graph.microsoft.com/v1.0/me/drive/items/${pagesFolder.id}/children?$top=200`,
  )).json();
  assert.equal(first.value.length, 2);
  assert.ok(first['@odata.nextLink']);
  const second = await (await sim.fetchFn(first['@odata.nextLink'])).json();
  assert.equal(second.value.length, 1);
  sim.failNext({ method: 'GET', includes: '/children', status: 429, code: 'tooManyRequests', headers: { 'retry-after': '1' } });
  const limited = await sim.fetchFn(
    `https://graph.microsoft.com/v1.0/me/drive/items/${pagesFolder.id}/children`,
  );
  assert.equal(limited.status, 429);
  assert.equal(limited.headers.get('retry-after'), '1');
  sim.failNext({ network: true });
  await assert.rejects(sim.fetchFn('https://graph.microsoft.com/v1.0/me/drive/special/approot'));
});
