// PIXIE tests: a settled operation hands dirty work back to the debounce.
// An edit made while an operation runs has its timer cleared at that
// operation's start, so the settle path is the only place that can
// reschedule it; and a tag refresh must never record a tag write.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { shouldSettleAutoSync } from '../features/pages/sync-status.mjs';

function readUiApp() {
  const parts = [readFileSync(new URL('../ui/app.mjs', import.meta.url), 'utf8')];
  for (const name of readdirSync(new URL('../ui/app/', import.meta.url), { recursive: true })
    .filter((entry) => entry.endsWith('.mjs')).sort()) {
    parts.push(readFileSync(new URL(`../ui/app/${name}`, import.meta.url), 'utf8'));
  }
  return parts.join('\n').replaceAll('ctx.', '').replaceAll('S.', '');
}

test('every settle path that drains the queue reschedules auto sync', () => {
  const app = readUiApp();
  const drains = app.match(/drainQueuedOperation\(\);/g) ?? [];
  const settled = app.match(/drainQueuedOperation\(\);\s*settleAutoSync\(\);/g) ?? [];
  assert.ok(drains.length >= 5, `expected the queue drains, found ${drains.length}`);
  assert.equal(settled.length, drains.length,
    'a drain without settleAutoSync leaves dirty work with no timer');
});

test('a settle reschedules only when the attempt did not fail', () => {
  assert.equal(shouldSettleAutoSync({ activity: null }), true);
  assert.equal(shouldSettleAutoSync({ activity: { kind: 'syncing' } }), true);
  assert.equal(shouldSettleAutoSync({ activity: { kind: 'retrying', retryInSeconds: 5 } }), false);
  assert.equal(shouldSettleAutoSync({ activity: { kind: 'failed' } }), false);
  assert.equal(shouldSettleAutoSync({ activity: null, syncing: true }), false);
  assert.equal(shouldSettleAutoSync({ activity: null, quarantineResolving: true }), false);
});

test('the settle hook asks that rule before it schedules', () => {
  const scheduling = readFileSync(
    new URL('../ui/app/sync/scheduling.mjs', import.meta.url), 'utf8',
  );
  assert.match(scheduling,
    /function settleAutoSync\(\) \{\s*const allowed = shouldSettleAutoSync\(\{[\s\S]*?\}\);\s*if \(allowed\) scheduleAutoSync\(\);/);
});

test('a tag refresh records reads only, never a tag write', () => {
  const tags = readFileSync(new URL('../ui/app/tag-actions.mjs', import.meta.url), 'utf8');
  assert.match(tags, /'refresh',[\s\S]*?writes: 0, reads: result\.fetched/);
});
