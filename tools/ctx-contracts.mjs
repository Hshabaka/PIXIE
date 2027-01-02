// PIXIE tools: ctx contract gate. Composition roots install
// responsibility modules on one shared ctx object; that is only
// safe when every module declares what it needs and what it
// provides. Each ctx module carries one declaration beside its
// install/helper entry:
//
//   // ctx-contract: requires=a,b install-requires=c provides=d
//
// requires = every ctx property read (destructuring included),
// install-requires = the subset read while install() itself runs
// (so install order matters), provides = Object.assign(ctx, {...})
// keys plus direct ctx.x assignments. '-' means none. Roots carry
// // ctx-root: initial=... provides=... and their install order is
// read from the root file. This gate re-derives the truth from
// code and fails on any drift, undeclared property, duplicate
// provider (a wrap that also requires the property is the one
// allowed override), or install-requires not yet provided by the
// initial ctx or an earlier install. Pure text analysis so tests
// can seed each failure; tools/check.mjs runs it on the repo.

const ROOTS = [
  { file: 'core/lifecycle.mjs', prefix: 'core/lifecycle/' },
  { file: 'core/sync-engine.mjs', prefix: 'core/sync/' },
  { file: 'data/onedrive-store.mjs', prefix: 'data/onedrive/' },
  { file: 'features/pages/sync-session.mjs', prefix: 'features/pages/sync/' },
  { file: 'features/tags/tag-session.mjs', prefix: 'features/tags/session/' },
  { file: 'ui/app.mjs', prefix: 'ui/app/' },
];
// A sub-root installs other modules on the same ctx; its installs
// expand in place in the parent root's order.
const SUBROOTS = { 'ui/app/sync-operations.mjs': 'ui/app.mjs' };

// Blank comments and string/template literal text (same length),
// keeping template ${...} expressions, so scans see only code.
function mask(text) {
  const out = [...text];
  const blank = (from, to) => {
    for (let i = from; i < to; i += 1) if (out[i] !== '\n') out[i] = ' ';
  };
  let i = 0;
  while (i < text.length) {
    const pair = text.slice(i, i + 2);
    if (pair === '//') {
      const end = text.indexOf('\n', i);
      blank(i, end < 0 ? text.length : end);
      i = end < 0 ? text.length : end;
    } else if (pair === '/*') {
      const end = text.indexOf('*/', i + 2);
      const stop = end < 0 ? text.length : end + 2;
      blank(i, stop); i = stop;
    } else if (text[i] === "'" || text[i] === '"') {
      const quote = text[i]; let j = i + 1;
      while (j < text.length && text[j] !== quote) { if (text[j] === '\\') j += 1; j += 1; }
      blank(i, Math.min(j + 1, text.length)); i = j + 1;
    } else if (text[i] === '`') {
      let j = i + 1; let literalStart = i;
      while (j < text.length && text[j] !== '`') {
        if (text[j] === '\\') { j += 2; continue; }
        if (text.slice(j, j + 2) === '${') {
          blank(literalStart, j);
          let depth = 1; j += 2;
          const exprStart = j;
          while (j < text.length && depth) {
            if (text[j] === '{') depth += 1;
            else if (text[j] === '}') depth -= 1;
            j += 1;
          }
          // Recursively mask the expression, then keep it.
          const inner = mask(text.slice(exprStart, j - 1));
          for (let k = 0; k < inner.length; k += 1) out[exprStart + k] = inner[k];
          literalStart = j;
          continue;
        }
        j += 1;
      }
      blank(literalStart, Math.min(j + 1, text.length)); i = j + 1;
    } else i += 1;
  }
  return out.join('');
}

function balanced(code, openIndex) {
  let depth = 0;
  for (let i = openIndex; i < code.length; i += 1) {
    if (code[i] === '{') depth += 1;
    else if (code[i] === '}') { depth -= 1; if (!depth) return i; }
  }
  return code.length - 1;
}

