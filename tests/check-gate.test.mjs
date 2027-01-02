// PIXIE tests: seeded-violation proof for tools/check.mjs families
// and the ctx contract gate. Each case copies the repository to a
// temp dir, seeds one defect, and requires the real publish gate
// to fail naming that family. Synthetic mutations only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { analyzeCtxContracts } from '../tools/ctx-contracts.mjs';
import { listRepoFiles } from '../tools/spec-registry.mjs';

const root = new URL('..', import.meta.url).pathname;

function runCheck(dir) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ['tools/check.mjs'], { cwd: dir });
    let output = '';
    child.stdout.on('data', (chunk) => { output += chunk; });
    child.stderr.on('data', (chunk) => { output += chunk; });
    child.on('close', (status) => resolve({ status, output }));
  });
}
const edit = (dir, file, mutate) => {
  const path = join(dir, file);
  writeFileSync(path, mutate(readFileSync(path, 'utf8')));
};
const CASES = [
  ['unregistered source file', (dir) => writeFileSync(join(dir, 'core/seeded.mjs'),
    '// PIXIE core seeded.\nexport const seeded = 1;\n'), 'unregistered source file'],
  ['layer violation', (dir) => edit(dir, 'ui/app/status.mjs',
    (t) => `${t}\nimport { createPage } from '../../core/page.mjs';\nvoid createPage;\n`),
  'layer violation'],
  ['secret pattern', (dir) => edit(dir, 'README.md',
    (t) => `${t}\n${'ghp_'}${'A'.repeat(24)}\n`), 'secret pattern'],
  ['non-English script', (dir) => edit(dir, 'README.md',
    (t) => `${t}\n${String.fromCharCode(0x633)}\n`), 'non-English script'],
  ['missing binding doc', (dir) => rmSync(join(dir, 'docs/QA-QC.md')), 'missing binding doc'],
  ['unjustified dependency', (dir) => edit(dir, 'package.json', (t) => {
    const pkg = JSON.parse(t); pkg.dependencies = { 'left-pad': '1.0.0' };
    return JSON.stringify(pkg, null, 2);
  }), 'dependency declared without DECISIONS justification'],
  ['hardcoded visual outside Theme', (dir) => edit(dir, 'ui/app/status.mjs',
    (t) => `${t}\nconst seededColor = '#${'aabbcc'}';\nvoid seededColor;\n`),
  'hardcoded visual value outside Theme'],
  ['manifest colour drift', (dir) => edit(dir, 'manifest.webmanifest',
    (t) => t.replaceAll('#05060a', '#05060b')), 'does not match Theme'],
  ['function registry drift', (dir) => edit(dir, 'core/page.mjs',
    (t) => `${t}\nexport function seededRegistryDrift() { return 1; }\n`),
  'function registry drift'],
  ['DOM id missing', (dir) => edit(dir, 'index.html',
    (t) => t.replace('id="home-lines"', 'id="home-lines-gone"')), 'DOM id'],
  ['contracts drift', (dir) => edit(dir, 'docs/contracts.json',
    (t) => t.replace('"generatedBy": "tools/contracts.mjs"', '"generatedBy": "seeded"')),
  'contracts drift'],
  ['CI enforcement weakened', (dir) => edit(dir, '.github/workflows/ci.yml',
    (t) => t.replace('      - run: npm run e2e\n', '')), 'CI enforcement weakened'],
  ['docs schema drift', (dir) => edit(dir, 'docs/STANDARDS.md',
    (t) => t.replace('page schema 5', 'page schema 4')), 'page schema 5'],
  ['skipped test', (dir) => edit(dir, 'tests/theme.test.mjs',
    (t) => `${t}\n${'test.'}${'skip'}('seeded', () => {});\n`), 'skipped/focused/todo test'],
  ['ctx undeclared property', (dir) => edit(dir, 'ui/app/theme-tab.mjs',
    (t) => t.replace('ctx.setText(el[\'theme-zoom-value\']', 'ctx.seededMissing(); ctx.setText(el[\'theme-zoom-value\']')),
  'ctx ui/app/theme-tab.mjs'],
  ['theme contrast', (dir) => edit(dir, 'theme/pixie-theme.css',
    (t) => t.replace('--pixie-accent-mint: #13734d', '--pixie-accent-mint: #6ee7b7')),
  'accent mint'],
];

test('check gate: every family fails on its seeded defect', async () => {
  const queue = [...CASES];
  const failures = [];
  async function worker() {
    while (queue.length) {
      const [name, mutate, needle] = queue.shift();
      const dir = mkdtempSync(join(tmpdir(), 'pixie-check-'));
      try {
        cpSync(root, dir, { recursive: true });
        mutate(dir);
        const { status, output } = await runCheck(dir);
        if (status === 0 || !output.includes(needle)) {
          failures.push(`${name}: status=${status}, expected "${needle}" in:\n${output.slice(-800)}`);
        }
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    }
  }
  await Promise.all([worker(), worker(), worker(), worker()]);
  assert.deepEqual(failures, []);
});

test('ctx contracts: clean repo, seeded order and undeclared failures', () => {
  const texts = () => new Map(listRepoFiles(root)
    .map((file) => [file, readFileSync(join(root, file), 'utf8')]));
  assert.deepEqual(analyzeCtxContracts(texts()), []);
  const wrongOrder = texts();
  wrongOrder.set('features/pages/sync-session.mjs',
    wrongOrder.get('features/pages/sync-session.mjs')
      .replace('installPresenceGuard(ctx);', 'installVersionGuard(ctx);')
      .replace('installVersionGuard(ctx);\n  installTransitions(ctx);',
        'installPresenceGuard(ctx);\n  installTransitions(ctx);'));
  assert.ok(analyzeCtxContracts(wrongOrder)
    .some((p) => p.includes('wrong install order') && p.includes('requireActive')));
  const undeclared = texts();
  undeclared.set('core/lifecycle/cleanup-inputs.mjs',
    undeclared.get('core/lifecycle/cleanup-inputs.mjs')
      .replace('requires=listEntries', 'requires=listEntries,seededMissing')
      .replace('export function', 'export function seededMissingCall(ctx) { return ctx.seededMissing(); }\nexport function'));
  assert.ok(analyzeCtxContracts(undeclared)
    .some((p) => p.includes('undeclared ctx property seededMissing')));
  const drift = texts();
  drift.set('ui/app/theme-tab.mjs',
    drift.get('ui/app/theme-tab.mjs').replace('provides=renderTheme,setTheme', 'provides=renderTheme'));
  assert.ok(analyzeCtxContracts(drift)
    .some((p) => p.includes('declared provides')));
});
