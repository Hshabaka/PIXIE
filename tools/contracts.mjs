// PIXIE tools: machine-readable contracts registry.
// Generates docs/contracts.json from code, never by hand:
// - SPEC registry bijection (one row per shell/source file, no
//   duplicates, no missing/extra rows)
// - dependency matrix (imports resolved to repo files, layer of
//   each file, reverse/cycle detection in tools/check.mjs)
// - PWA shell completeness (import/asset closure of the three
//   entry pages equals service-worker SHELL, no missing/extra)
// - version contracts (package, APP_VERSION, service-worker cache)
// - provider methods, OneDrive cache expiry/version, record schemas
// Regenerate with: node tools/contracts.mjs --write
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { functionsIn, importSpecifiers, listRepoFiles } from './spec-registry.mjs';
import { PROVIDER_CAPABILITIES, PROVIDER_METHODS } from '../data/provider-contract.mjs';
import { ONEDRIVE_CACHE_CONTRACT, ONEDRIVE_FOLDERS } from '../data/onedrive-store.mjs';
import { RECORD_SCHEMAS } from '../core/schema-registry.mjs';

const LAYERS = ['data', 'core', 'features', 'ui', 'theme', 'app', 'tools', 'tests'];
export function layerOf(file) {
  const head = file.split('/')[0];
  return LAYERS.includes(head) ? head : 'shell';
}
function normalizePath(path) {
  return path.split('/').reduce((parts, part) => {
    if (part === '..') parts.pop();
    else if (part !== '.') parts.push(part);
    return parts;
  }, []).join('/');
}
export function importsOf(file, text) {
  return importSpecifiers(text)
    .filter((specifier) => specifier.startsWith('.'))
    .map((specifier) => normalizePath(join(file, '..', specifier)))
    .sort();
}
export function specRows(specText) {
  return [...specText.matchAll(/^\| `([^`]+)` \|/gm)].map((match) => match[1]);
}
export function shellEntries(serviceWorkerText) {
  const block = /const SHELL = \[([\s\S]*?)\];/.exec(serviceWorkerText)?.[1] ?? '';
  return [...block.matchAll(/'([^']+)'/g)].map((match) => match[1]);
}
export function shellClosure(root, texts) {
  const seen = new Set();
  const queue = ['index.html', 'auth-redirect.html', 'dropbox-redirect.html'];
  while (queue.length) {
    const file = queue.shift();
    if (seen.has(file) || !texts.has(file)) continue;
    seen.add(file);
    const text = texts.get(file);
    const refs = [
      ...importsOf(file, text),
      ...[...text.matchAll(/(?:src|href)="\.\/([^"]+)"/g)].map((match) => match[1]),
    ];
    for (const ref of refs) if (!seen.has(ref)) queue.push(ref);
  }
  return [...seen].sort();
}
export function buildContracts(root) {
  const files = listRepoFiles(root);
  const texts = new Map(files.map((file) => [file, readFileSync(join(root, file), 'utf8')]));
  const rows = specRows(texts.get('SPEC.md'));
  const dependencies = {};
  for (const file of files) {
    if (!/\.(mjs|js)$/.test(file)) continue;
    dependencies[file] = importsOf(file, texts.get(file));
  }
  const pkg = JSON.parse(texts.get('package.json'));
  const appVersion = /APP_VERSION = '([^']+)'/.exec(texts.get('app/app-version.mjs'))?.[1] ?? null;
  const cacheName = /const CACHE = '([^']+)'/.exec(texts.get('service-worker.js'))?.[1] ?? null;
  return {
    generatedBy: 'tools/contracts.mjs',
    version: {
      package: pkg.version,
      appVersion,
      serviceWorkerCache: cacheName,
      expectedCache: `pixie-shell-v${pkg.version}`,
    },
    registry: {
      specRows: rows,
      sourceFiles: files.filter((file) => /\.(mjs|js|html|css|webmanifest|svg)$/.test(file)),
      audit: {
        repositoryFiles: files.length,
        functionRegistryFiles: files.length - 1,
        namedFunctionsMethodsValues: files
          .filter((file) => /\.(mjs|js)$/.test(file))
          .reduce((sum, file) => sum + functionsIn(texts.get(file)).length, 0),
        specRows: rows.length,
        scope: 'SPEC one row per shell/source file; FUNCTION-REGISTRY every repository file except itself; contracts layers/dependencies for every file/code file',
      },
    },
    layers: Object.fromEntries(files.map((file) => [file, layerOf(file)])),
    dependencies,
    shell: {
      entries: shellEntries(texts.get('service-worker.js')),
      closure: shellClosure(root, texts),
    },
    provider: {
      methods: [...PROVIDER_METHODS],
      capabilities: { ...PROVIDER_CAPABILITIES },
      stores: {
        onedrive: 'data/onedrive-store.mjs',
        dropbox: 'data/dropbox-store.mjs',
        memory: 'tests/memory-store.mjs',
      },
    },
    caches: {
      serviceWorker: {
        name: cacheName,
        policy: 'versioned-atomic-shell; activate deletes other caches; provider/auth data never cached',
      },
      onedrive: { ...ONEDRIVE_CACHE_CONTRACT },
      lifecycle: 'revision-keyed; pruned to latest scoped listing',
      ledger: 'latest 1000 entries with monotonic sequence/dropped count',
    },
    onedriveFolders: [...ONEDRIVE_FOLDERS],
    recordSchemas: JSON.parse(JSON.stringify(RECORD_SCHEMAS)),
    accountBinding: {
      providers: ['microsoft', 'dropbox'],
      quarantine: 'per-provider; no sync, mirror, automation, or erase until explicit choice; unknown identity and binding-storage failure fail closed',
      gate: 'identity rechecked inside the cross-tab operation lock before every cloud operation, including background acknowledgement/tag refresh',
    },
    hosting: 'free GitHub Pages, no custom domain; shared-origin trust boundary documented',
    surfaceOrder: 'PWA foundation, foundation review, shape (outliner primary, graph secondary, later), Android then local HTML last',
    snapshotRetention: {
      destructive: true,
      requiresApproval: false,
      policy: 'latest 4 weekly + monthly 6; incomplete-deletion coverage always kept',
      automation: 'Friday 09:00 local snapshot with catch-up on open/online/focus, no duplicate when the week already landed, then automatic guarded cleanup (blocked visibly by a lagging device, retried later)',
    },
  };
}
export function contractsText(root) {
  return `${JSON.stringify(buildContracts(root), null, 2)}\n`;
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = new URL('..', import.meta.url).pathname;
  if (process.argv.includes('--write')) {
    writeFileSync(join(root, 'docs/contracts.json'), contractsText(root));
    console.log('docs/contracts.json regenerated');
  } else {
    console.log(contractsText(root));
  }
}