function readsIn(code) {
  const reads = new Set();
  for (const match of code.matchAll(/\bctx\.([A-Za-z_$][\w$]*)/g)) {
    // An assignment target is a provide, not a read.
    if (/^\s*=(?![=>])/.test(code.slice(match.index + match[0].length))) continue;
    reads.add(match[1]);
  }
  for (const match of code.matchAll(/\{([^{}]*)\}\s*=\s*ctx\b/g)) {
    for (const part of match[1].split(',')) {
      const name = part.trim().split(/[:=]/)[0].trim();
      if (/^[A-Za-z_$][\w$]*$/.test(name)) reads.add(name);
    }
  }
  return reads;
}
function providesIn(code) {
  const provides = new Set();
  for (const match of code.matchAll(/Object\.assign\(\s*ctx\s*,\s*\{/g)) {
    const open = match.index + match[0].length - 1;
    const body = code.slice(open + 1, balanced(code, open));
    // Top-level keys only: split on commas at depth zero.
    let depth = 0; let current = '';
    const parts = [];
    for (const ch of body) {
      if ('{[('.includes(ch)) depth += 1;
      if ('}])'.includes(ch)) depth -= 1;
      if (ch === ',' && depth === 0) { parts.push(current); current = ''; } else current += ch;
    }
    parts.push(current);
    for (const part of parts) {
      const name = /^\s*(?:async\s+)?([A-Za-z_$][\w$]*)\s*(?::|\(|$)/.exec(part)?.[1];
      if (name) provides.add(name);
    }
  }
  for (const match of code.matchAll(/\bctx\.([A-Za-z_$][\w$]*)\s*=(?![=>])/g)) {
    provides.add(match[1]);
  }
  return provides;
}
// Reads executed while install() itself runs: direct body only,
// not inside a nested function/arrow body.
function installReadsIn(code) {
  const install = /export\s+(?:async\s+)?function\s+install\w*\s*\(\s*ctx\s*\)\s*\{/.exec(code);
  if (!install) return new Set();
  const open = install.index + install[0].length - 1;
  const end = balanced(code, open);
  const body = code.slice(open + 1, end);
  // Blank nested function bodies: a '{' whose preceding code ends
  // a function head or arrow, at any depth inside the install.
  const chars = [...body];
  const stack = [];
  // Positions of '{' that open a nested function body: after a
  // function head's closing paren, or directly after an arrow.
  const functionBraces = new Set();
  for (const match of body.matchAll(/\bfunction\s*\*?\s*(?:[A-Za-z_$][\w$]*)?\s*\(/g)) {
    let depth = 0; let i = match.index + match[0].length - 1;
    for (; i < body.length; i += 1) {
      if (body[i] === '(') depth += 1;
      else if (body[i] === ')') { depth -= 1; if (!depth) break; }
    }
    const brace = body.indexOf('{', i);
    if (brace >= 0) functionBraces.add(brace);
  }
  for (const match of body.matchAll(/=>\s*\{/g)) {
    functionBraces.add(match.index + match[0].length - 1);
  }
  for (let i = 0; i < body.length; i += 1) {
    if (body[i] === '{') stack.push(functionBraces.has(i));
    else if (body[i] === '}') stack.pop();
    if (stack.includes(true) && chars[i] !== '\n') chars[i] = ' ';
  }
  // Arrow expression bodies (() => ctx.render()) are deferred too:
  // blank from the arrow to its statement delimiter at same depth.
  for (const match of body.matchAll(/=>/g)) {
    let i = match.index + 2;
    while (body[i] === ' ' || body[i] === '\n') i += 1;
    if (body[i] === '{') continue;
    let depth = 0;
    for (; i < body.length; i += 1) {
      if ('{[( '.includes(body[i]) && body[i] !== ' ') depth += 1;
      else if ('}])'.includes(body[i])) { if (!depth) break; depth -= 1; }
      else if (!depth && (body[i] === ',' || body[i] === ';')) break;
      if (chars[i] !== '\n') chars[i] = ' ';
    }
  }
  return readsIn(chars.join(''));
}

export function deriveCtxContract(text) {
  const code = mask(text);
  const provides = providesIn(code);
  const reads = readsIn(code);
  // A property this module itself provides is not an external
  // requirement unless it is also read at install time before the
  // assignment (the wrap pattern), which installReads captures.
  const installReads = installReadsIn(code);
  const requires = new Set([...reads].filter(
    (name) => !provides.has(name) || installReads.has(name)));
  return {
    requires: [...requires].sort(),
    installRequires: [...installReads].filter((name) => requires.has(name)).sort(),
    provides: [...provides].sort(),
  };
}

function parseList(value) {
  return value === '-' || !value ? [] : value.split(',').filter(Boolean);
}
function declaredContract(text) {
  const match = /\/\/ ctx-contract: requires=(\S+) install-requires=(\S+) provides=(\S+)/.exec(text);
  if (!match) return null;
  return {
    requires: parseList(match[1]),
    installRequires: parseList(match[2]),
    provides: parseList(match[3]),
  };
}
function declaredRoot(text) {
  const match = /\/\/ ctx-root: initial=(\S+) provides=(\S+)/.exec(text);
  if (!match) return null;
  return { initial: parseList(match[1]), provides: parseList(match[2]) };
}
function sameList(a, b) {
  return [...a].sort().join(',') === [...b].sort().join(',');
}
function installSequence(texts, rootFile, seen = new Set()) {
  const text = texts.get(rootFile) ?? '';
  const imports = new Map();
  for (const match of text.matchAll(/import\s*\{([^}]+)\}\s*from\s*'([^']+)'/g)) {
    for (const part of match[1].split(',')) {
      const name = part.trim().split(/\s+as\s+/).pop()?.trim();
      if (name) imports.set(name, match[2]);
    }
  }
  const sequence = [];
  for (const match of mask(text).matchAll(/\b(install\w+)\(\s*ctx\s*\)/g)) {
    const specifier = imports.get(match[1]);
    if (!specifier) continue;
    const parts = [...rootFile.split('/').slice(0, -1), ...specifier.split('/')];
    const out = [];
    for (const part of parts) {
      if (part === '..') out.pop();
      else if (part !== '.') out.push(part);
    }
    const file = out.join('/');
    if (SUBROOTS[file] && !seen.has(file)) {
      sequence.push(...installSequence(texts, file, new Set([...seen, file])));
    } else sequence.push(file);
  }
  return sequence;
}

export function analyzeCtxContracts(input) {
  const texts = input instanceof Map ? input : new Map(Object.entries(input));
  const problems = [];
  const add = (file, detail) => problems.push(`ctx ${file}: ${detail}`);
  const contracts = new Map();
  for (const [file, text] of texts) {
    if (!/^(app|core|data|features|ui)\//.test(file) || !file.endsWith('.mjs')) continue;
    const derived = deriveCtxContract(text);
    const isRoot = ROOTS.some((root) => root.file === file);
    if (!derived.requires.length && !derived.provides.length && !isRoot) continue;
    if (isRoot) {
      const root = declaredRoot(text);
      if (!root) { add(file, 'composition root has no ctx-root declaration'); continue; }
      contracts.set(file, { ...derived, root });
      continue;
    }
    const declared = declaredContract(text);
    if (!declared) {
      add(file, 'ctx module has no ctx-contract declaration (requires/install-requires/provides)');
      contracts.set(file, derived);
      continue;
    }
    for (const field of ['requires', 'installRequires', 'provides']) {
      if (!sameList(declared[field], derived[field])) {
        add(file, `declared ${field} [${declared[field]}] does not match code [${derived[field]}]`);
      }
    }
    contracts.set(file, derived);
  }
  for (const root of ROOTS) {
    const rootContract = contracts.get(root.file);
    if (!rootContract?.root) continue;
    const sequence = installSequence(texts, root.file);
    const available = new Set(rootContract.root.initial);
    const providers = new Map();
    for (const file of sequence) {
      const contract = contracts.get(file);
      if (!contract) { add(file, `installed by ${root.file} but has no ctx contract`); continue; }
      for (const name of contract.installRequires) {
        if (!available.has(name)) {
          add(file, `install-requires ${name} but ${root.file} installs it before any provider (wrong install order)`);
        }
      }
      for (const name of contract.provides) {
        if (providers.has(name) && !contract.requires.includes(name)) {
          add(file, `provides ${name} already provided by ${providers.get(name)}`);
        }
        providers.set(name, file);
        available.add(name);
      }
    }
    for (const name of rootContract.root.provides) available.add(name);
    // Every module in this root's family, helpers included, may
    // only read properties the root actually provides.
    for (const [file, contract] of contracts) {
      const inFamily = file === root.file || file.startsWith(root.prefix)
        || (root.file === 'ui/app.mjs' && file === 'ui/app/app-context.mjs');
      if (!inFamily) continue;
      for (const name of contract.requires) {
        if (!available.has(name)) {
          add(file, `requires undeclared ctx property ${name}: no install in ${root.file} provides it`);
        }
      }
    }
    // Root's own provides declaration must match its assignments.
    const rootDerivedProvides = deriveCtxContract(texts.get(root.file)).provides;
    if (!sameList(rootContract.root.provides, rootDerivedProvides)) {
      add(root.file, `declared root provides [${rootContract.root.provides}] does not match code [${rootDerivedProvides}]`);
    }
  }
  return problems.sort();
}
