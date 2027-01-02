// PIXIE publish gate. Blocks on: unregistered source file,
// reverse layer dependency, secret pattern, non-English script,
// missing binding docs, unjustified dependency.
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { buildFunctionRegistry, functionsIn, importSpecifiers, listRepoFiles } from './spec-registry.mjs';
import { buildContracts, contractsText } from './contracts.mjs';
import { analyzeMitigation } from './mitigation-gate.mjs';
import { analyzePr, analyzePush, QA_QC_LABELS } from './pr-gate.mjs';
import { analyzeTheme } from './theme-gate.mjs';
import { analyzeCtxContracts } from './ctx-contracts.mjs';
import { THEME_ACCENTS, THEME_SURFACES } from '../features/theme/theme-model.mjs';
import { PAGE_SCHEMA } from '../core/schema-registry.mjs';
import { execFileSync } from 'node:child_process';

const root = new URL('..', import.meta.url).pathname;
const problems = [];
const spec = readFileSync(join(root, 'SPEC.md'), 'utf8');

for (const doc of ['docs/QA-QC.md', 'docs/STANDARDS.md', 'docs/ARCHITECTURE.md',
  'docs/DECISIONS.md', 'docs/HOW-TO-CHANGE.md', 'docs/MITIGATION-PLAN.md', 'AGENTS.md',
  'CHANGELOG.md', 'CONTRIBUTING.md',
  '.github/pull_request_template.md', '.github/workflows/ci.yml']) {
  if (!existsSync(join(root, doc))) problems.push(`missing binding doc: ${doc}`);
}

const layerRank = { data: 0, core: 1, features: 2, ui: 3, theme: 4 };
function walk(dir) {
  return readdirSync(join(root, dir), { withFileTypes: true })
    .flatMap((e) => e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]);
}
const sources = ['app', 'core', 'data', 'features', 'ui', 'theme', 'tools', 'tests']
  .filter((d) => existsSync(join(root, d))).flatMap(walk)
  .filter((f) => f.endsWith('.mjs'));

// Adjacent-layer rule, not just rank: Data->Data, Core->Core,
// Features/<feature>->Core + same feature, UI->Features/UI,
// Theme->nothing. app/ is the one composition root and may wire
// every production layer. Tools/tests verify production code.
function allowedImport(file, target) {
  const from = file.split('/')[0];
  const to = target.split('/')[0];
  if (from === 'tools' || from === 'tests') return true;
  if (from === 'app') return ['app', 'core', 'data', 'features', 'ui', 'theme'].includes(to);
  if (from === 'data') return to === 'data';
  if (from === 'core') return to === 'core';
  if (from === 'features') {
    if (to === 'core') return true;
    return to === 'features' && file.split('/')[1] === target.split('/')[1]
      && file.split('/').length > 2;
  }
  if (from === 'ui') return to === 'features' || to === 'ui';
  if (from === 'theme') return false;
  return true;
}
function resolveImport(file, specifier) {
  const parts = [...file.split('/').slice(0, -1), ...specifier.split('/')];
  const out = [];
  for (const part of parts) {
    if (part === '..') out.pop();
    else if (part !== '.') out.push(part);
  }
  return out.join('/');
}
for (const file of sources) {
  if (!spec.includes(file)) problems.push(`unregistered source file: ${file}`);
  const text = readFileSync(join(root, file), 'utf8');
  if (!text.startsWith('// PIXIE')) problems.push(`missing unit header: ${file}`);
  if (file.startsWith('features/') && file.split('/').length === 2) {
    problems.push(`loose feature file outside a feature folder: ${file}`);
  }
  for (const specifier of importSpecifiers(text)) {
    if (!specifier.startsWith('.')) continue;
    const target = resolveImport(file, specifier);
    if (!allowedImport(file, target)) {
      problems.push(`layer violation: ${file} imports ${target}`);
    }
  }
}

const allText = listRepoFiles(root)
  .filter((f) => /\.(mjs|js|md|html|css|json|svg|webmanifest|yml)$/.test(f))
  .map((f) => readFileSync(join(root, f), 'utf8')).join('\n');
