// PIXIE tests: mandatory mitigation gate seeded violations.
// Every known failure class must be seen to fail; a guard that
// has never fired is not a guard. Synthetic fixtures only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { analyzeMitigation } from '../tools/mitigation-gate.mjs';
import { listRepoFiles } from '../tools/spec-registry.mjs';

const root = new URL('..', import.meta.url).pathname;
function repoTexts() {
  return new Map(listRepoFiles(root)
    .map((file) => [file, readFileSync(new URL(`../${file}`, import.meta.url), 'utf8')]));
}
function seeded(mutate) {
  const texts = repoTexts();
  mutate(texts);
  return analyzeMitigation(texts, { now: new Date('2026-12-27T12:00:00Z') });
}
function expectCode(problems, code) {
  assert.ok(problems.some((problem) => problem.startsWith(`${code} `)),
    `expected ${code}, got:\n${problems.join('\n')}`);
}

test('mitigation gate is clean on the repository itself', () => {
  assert.deepEqual(analyzeMitigation(repoTexts(),
    { now: new Date('2026-12-27T12:00:00Z') }), []);
});

test('mitigation gate catches wrong place, duplication, and dead code', () => {
  expectCode(seeded((texts) => texts.set('core/bad.mjs',
    '// PIXIE core bad.\nexport const x = () => document.title;\n')), 'M01');
  expectCode(seeded((texts) => texts.set('ui/utils.mjs',
    '// PIXIE ui utils.\nexport const x = 1;\n')), 'M01');
  expectCode(seeded((texts) => texts.set('index.html',
    `${texts.get('index.html')}\n<div id="home-view"></div>\n`)), 'M02');
  expectCode(seeded((texts) => texts.set('ui/app/status.mjs',
    ['imp', 'ort { createIcon } from ', "'../icons.mjs';\n", texts.get('ui/app/status.mjs')].join(''))), 'M03');
  expectCode(seeded((texts) => texts.set('ui/orphan.mjs',
    '// PIXIE ui orphan.\nexport const orphan = 1;\n')), 'M03');
});

test('mitigation gate catches stacked styling and false state', () => {
  expectCode(seeded((texts) => texts.set('theme/pixie-theme.css',
    `${texts.get('theme/pixie-theme.css')}\n.settings-tab { color: red; }\n.settings-tab { color: blue; }\n`)), 'M04');
  expectCode(seeded((texts) => texts.set('theme/pixie-theme.css',
    `${texts.get('theme/pixie-theme.css')}\n.dead-class-xyz { color: red; }\n`)), 'M03');
  expectCode(seeded((texts) => texts.set('index.html',
    texts.get('index.html').replace('● Checking', '● Connected'))), 'M05');
  expectCode(seeded((texts) => texts.set('index.html',
    texts.get('index.html').replace('<span>Checking</span>', '<span>On</span>'))), 'M05');
  expectCode(seeded((texts) => texts.set('index.html',
    `${texts.get('index.html')}\n<button type="button">Seeded enabled</button>\n`)), 'M05');
});

test('mitigation gate catches security, error, and test-integrity cases', () => {
  expectCode(seeded((texts) => texts.set('ui/app/status.mjs',
    `${texts.get('ui/app/status.mjs')}\nel.x.innerHTML = 'x';\n`)), 'M06');
  expectCode(seeded((texts) => texts.set('core/page.mjs',
    `${texts.get('core/page.mjs')}\ntry { JSON.parse('x'); } ${'catch'} {}\n`)), 'M07');
  expectCode(seeded((texts) => texts.set('tests/app.test.mjs',
    `${texts.get('tests/app.test.mjs')}\ntest.skip('hidden', () => {});\n`)), 'M09');
  expectCode(seeded((texts) => texts.set('index.html',
    texts.get('index.html').replace(' https://*.sharepoint.com', ''))), 'M06');
  expectCode(seeded((texts) => texts.set('index.html',
    texts.get('index.html').replace(' https://my.microsoftpersonalcontent.com', ''))), 'M06');
  expectCode(seeded((texts) => texts.set('package.json',
    JSON.stringify({ ...JSON.parse(texts.get('package.json')),
      dependencies: { 'left-pad': '1.0.0' } }))), 'M16');
});

