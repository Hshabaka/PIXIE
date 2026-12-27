// PIXIE tests: the browser E2E runner must fail loudly and quickly
// when Chrome cannot start. Seeded guard: against the runner before
// this change the test fails, because that runner waited out a fixed
// five seconds and never reported that the browser had exited.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const root = new URL('..', import.meta.url).pathname;

test('e2e runner stops when Chrome exits and says so', () => {
  const home = mkdtempSync(join(tmpdir(), 'pixie-e2e-boot-'));
  const started = Date.now();
  const run = spawnSync(process.execPath, ['tools/e2e.mjs'], {
    cwd: root,
    env: { ...process.env, HOME: home, PIXIE_CHROME: '/bin/false' },
    encoding: 'utf8',
    timeout: 30000,
  });
  const elapsed = Date.now() - started;
  assert.notEqual(run.status, 0, 'a browser that exits must fail the run');
  assert.match(run.stderr, /Chrome did not expose CDP/, 'the failure must name the CDP step');
  assert.match(run.stderr, /browser exited/, 'the failure must report that the browser exited');
  assert.ok(elapsed < 4000, `runner took ${elapsed}ms; it must stop when the browser exits`);
});