if (/[\u0600-\u06FF]/.test(allText)) problems.push('non-English script in repository text');
const secretPattern = new RegExp([
  '-----' + 'BEGIN', 'gh' + 'p_[A-Za-z0-9]{20,}',
  'github' + '_pat_[A-Za-z0-9_]{20,}', 's' + 'k-[A-Za-z0-9]{20,}',
  'AK' + 'IA[A-Z0-9]{16}', 'xo' + 'x[baprs]-[A-Za-z0-9-]{10,}',
  'Bear' + 'er\\s+[A-Za-z0-9._-]{24,}',
  '(?:client_secret|access_token|refresh_token)\\s*[:=]\\s*[\'\"][A-Za-z0-9._-]{16,}[\'\"]',
].join('|'));
if (secretPattern.test(allText)) problems.push('secret pattern found');

// Theme is the single visual source. UI/Features/index may use
// semantic classes only: no colors, font rules, pixel sizes, or
// inline styles. Manifest/icon colors must match Theme tokens.
const theme = readFileSync(join(root, 'theme/pixie-theme.css'), 'utf8');
for (const token of ['--pixie-font', '--pixie-bg', '--pixie-text', '--pixie-accent',
  '--pixie-space-1', '--pixie-icon-size', '--pixie-touch-target']) {
  if (!theme.includes(token)) problems.push(`missing theme token: ${token}`);
}
for (const file of [...sources.filter((f) => f.startsWith('ui/') || f.startsWith('features/')), 'index.html']) {
  const text = readFileSync(join(root, file), 'utf8')
    .replace(/<meta name="theme-color"[^>]*>/, ''); // exact Theme-token match checked below
  if (/#[0-9a-fA-F]{3,8}\b|\brgb\(|font-family|font-size|\b\d+(?:\.\d+)?px\b|style\s*=|<style\b/.test(text)) {
    problems.push(`hardcoded visual value outside Theme: ${file}`);
  }
}
problems.push(...analyzeTheme(theme, { accents: THEME_ACCENTS, surfaces: THEME_SURFACES }));
const themeToken = (name, seen = new Set()) => {
  const value = theme.match(new RegExp(`${name}:\\s*([^;]+);`))?.[1]?.trim();
  const ref = /^var\((--pixie-[a-z0-9-]+)\)$/.exec(value ?? '');
  return ref && !seen.has(name) ? themeToken(ref[1], new Set([...seen, name])) : value;
};
const manifest = readFileSync(join(root, 'manifest.webmanifest'), 'utf8');
const entry = readFileSync(join(root, 'index.html'), 'utf8');
const icon = readFileSync(join(root, 'assets/pixie-icon.svg'), 'utf8');
for (const [file, text, token] of [
  ['manifest.webmanifest', manifest, '--pixie-bg'],
  ['index.html', entry, '--pixie-bg'],
  ['assets/pixie-icon.svg', icon, '--pixie-bg'],
  ['assets/pixie-icon.svg', icon, '--pixie-accent'],
  ['assets/pixie-icon.svg', icon, '--pixie-text'],
]) {
  if (!text.includes(themeToken(token))) problems.push(`${file} color does not match Theme ${token}`);
}

// Organized OneDrive scope is exact and enforced in splitPath.
const onedrive = readFileSync(join(root, 'data/onedrive/paths.mjs'), 'utf8');
for (const folder of ['pages', 'tags', 'media', 'records', 'devices', 'trash', 'backups', 'cloud-files']) {
  if (!onedrive.includes(`'${folder}'`)) problems.push(`missing organized OneDrive folder: ${folder}`);
}
if (!onedrive.includes('ONEDRIVE_FOLDERS.includes(segments[0])')) {
  problems.push('OneDrive paths are not restricted to organized folders');
}

const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
{ 
  const decisions = readFileSync(join(root, 'docs/DECISIONS.md'), 'utf8');
  for (const dep of Object.keys(pkg.dependencies ?? {})) {
    if (!decisions.includes(dep)) {
      problems.push(`dependency declared without DECISIONS justification: ${dep}`);
    }
  }
}

