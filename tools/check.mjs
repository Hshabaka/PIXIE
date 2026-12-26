// PIXIE publish gate. Blocks on: unregistered source file,
// reverse layer dependency, secret pattern, non-English script,
// missing binding docs, unjustified dependency.
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const root = new URL('..', import.meta.url).pathname;
const problems = [];
const spec = readFileSync(join(root, 'SPEC.md'), 'utf8');

for (const doc of ['docs/QA-QC.md', 'docs/STANDARDS.md', 'docs/ARCHITECTURE.md',
  'docs/DECISIONS.md', 'docs/HOW-TO-CHANGE.md', 'CHANGELOG.md', 'CONTRIBUTING.md',
  '.github/pull_request_template.md', '.github/workflows/ci.yml']) {
  if (!existsSync(join(root, doc))) problems.push(`missing binding doc: ${doc}`);
}

const layerRank = { data: 0, core: 1, features: 2, ui: 3, theme: 4 };
function walk(dir) {
  return readdirSync(join(root, dir), { withFileTypes: true })
    .flatMap((e) => e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]);
}
const sources = ['core', 'data', 'features', 'ui', 'theme', 'tools', 'tests']
  .filter((d) => existsSync(join(root, d))).flatMap(walk)
  .filter((f) => f.endsWith('.mjs'));

for (const file of sources) {
  if (!spec.includes(file)) problems.push(`unregistered source file: ${file}`);
  const text = readFileSync(join(root, file), 'utf8');
  if (!text.startsWith('// PIXIE')) problems.push(`missing unit header: ${file}`);
  const layer = file.split('/')[0];
  for (const match of text.matchAll(/from\s+'\.\.\/(\w+)\//g)) {
    if (layerRank[match[1]] > layerRank[layer]) {
      problems.push(`reverse dependency: ${file} imports ${match[1]}`);
    }
  }
}

const allText = [...sources, 'README.md', 'SPEC.md', 'CHANGELOG.md']
  .map((f) => readFileSync(join(root, f), 'utf8')).join('\n');
if (/[\u0600-\u06FF]/.test(allText)) problems.push('non-English script in repository text');
const secretPattern = new RegExp(['-----' + 'BEGIN', 'gh' + 'p_[A-Za-z0-9]{20,}', 's' + 'k-[A-Za-z0-9]{20,}'].join('|'));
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
const themeToken = (name) => theme.match(new RegExp(`${name}:\\s*([^;]+);`))?.[1]?.trim();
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
const onedrive = readFileSync(join(root, 'data/onedrive-store.mjs'), 'utf8');
for (const folder of ['pages', 'tags', 'media', 'records', 'devices', 'trash', 'backups', 'cloud-files']) {
  if (!onedrive.includes(`'${folder}'`)) problems.push(`missing organized OneDrive folder: ${folder}`);
}
if (!onedrive.includes('ONEDRIVE_FOLDERS.includes(segments[0])')) {
  problems.push('OneDrive paths are not restricted to organized folders');
}

const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
if (pkg.dependencies && Object.keys(pkg.dependencies).length) {
  problems.push('dependency declared without DECISIONS justification');
}

if (problems.length) {
  console.error('check failed:\n' + problems.map((p) => `- ${p}`).join('\n'));
  process.exit(1);
}
console.log(`check green: ${sources.length} source files registered, layers clean`);
