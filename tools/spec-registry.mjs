// PIXIE tools: generated function registry.
// Every repository file and every named function/method is listed
// with its kind, line, inputs, return expressions, what it listens
// to (imports, DOM ids, events), and what it hands to (importers).
// tools/check.mjs regenerates this in memory and blocks on drift,
// bogus control-flow rows, or a missing exported symbol.
// Regenerate with: node tools/spec-registry.mjs --write
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const SKIP = new Set(['.git', 'node_modules']);
const CONTROL = new Set(['if', 'for', 'while', 'switch', 'catch', 'return', 'typeof', 'new', 'await', 'yield', 'else', 'do']);
export function listRepoFiles(root) {
  const walk = (dir) => readdirSync(dir, { withFileTypes: true })
    .filter((entry) => !SKIP.has(entry.name))
    .flatMap((entry) => entry.isDirectory()
      ? walk(join(dir, entry.name))
      : [relative(root, join(dir, entry.name))]);
  return walk(root).sort();
}

export function importSpecifiers(text) {
  return [...new Set([...text.matchAll(/(?:from\s*|import\s*\(\s*|import\s+|export\s+[^'";]*?from\s*)['"]([^'"]+)['"]/g)]
    .map((match) => match[1]))];
}
// Blank comments and string/template contents (same length) so
// return scanning never reports comment or string fragments.
function maskNonCode(text) {
  const out = [...text];
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]; const next = text[i + 1];
    if (ch === '/' && next === '/') {
      while (i < text.length && text[i] !== '\n') { out[i] = ' '; i += 1; }
    } else if (ch === '/' && next === '*') {
      const end = text.indexOf('*/', i + 2);
      const stop = end < 0 ? text.length : end + 2;
      for (; i < stop; i += 1) if (text[i] !== '\n') out[i] = ' ';
      i -= 1;
    } else if (ch === "'" || ch === '"' || ch === '`') {
      out[i] = ' '; i += 1;
      while (i < text.length && text[i] !== ch) {
        if (text[i] === '\\') { out[i] = ' '; i += 1; }
        if (i < text.length && text[i] !== '\n') out[i] = ' ';
        i += 1;
      }
      if (i < text.length) out[i] = ' ';
    }
  }
  return out.join('');
}
// No truncation: a registry row that hides its tail with an
// ellipsis is not a contract a reader can trace. Long rows wrap.
function clean(value) {
  return String(value ?? '').replaceAll('|', '\\|').replace(/\s+/g, ' ').trim() || '—';
}
function lineAt(text, index) {
  return text.slice(0, index).split('\n').length;
}
// Scan a bracketed region starting at text[start] (the opener),
// honouring strings, template literals, and comments. Returns the
// index just past the matching closer, or text.length.
function scanBalanced(text, start, open, close) {
  let depth = 0;
  for (let i = start; i < text.length; i += 1) {
    const ch = text[i];
    const next = text[i + 1];
    if (ch === '/' && next === '/') { while (i < text.length && text[i] !== '\n') i += 1; continue; }
    if (ch === '/' && next === '*') { i = text.indexOf('*/', i + 2); if (i < 0) return text.length; i += 1; continue; }
    if (ch === "'" || ch === '"' || ch === '`') {
      i += 1;
      while (i < text.length && text[i] !== ch) { if (text[i] === '\\') i += 1; i += 1; }
      continue;
    }
    if (ch === open) depth += 1;
    else if (ch === close) { depth -= 1; if (depth === 0) return i + 1; }
  }
  return text.length;
}
function paramsAt(text, openIndex) {
  if (openIndex < 0 || text[openIndex] !== '(') return { inputs: 'none', end: openIndex };
  const end = scanBalanced(text, openIndex, '(', ')');
  return { inputs: clean(text.slice(openIndex + 1, end - 1) || 'none', 300), end };
}
// Return expressions belonging to this body only: comments and
// strings are masked, and nested function/arrow bodies are
// skipped so a callback return is never claimed by its parent.
function returnsIn(body) {
  const masked = maskNonCode(body);
  const found = [];
  let depth = 0;
  for (let i = 0; i < masked.length; i += 1) {
    const ch = masked[i];
    if (ch === '{') { depth += 1; continue; }
    if (ch === '}') { depth -= 1; continue; }
    const nested = /^\bfunction\b/.test(masked.slice(i, i + 9))
      || masked.startsWith('=>', i);
    if (nested && depth >= 1) {
      const brace = masked.indexOf('{', i);
      const semi = masked.indexOf(';', i);
      if (brace >= 0 && (semi < 0 || brace < semi)) {
        i = scanBalanced(masked, brace, '{', '}') - 1;
        continue;
      }
    }
    if (/^return\b/.test(masked.slice(i, i + 7))
        && !/[\w$]/.test(masked[i - 1] ?? '')) {
      const rest = masked.slice(i + 6);
      const value = clean(/^\s*([^;\n]*)?/.exec(rest)?.[1]
        || 'undefined (bare return)');
      if (!found.includes(value)) found.push(value);
      if (found.length >= 4) break;
      i += 6;
    }
  }
  return found.length ? found.join(' ; ') : 'none (side effect)';
}
function bodyAfter(text, from) {
  const brace = text.indexOf('{', from);
  if (brace < 0 || brace - from > 300) return '';
  return text.slice(brace, scanBalanced(text, brace, '{', '}'));
}

export function functionsIn(text) {
  const found = [];
  const seen = new Set();
  const add = (entry) => {
    if (!entry.name || CONTROL.has(entry.name)) return;
    const key = `${entry.name}@${entry.index}`;
    if (seen.has(key)) return;
    seen.add(key);
    found.push(entry);
  };
  const declaration = (kind) => (match) => {
    const exported = Boolean(match[1]);
    const name = match[2];
    const open = text.indexOf('(', match.index + match[0].indexOf(name) + name.length);
    const { inputs, end } = paramsAt(text, open);
    add({
      name, kind, exported, index: match.index, line: lineAt(text, match.index),
      inputs, output: returnsIn(bodyAfter(text, end)),
    });
  };
  for (const match of text.matchAll(/^[ \t]*(export\s+(?:default\s+)?)?(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)\s*\(/gm)) {
    declaration('function')(match);
  }
  // const/let/var name = (async) (...) => ... | function (...) {...}
  for (const match of text.matchAll(/^[ \t]*(export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?(\(|function\b|[A-Za-z_$][\w$]*\s*=>)/gm)) {
    const tail = match[3];
    if (tail === '(') {
      // `const x = (await f(async () => ...))` is a value, not a
      // function: only a parameter list followed by => counts.
      const open = text.indexOf('(', match.index + match[0].length - 1);
      const { end } = paramsAt(text, open);
      if (!/^\s*=>/.test(text.slice(end, end + 8))) continue;
    }
    if (tail === '(' || tail === 'function') {
      const open = text.indexOf('(', match.index + match[0].length - (tail === '(' ? 1 : 0));
      const { inputs, end } = paramsAt(text, open);
      const arrow = text.indexOf('=>', end);
      const brace = text.indexOf('{', end);
      const output = tail === 'function' || (brace >= 0 && brace < arrow + 4)
        ? returnsIn(bodyAfter(text, end))
        : clean(text.slice(arrow + 2, text.indexOf('\n', arrow) < 0 ? text.length : text.indexOf('\n', arrow)));
      add({
        name: match[2], kind: 'arrow/function value', exported: Boolean(match[1]),
        index: match.index, line: lineAt(text, match.index), inputs, output,
      });
    } else {
      add({
        name: match[2], kind: 'arrow/function value', exported: Boolean(match[1]),
        index: match.index, line: lineAt(text, match.index),
        inputs: tail.replace(/\s*=>$/, ''), output: 'arrow expression (see source line)',
      });
    }
  }
  // Object/class shorthand methods and property arrows. The name
  // must start the (indented) line, which excludes if/for/while.
  for (const match of text.matchAll(/^[ \t]{2,}(?:async\s+)?([A-Za-z_$][\w$]*)\s*\(/gm)) {
    if (CONTROL.has(match[1])) continue;
    const open = text.indexOf('(', match.index);
    const { inputs, end } = paramsAt(text, open);
    if (!/^\s*\{/.test(text.slice(end, end + 8))) continue;
    add({
      name: match[1], kind: 'method', exported: false, index: match.index,
      line: lineAt(text, match.index), inputs, output: returnsIn(bodyAfter(text, end)),
    });
  }
  for (const match of text.matchAll(/^[ \t]{2,}([A-Za-z_$][\w$]*)\s*:\s*(?:async\s*)?\(/gm)) {
    const open = text.indexOf('(', match.index);
    const { inputs, end } = paramsAt(text, open);
    const after = text.slice(end, end + 40);
    const arrowAt = after.indexOf('=>');
    let output;
    if (arrowAt >= 0 && !/^\s*\{/.test(after.slice(arrowAt + 2))) {
      const exprStart = end + arrowAt + 2;
      const lineEnd = text.indexOf('\n', exprStart);
      output = clean(text.slice(exprStart, lineEnd < 0 ? text.length : lineEnd)
        .replace(/,\s*$/, ''), 160);
    } else {
      output = returnsIn(bodyAfter(text, end));
    }
    add({
      name: match[1], kind: 'property function', exported: false, index: match.index,
      line: lineAt(text, match.index), inputs, output,
    });
  }
  for (const match of text.matchAll(/^[ \t]*(export\s+(?:default\s+)?)?class\s+([A-Za-z_$][\w$]*)/gm)) {
    add({
      name: match[2], kind: 'class', exported: Boolean(match[1]), index: match.index,
      line: lineAt(text, match.index), inputs: 'constructor (see methods)',
      output: 'instance',
    });
  }
  // Exported non-function values are registered as values, never
  // disguised as functions.
  for (const match of text.matchAll(/^export\s+(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*([^\n;]*)/gm)) {
    if (found.some((fn) => fn.name === match[1] && fn.index === match.index)) continue;
    add({
      name: match[1], kind: 'exported value', exported: true, index: match.index,
      line: lineAt(text, match.index), inputs: 'none',
      output: clean(match[2]),
    });
  }
  for (const match of text.matchAll(/^export\s*\{([^}]+)\}/gm)) {
    for (const part of match[1].split(',')) {
      const name = part.trim().split(/\s+as\s+/).pop()?.trim();
      if (!name || found.some((fn) => fn.name === name)) continue;
      add({
        name, kind: 're-export', exported: true, index: match.index,
        line: lineAt(text, match.index), inputs: 'see origin module',
        output: 'see origin module',
      });
    }
  }
  return found.sort((a, b) => a.index - b.index);
}

function normalizePath(path) {
  return path.split('/').reduce((parts, part) => {
    if (part === '..') parts.pop();
    else if (part !== '.') parts.push(part);
    return parts;
  }, []).join('/');
}
function specPurpose(specText, file) {
  const row = specText.split('\n').find((line) => line.startsWith(`| \`${file}\` |`));
  if (!row) return null;
  const cells = row.split('|').map((cell) => cell.trim());
  return clean(cells[2]);
}
const FILE_PURPOSES = {
  '.github/workflows/ci.yml': 'CI workflow: test, publish gate and browser E2E on every pull request and on pushes to the live branch',
  '.github/CODEOWNERS': 'Code ownership: enforcement paths require the owner review',
  '.github/pull_request_template.md': 'Pull request template carrying the mandatory QA/QC clauses the PR gate reads',
  'docs/contracts.json': 'Generated machine-readable contracts: registry bijection, dependency matrix, shell closure, versions, provider and schema contracts',
  'package.json': 'Package manifest: name, version and the test/check/e2e/verify scripts; zero dependencies',
  'manifest.webmanifest': 'PWA manifest: install identity, icons and theme colours matching Theme tokens',
  'assets/pixie-icon.svg': 'PIXIE PWA icon artwork, colours matching Theme tokens',
};
function purposeOf(file, specText, text) {
  return specPurpose(specText, file) ?? FILE_PURPOSES[file]
    ?? headerPurpose(text)
    ?? `${file} (no header or SPEC purpose recorded)`;
}
function handsFallback(file) {
  if (file.endsWith('.html')) return 'browser entry point (loaded by URL, no code importer)';
  if (file.endsWith('.md')) return 'reader of the repository documentation (no code importer)';
  if (file.endsWith('.yml')) return 'GitHub Actions runner (no code importer)';
  if (file.endsWith('.css')) return 'entry pages via stylesheet link (no code importer)';
  return 'entry point or external reader (no code importer in this repository)';
}
function headerPurpose(text) {
  const lines = [];
  for (const line of text.split('\n').slice(0, 12)) {
    const match = /^\s*(?:\/\/|<!--|#|\/\*|\*)\s?(.*)$/.exec(line);
    if (!match) break;
    lines.push(match[1].replace(/-->$/, '').trim());
  }
  return lines.length ? clean(lines.join(' ')) : null;
}

export function buildFunctionRegistry(root) {
  const files = listRepoFiles(root)
    .filter((file) => file !== 'docs/FUNCTION-REGISTRY.md');
  const texts = new Map(files.map((file) => [file, readFileSync(join(root, file), 'utf8')]));
  const specText = texts.get('SPEC.md') ?? '';
  const importsOf = new Map();
  const importedBy = new Map(files.map((file) => [file, []]));
  for (const [file, text] of texts) {
    const imports = importSpecifiers(text);
    importsOf.set(file, imports);
    for (const specifier of imports) {
      if (!specifier.startsWith('.')) continue;
      const target = normalizePath(join(file, '..', specifier));
      if (importedBy.has(target) && !importedBy.get(target).includes(file)) importedBy.get(target).push(file);
    }
  }
  let functionCount = 0;
  const sections = [];
  for (const file of files) {
    const text = texts.get(file);
    const domIds = [...new Set([
      ...[...text.matchAll(/querySelector(?:All)?\(['"`]#([\w-]+)['"`]\)/g)].map((m) => `#${m[1]}`),
      ...[...text.matchAll(/getElementById\(['"`]([\w-]+)['"`]\)/g)].map((m) => `#${m[1]}`),
    ])];
    const events = [...new Set([...text.matchAll(/addEventListener\(['"`]([\w-]+)['"`]/g)].map((m) => m[1]))];
    const listens = [
      ...(importsOf.get(file) ?? []),
      ...domIds,
      ...events.map((event) => `event:${event}`),
    ];
    const functions = /\.(mjs|js)$/.test(file) ? functionsIn(text) : [];
    functionCount += functions.length;
    sections.push(`## \`${file}\``, '');
    sections.push(`- Purpose: ${purposeOf(file, specText, text)}`);
    sections.push(`- Listens to: ${clean(listens.join(', ') || 'none (no imports, DOM ids, or events)')}`);
    sections.push(`- Hands to: ${clean(importedBy.get(file).join(', ') || handsFallback(file))}`);
    if (functions.length) {
      sections.push('', '| Line | Name | Kind | Exported | Inputs | Return expressions found |',
        '|---:|---|---|---|---|---|');
      for (const fn of functions) {
        sections.push(`| ${fn.line} | \`${fn.name}\` | ${fn.kind} | ${fn.exported ? 'yes' : 'internal'} | ${clean(fn.inputs, 300)} | ${clean(fn.output, 300)} |`);
      }
    } else {
      sections.push(`- Functions: none (${file.endsWith('.css') ? 'stylesheet rules, no functions'
      : file.endsWith('.html') ? 'markup, behaviour lives in its module'
      : file.endsWith('.md') ? 'documentation'
      : 'no named functions in this file'})`);
    }
    sections.push('');
  }
  return [
    '# PIXIE — Function Registry (generated)',
    '',
    'Generated by `tools/spec-registry.mjs`; do not edit by hand.',
    `Coverage: ${files.length} repository files (this registry excluded), ${functionCount} named functions/methods/values.`,
    'For every file: purpose (SPEC row or file header), what it',
    'listens to (imports, DOM ids, events), what it hands to',
    '(importers), and every named function with line, kind, inputs,',
    'and the return expressions literally found in its body.',
    '`tools/check.mjs` blocks on drift or bogus control-flow rows.',
    '',
    ...sections,
  ].join('\n');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = new URL('..', import.meta.url).pathname;
  const registry = buildFunctionRegistry(root);
  if (process.argv.includes('--write')) {
    writeFileSync(join(root, 'docs/FUNCTION-REGISTRY.md'), registry);
    console.log('docs/FUNCTION-REGISTRY.md regenerated');
  } else {
    console.log(registry);
  }
}
