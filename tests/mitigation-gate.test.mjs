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
    `${texts.get('theme/pixie-theme.css')}\n.seeded-tab { color: red; }\n.seeded-tab { color: blue; }\n`)), 'M04');
  expectCode(seeded((texts) => texts.set('theme/pixie-theme.css',
    `${texts.get('theme/pixie-theme.css')}\n.dead-class-xyz { color: red; }\n`)), 'M03');
  // A status pill hardcoding a live claim is still caught; the class is
  // spelled in parts so this test is not itself read as a class use.
  expectCode(seeded((texts) => texts.set('index.html',
    `${texts.get('index.html')}\n<span class="settings-${'status'}">● Connected</span>\n`)), 'M05');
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
    `${texts.get('ui/app/status.mjs')}\n${'// filler\n'.repeat(600)}`)), 'M11');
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
    `${texts.get('index.html')}\n<button type="button" disabled>Check</button>\n`)), 'M12');
  expectCode(seeded((texts) => texts.set('SPEC.md',
    `${texts.get('SPEC.md')}\n| \`core/page.mjs\` | duplicate | x | y |\n`)), 'M12');
  expectCode(seeded((texts) => texts.set('ui/app/status.mjs',
    `${texts.get('ui/app/status.mjs')}\nlocalStorage.setItem('pixie.unversioned', 'x');\n`)), 'M13');
  expectCode(seeded((texts) => texts.set('service-worker.js',
    texts.get('service-worker.js').replace(/pixie-shell-v[0-9.]+/, 'pixie-shell-v0.0.1'))), 'M14');
  expectCode(seeded((texts) => texts.set('service-worker.js',
    texts.get('service-worker.js').replace("'./core/page.mjs',", "'./core/page.mjs', './core/page.mjs',"))), 'M14');
});

test('mitigation gate catches duplicate nested bodies, lists, dead internals, UI storage', () => {
  const body = `async function uploadOnce(path) {
    const mode = path ? 'update' : 'add';
    const headers = { mode, autorename: false, mute: true, strict: true };
    const response = await request(path, { method: 'POST', headers, body: encode(path) });
    if (!response.ok) throw new Error('upload failed for ' + path + ' with mode ' + mode);
    return response.json();
  }`;
  expectCode(seeded((texts) => {
    texts.set('data/dropbox/objects.mjs', `${texts.get('data/dropbox/objects.mjs')}\n${body}\n`);
    texts.set('data/dropbox/objects-write.mjs', `${texts.get('data/dropbox/objects-write.mjs')}\n${body.replace('uploadOnce', 'uploadCopy')}\n`);
  }), 'M02');
  expectCode(seeded((texts) => {
    const list = "['violet', 'indigo', 'blue', 'sky', 'cyan', 'teal']";
    texts.set('ui/app/status.mjs', `${texts.get('ui/app/status.mjs')}\nconst copy = ${list};\n`);
    texts.set('ui/app/nav-render.mjs', `${texts.get('ui/app/nav-render.mjs')}\nconst copy2 = ${list};\n`);
  }), 'M02');
  expectCode(seeded((texts) => texts.set('core/page.mjs',
    `${texts.get('core/page.mjs')}\nfunction neverCalledHelper(value) {\n`
    + `  const doubled = value * 2;\n  const labelled = 'value:' + doubled;\n`
    + `  const trimmed = labelled.trim();\n  const upper = trimmed.toUpperCase();\n`
    + `  const padded = upper.padStart(12, '0');\n  return padded.slice(0, 12) + ':' + doubled;\n}\n`)), 'M03');
  expectCode(seeded((texts) => texts.set('ui/app/status.mjs',
    `${texts.get('ui/app/status.mjs')}\nconst raw = localStorage.getItem('pixie.x.v1');\n`)), 'M01');
  expectCode(seeded((texts) => texts.set('tools/check.mjs',
    `${texts.get('tools/check.mjs')}\n${'// filler\n'.repeat(300)}`)), 'M11');
});

test('waiver suppresses exactly one scoped issue and fails closed otherwise', () => {
  const waiver = (reason, css = false) => `${css ? '/*' : '//'} ${'mitigation-'}waiver: code=M04 reason=${reason} expiry=2027-12-31${css ? ' */' : ''}\n`;
  const stacked = (texts) => texts.set('theme/pixie-theme.css',
    `${texts.get('theme/pixie-theme.css')}\n.seeded-tab { color: red; }\n.seeded-tab { color: blue; }\n`);
  // Scoped: same file (the CSS), same code, reason slug in detail.
  const suppressed = seeded((texts) => {
    stacked(texts);
    texts.set('theme/pixie-theme.css',
      `${texts.get('theme/pixie-theme.css')}${waiver('stacked-override-seeded-tab', true)}`);
  });
  assert.ok(!suppressed.some((p) => p.startsWith('M04 ')), suppressed.join('\n'));
  // Stale: reason matches nothing in that file.
  expectCode(seeded((texts) => texts.set('ui/app/status.mjs',
    `${texts.get('ui/app/status.mjs')}${waiver('no-such-issue')}`)), 'M15');
  // Wrong file: the issue is in the CSS, the waiver is not.
  const wrongFile = seeded((texts) => {
    stacked(texts);
    texts.set('ui/app/status.mjs', `${texts.get('ui/app/status.mjs')}${waiver('stacked-override', true)}`);
  });
  expectCode(wrongFile, 'M04');
  expectCode(wrongFile, 'M15');
  // Ambiguous: one waiver, two matching issues.
  const ambiguous = seeded((texts) => {
    texts.set('theme/pixie-theme.css',
      `${texts.get('theme/pixie-theme.css')}\n.seeded-tab { color: red; }\n.seeded-tab { color: blue; }`
      + `\n.settings-row { color: red; }\n.settings-row { color: blue; }\n${waiver('stacked-override', true)}`);
  });
  expectCode(ambiguous, 'M15');
  expectCode(ambiguous, 'M04');
});
