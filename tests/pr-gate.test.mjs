// PIXIE tests: seeded-violation proof for the enforced QA/QC
// pull-request gate; every guard must be able to fail.
import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzePr, prGateChanged, versionGreater, QA_QC_LABELS } from '../tools/pr-gate.mjs';

const boxes = QA_QC_LABELS.map((label) => `- [x] ${label}`).join('\n');
const goodBody = `## What changed
Enforced QA/QC gate for every merge.
## Impact analysis (user terms)
- What looks/behaves different: nothing visual
- What else changes with it: merge rules
- What must not change: sync behaviour
- Mitigation: M09
- Evidence: local
${boxes}`;
const goodChanged = [
  { path: 'ui/app.mjs', status: 'M' },
  { path: 'tests/app.test.mjs', status: 'M' },
  { path: 'CHANGELOG.md', status: 'M' },
  { path: 'docs/FUNCTION-REGISTRY.md', status: 'M' },
  { path: 'docs/contracts.json', status: 'M' },
];
const run = (overrides = {}) => analyzePr({
  body: goodBody, changed: goodChanged, baseVersion: '0.6.48', headVersion: '0.6.49', ...overrides,
});

test('clean PR passes the enforced QA/QC gate', () => {
  assert.deepEqual(run(), []);
  assert.equal(versionGreater('0.6.49', '0.6.48'), true);
  assert.equal(versionGreater('0.6.48', '0.6.48'), false);
  assert.equal(versionGreater('0.6.49.1', '0.6.48'), false);
});
test('empty or unchecked PR body fails', () => {
  assert.ok(run({ body: '' }).length >= 4);
  assert.ok(run({ body: goodBody.replace(`- [x] ${QA_QC_LABELS[2]}`, `- [ ] ${QA_QC_LABELS[2]}`) })
    .some((p) => p.includes('unchecked QA/QC box')));
  assert.deepEqual(run({ body: goodBody.replace(`- [x] ${QA_QC_LABELS[2]}`, `- [ ] ${QA_QC_LABELS[2]} N/A: docs only change`) }), []);
  assert.ok(run({ body: goodBody.replace('M09', 'none') })
    .some((p) => p.includes('mitigation classification')));
});
test('production change without test, changelog, or version bump fails', () => {
  const problems = run({ changed: [{ path: 'core/merge.mjs', status: 'M' }], headVersion: '0.6.48' });
  for (const needle of ['accompanying test', 'CHANGELOG', 'version bump', 'function registry', 'contracts']) {
    assert.ok(problems.some((p) => p.includes(needle)), needle);
  }
  assert.ok(run({ changed: [...goodChanged, { path: 'ui/new-panel.mjs', status: 'A' }] })
    .some((p) => p.includes('SPEC.md')));
});
test('enforcement tampering without record fails', () => {
  const tamper = [...goodChanged, { path: 'tools/check.mjs', status: 'M' }];
  const problems = run({ changed: tamper });
  assert.ok(problems.some((p) => p.includes('DECISIONS')));
  assert.ok(problems.some((p) => p.includes('Gate change:')));
  assert.ok(problems.some((p) => p.includes('Gate change approved:')));
  const recorded = run({
    changed: [...tamper, { path: 'docs/DECISIONS.md', status: 'M' }],
    body: `${goodBody}\n- Gate change: strengthen gate\n- Gate change approved: owner ordered enforced QA/QC`,
  });
  assert.deepEqual(recorded, []);
});

test('generic clauses, bare M15, and template gate N/A fail', () => {
  assert.ok(run({ body: goodBody.replace(boxes, '- [x] clause 1') })
    .some((p) => p.includes('canonical QA/QC clause missing')));
  assert.ok(run({ body: goodBody.replace('Mitigation: M09', 'Mitigation: M15') })
    .some((p) => p.includes('M15 unknown-case field missing')));
  const tamper = [...goodChanged, { path: 'tools/check.mjs', status: 'M' },
    { path: 'docs/DECISIONS.md', status: 'M' }];
  assert.ok(run({ changed: tamper,
    body: `${goodBody}\n- Gate change: N/A: enforcement chain untouched\n- Gate change approved: owner` })
    .some((p) => p.includes('Gate change:')));
});

// The gate reads the pull request's own diff, so it has to be able to
// find the merge base on a fresh depth-1 CI checkout. A shallow clone
// is deepened first; a full clone is not.
const fakeGit = (shallow) => {
  const calls = [];
  const git = (_command, args) => {
    calls.push(args.join(' '));
    if (args[0] === 'rev-parse') return shallow ? 'true\n' : 'false\n';
    if (args[0] === 'diff') return 'M\ttheme/pixie-theme.css\nA\ttests/new.test.mjs\n';
    if (args[0] === 'show') return '{"version":"0.6.58"}';
    return '';
  };
  return { calls, git };
};

test('a shallow checkout is deepened before the diff is read', () => {
  const { calls, git } = fakeGit(true);
  const result = prGateChanged({ root: '/repo', baseRef: 'main', headRef: 'feat/x', git });
  assert.equal(calls[0], 'rev-parse --is-shallow-repository');
  assert.equal(calls[1], 'fetch --no-tags --unshallow origin');
  assert.equal(calls[2], 'fetch --no-tags origin main:refs/prgate/base feat/x:refs/prgate/head');
  assert.deepEqual(result.changed, [
    { status: 'M', path: 'theme/pixie-theme.css' },
    { status: 'A', path: 'tests/new.test.mjs' },
  ]);
  assert.equal(result.baseVersion, '0.6.58');
});

test('a full checkout is not deepened, and the diff still comes back', () => {
  const { calls, git } = fakeGit(false);
  const result = prGateChanged({ root: '/repo', baseRef: 'main', headRef: 'feat/x', git });
  assert.equal(calls.includes('fetch --no-tags --unshallow origin'), false);
  assert.equal(calls[1], 'fetch --no-tags origin main:refs/prgate/base feat/x:refs/prgate/head');
  assert.equal(result.changed.length, 2);
});

test('a shallow checkout with no merge base no longer throws a bare git error', () => {
  const git = (_command, args) => {
    if (args[0] === 'rev-parse') return 'true\n';
    if (args[0] === 'diff') throw new Error('fatal: refs/prgate/base...refs/prgate/head: no merge base');
    return '';
  };
  assert.throws(() => prGateChanged({ root: '/repo', baseRef: 'main', headRef: 'feat/x', git }),
    /no merge base/);
});