test('mitigation gate catches size, accessibility, and waiver cases', () => {
  expectCode(seeded((texts) => texts.set('ui/app/status.mjs',
    `${texts.get('ui/app/status.mjs')}\n${'// filler\n'.repeat(300)}`)), 'M11');
  expectCode(seeded((texts) => texts.set('index.html',
    `${texts.get('index.html')}\n<button></button>\n`)), 'M17');
  expectCode(seeded((texts) => texts.set('ui/app/status.mjs',
    `${texts.get('ui/app/status.mjs')}\n// ${'mitigation-'}waiver: code=M04 reason=seeded expiry=2020-01-01\n`)), 'M15');
  expectCode(seeded((texts) => texts.set('ui/app/status.mjs',
    `${texts.get('ui/app/status.mjs')}\n// ${'mitigation-'}waiver: code=M99 reason=seeded expiry=2026-99-99\n`)), 'M15');
  expectCode(seeded((texts) => texts.set('docs/MITIGATION-PLAN.md',
    texts.get('docs/MITIGATION-PLAN.md').replaceAll('Unknown-case protocol', 'Removed').replaceAll('unknown-case protocol', 'removed'))), 'M15');
  expectCode(seeded((texts) => texts.set('AGENTS.md', '# no binding\n')), 'M10');
});

test('mitigation gate catches M08/M12/M13/M14 tripwires', () => {
  expectCode(seeded((texts) => texts.set('core/sync-engine.mjs',
    `${texts.get('core/sync-engine.mjs')}\nconst all = store.list('');\n`)), 'M08');
  expectCode(seeded((texts) => texts.set('index.html',
    `${texts.get('index.html')}\n<button type="button">Sync now</button>\n`)), 'M12');
  expectCode(seeded((texts) => texts.set('SPEC.md',
    `${texts.get('SPEC.md')}\n| \`core/page.mjs\` | duplicate | x | y |\n`)), 'M12');
  // A bar destination and a filter may both read Tags: they are different
  // actions, and their accessible names say so. The same label with the same
  // accessible name is still a duplicate.
  const sameLabelDifferentName = seeded((texts) => texts.set('index.html',
    `${texts.get('index.html')}\n<button type="button" disabled aria-label="Tags, every tag">Tags</button>\n`));
  assert.deepEqual(sameLabelDifferentName, []);
  // A single-quoted name that says more than the label is the same allowance.
  const singleQuoted = seeded((texts) => texts.set('index.html',
    `${texts.get('index.html')}\n<button type='button' disabled aria-label='Tags, every tag'>Tags</button>\n`));
  assert.deepEqual(singleQuoted, []);
  // An empty name and a throwaway name are not a different action: the words a
  // person sees are what must not repeat.
  const emptyName = seeded((texts) => texts.set('index.html',
    `${texts.get('index.html')}\n<button type="button" disabled aria-label="">Tags</button>\n`));
  expectCode(emptyName, 'M12');
  const throwawayName = seeded((texts) => texts.set('index.html',
    `${texts.get('index.html')}\n<button type="button" disabled aria-label="b">Tags</button>\n`));
  expectCode(throwawayName, 'M12');
  const sameLabelSameName = seeded((texts) => texts.set('index.html',
    `${texts.get('index.html')}\n<button type="button" disabled>Tags</button>\n`));
  expectCode(sameLabelSameName, 'M12');
  expectCode(seeded((texts) => texts.set('ui/app/status.mjs',
    `${texts.get('ui/app/status.mjs')}\nlocalStorage.setItem('pixie.unversioned', 'x');\n`)), 'M13');
  expectCode(seeded((texts) => texts.set('service-worker.js',
    texts.get('service-worker.js').replace(/pixie-shell-v[0-9.]+/, 'pixie-shell-v0.0.1'))), 'M14');
  expectCode(seeded((texts) => texts.set('service-worker.js',
    texts.get('service-worker.js').replace("'./core/page.mjs',", "'./core/page.mjs', './core/page.mjs',"))), 'M14');
});
