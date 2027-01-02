// PIXIE tests: seeded-violation proof for the enforced QA/QC
// pull-request gate; every guard must be able to fail.
import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzePr, analyzePush, versionGreater, QA_QC_LABELS } from '../tools/pr-gate.mjs';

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
  { path: 'SPEC.md', status: 'M' },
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
  assert.ok(run({ changed: [...goodChanged.filter((e) => e.path !== 'SPEC.md'),
    { path: 'ui/new-panel.mjs', status: 'A' }] })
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


test('ticked QA/QC claims are checked against the diff', () => {
  const lying = run({ changed: [{ path: 'ui/app.mjs', status: 'M' }] });
  assert.ok(lying.some((p) => p.includes('claims') && p.includes('SPEC.md')));
  assert.ok(lying.some((p) => p.includes('claims') && p.includes('accompanying test')));
  const naVerify = run({
    body: goodBody.replace(`- [x] ${QA_QC_LABELS[0]}`,
      `- [ ] ${QA_QC_LABELS[0]} N/A: docs only`),
  });
  assert.ok(naVerify.some((p) => p.includes('never N/A')));
  const unseeded = run({
    changed: [...goodChanged, { path: 'tools/check.mjs', status: 'M' },
      { path: 'docs/DECISIONS.md', status: 'M' }],
    body: `${goodBody}\n- Gate change: strengthen\n- Gate change approved: owner`
      .replace(`- [x] ${QA_QC_LABELS[8]}`, `- [ ] ${QA_QC_LABELS[8]} N/A: no new guard`),
  });
  assert.ok(unseeded.some((p) => p.includes('seeded-guard')));
});

test('direct push to the live branch fails; merged PR pushes pass', () => {
  assert.equal(analyzePush({ ref: 'refs/heads/live-0.6.57', message: 'fix thing' }).length, 1);
  assert.deepEqual(analyzePush({
    ref: 'refs/heads/live-0.6.57', message: 'Merge pull request #12 from x',
  }), []);
  assert.deepEqual(analyzePush({
    ref: 'refs/heads/live-0.6.57', message: 'Theme contrast gate (#12)',
  }), []);
  assert.deepEqual(analyzePush({ ref: 'refs/heads/topic', message: 'fix' }), []);
});
