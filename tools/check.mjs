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

const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
if (pkg.dependencies && Object.keys(pkg.dependencies).length) {
  problems.push('dependency declared without DECISIONS justification');
}

if (problems.length) {
  console.error('check failed:\n' + problems.map((p) => `- ${p}`).join('\n'));
  process.exit(1);
}
console.log(`check green: ${sources.length} source files registered, layers clean`);