// Function registry must match code exactly: every file and
// named function with inputs/outputs/listens-to/hands-to.
const registryPath = join(root, 'docs/FUNCTION-REGISTRY.md');
if (!existsSync(registryPath)) problems.push('missing docs/FUNCTION-REGISTRY.md');
else if (readFileSync(registryPath, 'utf8') !== buildFunctionRegistry(root)) {
  problems.push('function registry drift: run node tools/spec-registry.mjs --write');
}
const registryText = existsSync(registryPath) ? readFileSync(registryPath, 'utf8') : '';
for (const file of listRepoFiles(root)) {
  if (file !== 'docs/FUNCTION-REGISTRY.md'
    && !registryText.includes('## `' + file + '`')) {
    problems.push(`file missing from function registry: ${file}`);
  }
}
// Registry clarity gate: no control-flow statements disguised as
// functions, and every exported symbol is named in the registry.
if (/^\| \d+ \| `(?:if|for|while|switch|catch)`/m.test(registryText)) {
  problems.push('function registry contains bogus control-flow rows');
}
for (const file of listRepoFiles(root).filter((f) => /\.(mjs|js)$/.test(f))) {
  const text = readFileSync(join(root, file), 'utf8');
  const names = new Set(functionsIn(text).map((fn) => fn.name));
  for (const match of text.matchAll(/^export\s+(?:async\s+)?(?:function|class|const|let|var)\s+([A-Za-z_$][\w$]*)/gm)) {
    if (!names.has(match[1])) problems.push(`export missing from function registry: ${file} ${match[1]}`);
  }
}
// DOM id contract: every #id a UI module queries must exist in
// the page that loads it (boot crash on missing #status class).
const domPages = {
  'ui/app.mjs': 'index.html', 'app/sign-in.mjs': 'index.html',
  'app/redirect.mjs': 'auth-redirect.html',
  'app/dropbox-redirect.mjs': 'dropbox-redirect.html',
};
for (const [moduleFile, pageFile] of Object.entries(domPages)) {
  const page = readFileSync(join(root, pageFile), 'utf8');
  const moduleText = readFileSync(join(root, moduleFile), 'utf8');
  const ids = new Set([
    ...[...moduleText.matchAll(/querySelector\(['"]#([\w-]+)['"]\)/g)].map((m) => m[1]),
    ...(moduleFile === 'ui/app.mjs'
      ? [...moduleText.matchAll(/'([a-z][\w-]*)',/g)].map((m) => m[1])
        .filter((id) => page.includes(`id="${id}"`) || id.includes('-'))
      : []),
  ]);
  for (const id of ids) {
    if (moduleFile === 'ui/app.mjs' && !page.includes(`id="${id}"`)
      && !['settings-tab-', 'settings-panel-'].some((prefix) => id.startsWith(prefix))) {
      // app.mjs id list is explicit; only flag ids it dereferences.
      if (!moduleText.includes(`el['${id}']`) && !moduleText.includes(`el.${id}`)) continue;
    }
    if (!page.includes(`id="${id}"`)) {
      problems.push(`DOM id #${id} queried by ${moduleFile} missing from ${pageFile}`);
    }
  }
}

{
  const page = readFileSync(join(root, 'index.html'), 'utf8');
  const elements = readFileSync(join(root, 'ui/app/elements.mjs'), 'utf8');
  for (const match of elements.matchAll(/'([a-z][\w-]*)'/g)) {
    if (!page.includes(`id="${match[1]}"`)) {
      problems.push(`DOM id #${match[1]} in ui/app/elements.mjs missing from index.html`);
    }
  }
}

// Machine-readable contracts: generated file must match code, the
// SPEC registry must be a bijection with shell/source files, the
// dependency matrix must be acyclic and layer-downward, and the
// service-worker shell must equal the entry-page import closure.
const contractsPath = join(root, 'docs/contracts.json');
if (!existsSync(contractsPath)) problems.push('missing docs/contracts.json');
else if (readFileSync(contractsPath, 'utf8') !== contractsText(root)) {
  problems.push('contracts drift: run node tools/contracts.mjs --write');
}
const contracts = buildContracts(root);
{
  const rows = contracts.registry.specRows;
  const source = contracts.registry.sourceFiles;
  if (new Set(rows).size !== rows.length) problems.push('SPEC registry has duplicate rows');
  for (const file of source) if (!rows.includes(file)) problems.push(`SPEC bijection missing row: ${file}`);
  for (const row of rows) if (!source.includes(row)) problems.push(`SPEC bijection extra row: ${row}`);
  const shell = contracts.shell.entries.filter((entry) => entry !== './')
    .map((entry) => entry.replace(/^\.\//, ''));
  if (new Set(shell).size !== shell.length) problems.push('service-worker SHELL has duplicates');
  for (const file of contracts.shell.closure) {
    if (!shell.includes(file)) problems.push(`shell closure missing from SHELL: ${file}`);
  }
  for (const file of shell) {
    if (!contracts.shell.closure.includes(file)) problems.push(`SHELL entry outside closure: ${file}`);
  }
  const { version } = contracts;
  if (version.appVersion !== version.package
      || version.serviceWorkerCache !== version.expectedCache) {
    problems.push(`version contract mismatch: ${JSON.stringify(version)}`);
  }
  for (const [name, file] of Object.entries(contracts.provider.stores)) {
    const text = readFileSync(join(root, file), 'utf8');
    for (const method of contracts.provider.methods) {
      if (!new RegExp(`\\b${method}\\b`).test(text)) {
        problems.push(`provider ${name} missing contract method ${method}`);
      }
    }
  }
  for (const [name, value] of Object.entries(contracts.caches.onedrive)) {
    if (!Number.isFinite(value) || value <= 0) problems.push(`cache contract ${name} must be positive`);
  }
  // Dependency matrix: no cycles; production layers point down
  // only (tools/tests may import production code to verify it).
  const rank = { data: 0, core: 1, features: 2, ui: 3, theme: 4, app: 5 };
  const visiting = new Set();
  const visited = new Set();
  const visit = (file, trail) => {
    if (visiting.has(file)) {
      problems.push(`dependency cycle: ${[...trail, file].join(' -> ')}`);
      return;
    }
    if (visited.has(file)) return;
    visiting.add(file);
    for (const target of contracts.dependencies[file] ?? []) {
      const fromLayer = contracts.layers[file];
      const toLayer = contracts.layers[target];
      if (rank[fromLayer] !== undefined && rank[toLayer] !== undefined
          && !allowedImport(file, target)) {
        problems.push(`layer violation: ${file} imports ${target}`);
      }
      if (contracts.dependencies[target]) visit(target, [...trail, file]);
    }
    visiting.delete(file);
    visited.add(file);
  };
  for (const file of Object.keys(contracts.dependencies)) visit(file, []);
}

// Enforcement integrity: forgetting the mitigation plan must
// not pass silently, and weakening the enforcement chain in
// the same change must fail here. CI content, package scripts,
// seeded gate tests, and binding references are exact.
{
  const ci = existsSync(join(root, '.github/workflows/ci.yml')) ? readFileSync(join(root, '.github/workflows/ci.yml'), 'utf8') : '';
  for (const needle of ['pull_request:', 'branches: [live-0.6.57]',
    'test-and-check:', 'run: npm run verify', 'run: npm run e2e',
    'permissions:', 'contents: read']) {
    if (!ci.includes(needle)) problems.push(`CI enforcement weakened: missing ${needle}`);
  }
  const expectedScripts = {
    check: 'node tools/check.mjs',
    e2e: 'node tools/e2e.mjs',
    test: 'node --test',
    verify: 'npm test && npm run check',
  };
  for (const [name, command] of Object.entries(expectedScripts)) {
    if (pkg.scripts?.[name] !== command) {
      problems.push(`package script weakened: ${name}`);
    }
  }
  const seedTests = readFileSync(join(root, 'tests/mitigation-gate.test.mjs'), 'utf8');
  if (!seedTests.includes('analyzeMitigation')) {
    problems.push('mitigation seeded-violation tests missing');
  }
  const prSeedTests = readFileSync(join(root, 'tests/pr-gate.test.mjs'), 'utf8');
  if (!prSeedTests.includes('analyzePr')) {
    problems.push('PR gate seeded-violation tests missing');
  }
  const template = existsSync(join(root, '.github/pull_request_template.md')) ? readFileSync(join(root, '.github/pull_request_template.md'), 'utf8') : '';
  for (const needle of ['Mitigation:', 'Evidence:', 'Gate change:', 'QA/QC gate']) {
    if (!template.includes(needle)) problems.push(`PR template missing enforced clause: ${needle}`);
  }
  for (const doc of ['AGENTS.md', 'CONTRIBUTING.md', 'docs/QA-QC.md']) {
    if (!existsSync(join(root, doc)) || !readFileSync(join(root, doc), 'utf8').includes('MITIGATION-PLAN')) {
      problems.push(`mitigation plan not bound from ${doc}`);
    }
  }
  const owners = existsSync(join(root, '.github/CODEOWNERS'))
    ? readFileSync(join(root, '.github/CODEOWNERS'), 'utf8') : '';
  for (const path of ['/tools/', '/.github/', '/package.json', '/docs/MITIGATION-PLAN.md', '/docs/QA-QC.md', '/AGENTS.md']) {
    if (!owners.includes(path)) problems.push(`enforcement path without CODEOWNERS: ${path}`);
  }
}


// Documentation quality: latest changelog template, no personal
// names, HOW-TO order, canonical PR template, SPEC row quality.
{
  const changelog = existsSync(join(root, 'CHANGELOG.md')) ? readFileSync(join(root, 'CHANGELOG.md'), 'utf8') : '';
  const latest = changelog.split(/^## /m)[1] ?? '';
  if (!latest.startsWith(`${pkg.version} `)) {
    problems.push(`latest CHANGELOG entry does not match package version ${pkg.version}`);
  }
  for (const field of ['What:', 'Why:', 'Layer:', 'User impact:', 'Tests/QA:', 'Evidence level:']) {
    if (!latest.includes(field)) problems.push(`latest CHANGELOG entry missing template field: ${field}`);
  }
  const personal = new RegExp(['Jar' + 'vis', 'Hos' + 'sam'].join('|'));
  for (const file of listRepoFiles(root)) {
    if (/\.(md|mjs|js|html|css|json|yml)$/.test(file)
        && personal.test(readFileSync(join(root, file), 'utf8'))) {
      problems.push(`personal name in repository file: ${file}`);
    }
  }
  const howTo = existsSync(join(root, 'docs/HOW-TO-CHANGE.md')) ? readFileSync(join(root, 'docs/HOW-TO-CHANGE.md'), 'utf8') : '';
  const steps = [...howTo.matchAll(/^(\d+)\. \*\*/gm)].map((m) => Number(m[1]));
  if (steps.join(',') !== steps.map((_, i) => i + 1).join(',')
      || !howTo.includes('1. **Mitigation plan first.**')) {
    problems.push('HOW-TO-CHANGE steps must start with mitigation and number sequentially');
  }
  const template = existsSync(join(root, '.github/pull_request_template.md')) ? readFileSync(join(root, '.github/pull_request_template.md'), 'utf8') : '';
  for (const label of QA_QC_LABELS) {
    if (!template.includes(label)) problems.push(`PR template missing canonical QA/QC clause: ${label}`);
  }
  // Registry rows must be semantic and complete: no truncation
  // ellipsis, no generic purpose/hands-to filler.
  for (const generic of ['…', 'document / asset (see file)', 'entry point / reader',
    'nothing (leaf / document)', 'layer behavior owned by this module']) {
    if (registryText.includes(generic)) {
      problems.push(`function registry contains generic/truncated text: ${generic}`);
    }
  }
  if (spec.includes('layer behavior owned by this module')) {
    problems.push('SPEC row has generic affects text');
  }
  // Docs truth: schema version and current navigation/ctx shape.
  const standards = existsSync(join(root, 'docs/STANDARDS.md')) ? readFileSync(join(root, 'docs/STANDARDS.md'), 'utf8') : '';
  if (!standards.includes(`page schema ${PAGE_SCHEMA}`)) {
    problems.push(`docs/STANDARDS.md does not state current page schema ${PAGE_SCHEMA}`);
  }
  const architecture = existsSync(join(root, 'docs/ARCHITECTURE.md')) ? readFileSync(join(root, 'docs/ARCHITECTURE.md'), 'utf8') : '';
  for (const needle of ['sidebar', 'bottom bar', 'ctx-contract', 'browserStorage']) {
    if (!architecture.toLowerCase().includes(needle.toLowerCase())) {
      problems.push(`docs/ARCHITECTURE.md does not describe current ${needle}`);
    }
  }
  if (/top-right\s+user icon/i.test(architecture)) {
    problems.push('docs/ARCHITECTURE.md still describes the removed top-right user icon');
  }
  const specRows = [...spec.matchAll(/^\| `([^`]+)` \| ([^|]+) \| ([^|]+) \| ([^|]+) \| ([^|]+) \|$/gm)];
  const rank = { data: 0, core: 1, features: 2, ui: 3, theme: 4, app: 5, tools: 6, tests: 7 };
  let lastRank = -1;
  for (const [, file, fn, , appears, affects] of specRows) {
    if (fn.trim().length > 430) problems.push(`SPEC row is a changelog, not a contract: ${file}`);
    if (/Division audit|One responsibility; change stays/.test(`${appears} ${affects}`)) {
      problems.push(`SPEC row has generic division text: ${file}`);
    }
    const r = rank[file.split('/')[0]] ?? 8;
    if (r < lastRank) problems.push(`SPEC rows out of layer order at: ${file}`);
    lastRank = Math.max(lastRank, r);
  }
}

// Mandatory mitigation gate: taxonomy M01-M17 plus unknown-case
// protocol. Seeded-violation tests prove each guard can fail.
{
  const texts = new Map(listRepoFiles(root)
    .map((file) => [file, readFileSync(join(root, file), 'utf8')]));
  problems.push(...analyzeMitigation(texts));
  problems.push(...analyzeCtxContracts(texts));
}

// Test integrity: no skipped, focused, or todo tests may merge.
for (const file of sources.filter((f) => f.startsWith('tests/'))) {
  const text = readFileSync(join(root, file), 'utf8');
  if (/\b(?:test|it|describe)\.(?:skip|only|todo)\b|\bx(?:it|describe)\s*\(/.test(text)) {
    problems.push(`skipped/focused/todo test present: ${file}`);
  }
}

// Enforced QA/QC on every pull request: the required CI check
// itself reads the PR body and diff, so forgetting the clauses
// fails merge. Local runs without a PR event rely on the
// seeded analyzer tests above.
if (process.env.GITHUB_EVENT_NAME === 'push' && process.env.GITHUB_EVENT_PATH) {
  try {
    const event = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8'));
    problems.push(...analyzePush({
      ref: event.ref ?? '', message: event.head_commit?.message ?? '',
    }).map((problem) => `push gate: ${problem}`));
  } catch (error) {
    problems.push(`push gate could not verify this push: ${error.message}`);
  }
}
if (process.env.GITHUB_EVENT_NAME === 'pull_request' && process.env.GITHUB_EVENT_PATH) {
  try {
    const event = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8'));
    const baseRef = event.pull_request.base.ref;
    const headRef = event.pull_request.head.ref;
    execFileSync('git', ['fetch', '--no-tags', '--depth=50', 'origin',
      `${baseRef}:refs/prgate/base`, `${headRef}:refs/prgate/head`],
    { cwd: root, stdio: 'pipe' });
    const diff = execFileSync('git', ['diff', '--name-status',
      'refs/prgate/base...refs/prgate/head'], { cwd: root, encoding: 'utf8' });
    const changed = diff.trim().split('\n').filter(Boolean).map((line) => {
      const [status, ...rest] = line.split('\t');
      return { status: status[0], path: rest[rest.length - 1] };
    });
    const basePkg = JSON.parse(execFileSync('git', ['show', 'refs/prgate/base:package.json'],
      { cwd: root, encoding: 'utf8' }));
    problems.push(...analyzePr({
      body: event.pull_request.body ?? '', changed,
      baseVersion: basePkg.version, headVersion: pkg.version,
    }).map((problem) => `PR gate: ${problem}`));
  } catch (error) {
    problems.push(`PR gate could not verify this pull request: ${error.stderr?.toString().slice(-500) || error.message}`);
  }
}

if (problems.length) {
  console.error('PIXIE GATE FAILED — fix your work before merge/publish:\n' + problems.map((p) => `- ${p}`).join('\n'));
  process.exit(1);
}
console.log(`check green: ${sources.length} source files registered, layers clean, mitigation gate clean`);
