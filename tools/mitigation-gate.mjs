// PIXIE tools: mandatory mitigation gate.
// Pure static analysis over a path -> text map so tests can seed
// every known failure class and prove the gate catches it. The
// binding taxonomy and unknown-case protocol live in
// docs/MITIGATION-PLAN.md; tools/check.mjs runs this on the repo.

const PRODUCTION = /^(app|core|data|features|ui|theme)\//;
const CODE = /\.(mjs|js)$/;
const TEST_ONLY = new Set();

function normalizePath(path) {
  return path.split('/').reduce((parts, part) => {
    if (part === '..') parts.pop();
    else if (part !== '.') parts.push(part);
    return parts;
  }, []).join('/');
}
function importsIn(file, text) {
  const found = [];
  const pattern = /import\s+(?:([^'";]+?)\s+from\s+)?['"]([^'"]+)['"]|export\s+[^'";]*?\s+from\s+['"]([^'"]+)['"]|import\s*\(\s*['"]([^'"]+)['"]\s*\)/g;
  for (const match of text.matchAll(pattern)) {
    const clause = (match[1] ?? '').trim();
    const specifier = match[2] ?? match[3] ?? match[4];
    const names = [];
    const named = /\{([^}]+)\}/.exec(clause)?.[1];
    if (named) {
      for (const part of named.split(',')) {
        const name = part.trim().split(/\s+as\s+/).pop()?.trim();
        if (name) names.push(name);
      }
    }
    const namespace = /\*\s+as\s+([A-Za-z_$][\w$]*)/.exec(clause)?.[1];
    if (namespace) names.push(namespace);
    const defaultName = /^([A-Za-z_$][\w$]*)\s*(?:,|$)/.exec(clause)?.[1];
    if (defaultName) names.push(defaultName);
    found.push({
      clause, specifier, names, index: match.index,
      target: specifier.startsWith('.')
        ? normalizePath(`${file.split('/').slice(0, -1).join('/')}/${specifier}`)
        : null,
    });
  }
  return found;
}
function stripCommentsAndStrings(text) {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/\/\/[^\n]*/g, ' ')
    .replace(/'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|`(?:\\.|[^`\\])*`/g, "''");
}
function cssRules(text) {
  const clean = text.replace(/\/\*[\s\S]*?\*\//g, ' ');
  const rules = [];
  const stack = [];
  let index = 0;
  while (index < clean.length) {
    const open = clean.indexOf('{', index);
    const close = clean.indexOf('}', index);
    if (open < 0) break;
    if (close >= 0 && close < open) { stack.pop(); index = close + 1; continue; }
    const prelude = clean.slice(index, open).trim();
    if (prelude.startsWith('@')) { stack.push(prelude.replace(/\s+/g, ' ')); index = open + 1; continue; }
    const end = clean.indexOf('}', open);
    if (end < 0) break;
    const declarations = clean.slice(open + 1, end).split(';')
      .map((part) => part.trim()).filter(Boolean)
      .map((part) => {
        const colon = part.indexOf(':');
        return colon < 0 ? null : [part.slice(0, colon).trim(), part.slice(colon + 1).trim()];
      }).filter(Boolean);
    for (const selector of prelude.split(',').map((part) => part.trim()).filter(Boolean)) {
      rules.push({ context: stack.join(' > '), selector, declarations, index: rules.length });
    }
    index = end + 1;
  }
  return rules;
}
function classNamesUsed(texts) {
  const used = new Set();
  const prefixes = new Set();
  for (const [file, text] of texts) {
    if (!/\.(html|mjs|js)$/.test(file)) continue;
    for (const match of text.matchAll(/class(?:Name)?\s*=\s*["'`]([^"'`]+)["'`]/g)) {
      for (const name of match[1].split(/\s+/)) {
        if (!name) continue;
        if (name.includes('${')) prefixes.add(name.split('${')[0]);
        else if (/^[\w-]+$/.test(name)) used.add(name);
      }
    }
    for (const match of text.matchAll(/classList\.(?:add|remove|toggle|contains)\(\s*['"]([\w-]+)['"]/g)) {
      used.add(match[1]);
    }
    for (const match of text.matchAll(/createIcon\([^)]*className:\s*['"]([\w-]+)['"]/g)) {
      used.add(match[1]);
    }
  }
  return { used, prefixes };
}

export function analyzeMitigation(input, { now = new Date() } = {}) {
  const texts = input instanceof Map ? new Map(input) : new Map(Object.entries(input));
  const problems = [];
  const add = (code, file, detail) => problems.push(`${code} ${file}: ${detail}`);
  const files = [...texts.keys()].sort();
  const importsByFile = new Map(files.filter((file) => CODE.test(file))
    .map((file) => [file, importsIn(file, texts.get(file))]));

  // M15 dead code: an exported function nothing imports and nothing in its
  // own file calls is dead weight; un-export it or delete it.
  for (const [file, text] of texts) {
    if (!PRODUCTION.test(file) || !file.endsWith('.mjs')) continue;
    const bare = stripCommentsAndStrings(text);
    for (const match of bare.matchAll(/^export\s+(?:async\s+)?(?:function\s+(\w+)|const\s+(\w+)\s*=\s*(?:async\s*)?(?:\(|\w+\s*=>)|class\s+(\w+))/gm)) {
      const name = match[1] ?? match[2] ?? match[3];
      const uses = bare.match(new RegExp(`\\b${name}\\b`, 'g'))?.length ?? 0;
      if (uses > 1) continue;
      const imported = files.some((other) => other !== file
        && new RegExp(`\\b${name}\\b`).test(stripCommentsAndStrings(texts.get(other))));
      if (!imported) add('M15', file, `exported function never used: ${name}`);
    }
  }

  // M01 placement and ownership.
  for (const [file, text] of texts) {
    const bare = stripCommentsAndStrings(text);
    if (file.startsWith('core/') && /\b(document|window|localStorage|sessionStorage|fetch)\b/.test(bare)) {
      add('M01', file, 'Core must not own DOM, storage, or network access');
    }
    if (file.startsWith('features/') && /\b(document|window)\b/.test(bare)) {
      add('M01', file, 'Features must not own DOM access; UI renders feature state');
    }
    if (file.startsWith('ui/') && /\bfetch\s*\(/.test(bare)) {
      add('M01', file, 'UI must not call the network directly; Data owns fetch');
    }
    if (file.startsWith('ui/') && /\b(localStorage|sessionStorage)\b/.test(bare)) {
      add('M01', file, 'UI must not touch browser storage directly; the local-state feature adapter owns it');
    }
    if (file.startsWith('ui/') && /from\s+['"][^'"]*\/(core|data)\//.test(text)) {
      add('M01', file, 'UI must not import Core or Data; composition injects ports, Features own models');
    }
    if (file.startsWith('data/') && /\b(document|window)\b/.test(bare)) {
      add('M01', file, 'Data must not own DOM access');
    }
    if (PRODUCTION.test(file) && /(^|\/)(utils?|helpers?|misc|common|shared)\.mjs$/.test(file)) {
      add('M01', file, 'generic dumping-ground module name; name the responsibility');
    }
    if (file.startsWith('features/') && file.split('/').length === 2) {
      add('M01', file, 'loose feature file outside its feature folder');
    }
  }

  // M02 duplication: files, imports, ids, storage keys, listeners.
  const byContent = new Map();
  for (const [file, text] of texts) {
    if (!CODE.test(file) || text.trim().length < 200) continue;
    const key = text.replace(/\s+/g, ' ').trim();
    if (byContent.has(key)) add('M02', file, `exact duplicate of ${byContent.get(key)}`);
    else byContent.set(key, file);
  }
  const storageKeys = new Map();
  const listeners = new Map();
  for (const [file, text] of texts) {
    const seenSpecifiers = new Set();
    const seenNames = new Set();
    for (const entry of importsByFile.get(file) ?? []) {
      if (!entry.specifier.startsWith('.') && PRODUCTION.test(file)) {
        add('M16', file, `bare/external import in production: ${entry.specifier}`);
      }
      if (entry.target === file) add('M02', file, 'module imports itself');
      if (entry.target && !texts.has(entry.target)) {
        add('M02', file, `import target does not exist: ${entry.specifier}`);
      }
      if (seenSpecifiers.has(entry.specifier) && entry.clause) {
        add('M02', file, `duplicate import from ${entry.specifier}; merge the import`);
      }
      seenSpecifiers.add(entry.specifier);
      for (const name of entry.names) {
        if (seenNames.has(name)) add('M02', file, `duplicate imported binding: ${name}`);
        seenNames.add(name);
      }
      // M03 dead imports.
      const rest = text.slice(0, entry.index)
        + text.slice(entry.index).replace(/^import[\s\S]*?;\n?/, ' ');
      for (const name of entry.names) {
        if (!new RegExp(`\\b${name}\\b`).test(rest)) {
          add('M03', file, `unused import: ${name} from ${entry.specifier}`);
        }
      }
    }
    if (CODE.test(file)) {
      for (const match of text.matchAll(/\b(?:const|let|var)\s+[A-Z][A-Z0-9_]*KEY\s*=\s*['"]([^'"]+)['"]/g)) {
        if (storageKeys.has(match[1]) && storageKeys.get(match[1]) !== file) {
          add('M02', file, `storage key also owned by ${storageKeys.get(match[1])}: ${match[1]}`);
        } else storageKeys.set(match[1], file);
      }
      for (const match of text.matchAll(/(el\['([\w-]+)'\]|el\.([A-Za-z_$][\w$]*))[^;\n]*?addEventListener\(\s*['"]([\w-]+)['"]/g)) {
        const key = `${match[2] ?? match[3]}:${match[4]}`;
        if (listeners.has(key)) {
          add('M02', file, `duplicate ${match[4]} listener for #${match[2] ?? match[3]} (also ${listeners.get(key)})`);
        } else listeners.set(key, file);
      }
    }
    if (file.endsWith('.html')) {
      const ids = [...text.matchAll(/\bid="([^"]+)"/g)].map((match) => match[1]);
      for (const id of new Set(ids.filter((value, index) => ids.indexOf(value) !== index))) {
        add('M02', file, `duplicate DOM id: #${id}`);
      }
    }
  }
  // Exact duplicated long function bodies in production, nested
  // ones included: scan each function body's balanced braces so
  // indentation cannot hide a copy. Raw text, not stripped: the
  // stripper would swallow code after a // inside a URL string.
  const bodies = new Map();
  const stringLists = new Map();
  for (const [file, text] of texts) {
    if (!PRODUCTION.test(file) || !CODE.test(file)) continue;
    const bare = text;
    for (const match of bare.matchAll(/function\s+([A-Za-z_$][\w$]*)\s*\([^)]*\)\s*\{/g)) {
      let depth = 0; let end = match.index + match[0].length - 1;
      for (; end < bare.length; end += 1) {
        if (bare[end] === '{') depth += 1;
        else if (bare[end] === '}') { depth -= 1; if (!depth) break; }
      }
      const body = bare.slice(match.index + match[0].length, end)
        .replace(/\s+/g, ' ').trim();
      if (body.length < 180) continue;
      if (bodies.has(body) && bodies.get(body) !== file) {
        add('M02', file, `function ${match[1]} duplicates body in ${bodies.get(body)}`);
      } else bodies.set(body, file);
      // A named internal function nothing in its file calls is dead,
      // even when it is not exported (the duplicate-copy residue).
      const uses = bare.match(new RegExp(`\\b${match[1]}\\b`, 'g'))?.length ?? 0;
      const exported = new RegExp(`(?:export|return)\\s+(?:async\\s+)?function\\s+${match[1]}\\b`).test(bare);
      if (uses <= 1 && !exported) {
        add('M03', file, `internal function never called: ${match[1]}`);
      }
    }
    // One option/token list, one source: the same long string list
    // restated in a second production file is a drift copy.
    for (const match of text.matchAll(/\[\s*((?:'[^']+'\s*,\s*){4,}'[^']+'\s*,?)\]/g)) {
      const items = [...match[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
      if (new Set(items).size !== items.length) continue;
      const key = items.join(',');
      if (stringLists.has(key) && stringLists.get(key) !== file) {
        add('M02', file, `string list duplicates the list in ${stringLists.get(key)}: ${items.slice(0, 3).join(',')}...`);
      } else stringLists.set(key, file);
    }
  }

  // M03 dead code and unreachable production modules.
  const reachable = new Set(['index.html', 'auth-redirect.html', 'dropbox-redirect.html', 'service-worker.js']);
  const queue = [...reachable];
  while (queue.length) {
    const file = queue.shift();
    const text = texts.get(file);
    if (!text) continue;
    const refs = [
      ...(importsByFile.get(file) ?? []).map((entry) => entry.target).filter(Boolean),
      ...[...text.matchAll(/(?:src|href)="\.\/([^"]+)"/g)].map((match) => match[1]),
    ];
    for (const ref of refs) if (!reachable.has(ref)) { reachable.add(ref); queue.push(ref); }
  }
  const testImported = new Set(files.filter((file) => file.startsWith('tests/'))
    .flatMap((file) => (importsByFile.get(file) ?? []).map((entry) => entry.target).filter(Boolean)));
  for (const file of files) {
    if (!PRODUCTION.test(file) || !CODE.test(file) || reachable.has(file)) continue;
    if (TEST_ONLY.has(file) && testImported.has(file)) continue;
    add('M03', file, 'production module is unreachable from an entry page');
  }
  for (const [file, text] of texts) {
    if (!CODE.test(file)) continue;
    const bare = stripCommentsAndStrings(text);
    if (/\b(TODO|FIXME|XXX|HACK)\b/.test(text) && !file.startsWith('tools/')) {
      add('M03', file, 'unresolved TODO/FIXME marker');
    }
    if (file !== 'tools/mitigation-gate.mjs' && /\bdebugger\b/.test(bare)) add('M03', file, 'debugger statement left in code');
    if (PRODUCTION.test(file) && /\bconsole\.(log|debug|info|warn|error)\s*\(/.test(bare)) {
      add('M03', file, 'console output left in production code');
    }
    if (/catch\s*(?:\([^)]*\))?\s*\{\s*\}/.test(text)) {
      add('M07', file, 'empty catch swallows an error without a recorded reason');
    }
    if (/\b(eval\s*\(|new\s+Function\b|document\.write\b)/.test(bare)
      || /\.(innerHTML|outerHTML)\s*=|insertAdjacentHTML\s*\(/.test(bare)) {
      add('M06', file, 'unsafe code/HTML sink; build DOM nodes and text instead');
    }
  }

  // M04 stacked styling and M03 dead/orphan classes.
  const cssFile = 'theme/pixie-theme.css';
  if (texts.has(cssFile)) {
    const rules = cssRules(texts.get(cssFile));
    const seenDeclaration = new Map();
    const definedClasses = new Set();
    for (const rule of rules) {
      for (const match of rule.selector.matchAll(/\.([A-Za-z_][\w-]*)/g)) definedClasses.add(match[1]);
      for (const [property, value] of rule.declarations) {
        const key = `${rule.context}|${rule.selector}|${property}`;
        const prior = seenDeclaration.get(key);
        if (prior && (prior.index !== rule.index || prior.value === value)) {
          add('M04', cssFile, `stacked override: ${rule.selector} redefines ${property} in the same context`);
        } else if (!prior) seenDeclaration.set(key, { index: rule.index, value });
        if (value.includes('!important') && !rule.context.includes('prefers-reduced-motion')) {
          add('M04', cssFile, `!important outside reduced-motion: ${rule.selector} ${property}`);
        }
      }
    }
    const { used, prefixes } = classNamesUsed(texts);
    for (const name of definedClasses) {
      if (!used.has(name) && ![...prefixes].some((prefix) => name.startsWith(prefix))) {
        add('M03', cssFile, `dead CSS class never used: .${name}`);
      }
    }
    for (const name of used) {
      if (!definedClasses.has(name)) add('M04', cssFile, `class used with no Theme rule: .${name}`);
    }
  }
  for (const [file, text] of texts) {
    if (/\sstyle\s*=/.test(text) && file.endsWith('.html')) {
      add('M04', file, 'inline style; Theme owns every visual value');
    }
    if (/\son(?:click|change|input|submit|load|error)\s*=/.test(text) && file.endsWith('.html')) {
      add('M04', file, 'inline event handler; wire events in the owning UI module');
    }
  }

  // M05 false state: static HTML may only claim Checking/empty for
  // live status pills and switches; render derives the truth. The pill
  // class is spelled in two parts so this detector's own source is not
  // read as a use of a class the product may retire.
  const statusPill = new RegExp(`class="settings-${'status'}"[^>]*>([^<]+)<`, 'g');
  for (const [file, text] of texts) {
    if (!file.endsWith('.html')) continue;
    for (const match of text.matchAll(statusPill)) {
      if (/Connected|Ready|Active|Synced|Deactivated|Not signed in|Paused|Quarantined/.test(match[1])) {
        add('M05', file, `static status claim not derived from live state: ${match[1].trim()}`);
      }
    }
    for (const match of text.matchAll(/class="settings-switch"><span>([^<]+)<\/span>/g)) {
      if (!/Checking|—/.test(match[1])) {
        add('M05', file, `static switch claim not derived from live state: ${match[1].trim()}`);
      }
    }
    if (/<input[^>]+type="checkbox"[^>]*\bchecked\b/.test(text)) {
      add('M05', file, 'static checked attribute claims persisted state before render');
    }
    for (const match of text.matchAll(/<button\b([^>]*)>/g)) {
      if (!/\bdisabled\b/.test(match[1])) {
        add('M05', file, 'static button must start disabled until render derives live state');
      }
    }
  }

  // M06/M16 security, scope, and external resources.
  for (const [file, text] of texts) {
    if (!PRODUCTION.test(file) && !file.endsWith('.html')) continue;
    if (/href\s*=\s*["']javascript:/i.test(text)) add('M06', file, 'javascript: URL');
    if (/https?:\/\/(?!login\.microsoftonline\.com|graph\.microsoft\.com|www\.dropbox\.com|api\.dropbox\.com|api\.dropboxapi\.com|content\.dropboxapi\.com|hshabaka\.github\.io|www\.w3\.org|\*\.sharepoint\.com|\*\.1drv\.com|my\.microsoftpersonalcontent\.com)/.test(text)
      && !file.startsWith('theme/')) {
      add('M16', file, 'unapproved external origin in production');
    }
    if (file === 'index.html') {
      for (const origin of ['https://*.sharepoint.com', 'https://*.1drv.com',
        'https://my.microsoftpersonalcontent.com']) {
        if (!text.includes(origin)) {
          add('M06', file, `CSP connect-src missing Graph content host ${origin}`);
        }
      }
    }
    if (/\b(Files\.ReadWrite\.All|Files\.Read\.All|Sites\.ReadWrite\.All)\b/.test(text)) {
      add('M06', file, 'widened provider scope; least privilege is binding');
    }
  }
  if (texts.has('package.json')) {
    const pkg = JSON.parse(texts.get('package.json'));
    const decisions = texts.get('docs/DECISIONS.md') ?? '';
    for (const dep of Object.keys({ ...pkg.dependencies, ...pkg.devDependencies })) {
      if (!decisions.includes(dep)) add('M16', 'package.json', `dependency without DECISIONS justification: ${dep}`);
    }
  }

  // M09 test integrity.
  const testNames = new Map();
  for (const [file, text] of texts) {
    if (!file.startsWith('tests/') || !CODE.test(file)) continue;
    if (/\b(?:test|it|describe)\.(?:only|skip|todo)\s*\(/.test(text)) {
      add('M09', file, 'skipped/focused/todo test hides evidence');
    }
    for (const match of text.matchAll(/\btest\(\s*['"]([^'"]+)['"]/g)) {
      if (testNames.has(match[1])) add('M09', file, `duplicate test name also in ${testNames.get(match[1])}: ${match[1]}`);
      else testNames.set(match[1], file);
    }
  }

  // M11 size/responsibility ceilings. Theme is the one declared
  // visual source; splitting it would scatter shared tokens.
  for (const [file, text] of texts) {
    const lines = text.split('\n').length;
    if (PRODUCTION.test(file) && CODE.test(file) && lines > 450) {
      add('M11', file, `production module is ${lines} lines; split by responsibility before adding`);
    }
    if (file === cssFile && lines > 750) {
      add('M11', file, `Theme is ${lines} lines; audit sections/tokens before adding`);
    }
    if (file.startsWith('tests/') && CODE.test(file) && lines > 1100) {
      add('M11', file, `test module is ${lines} lines; split by domain`);
    }
    if (file.startsWith('tools/') && CODE.test(file) && lines > 600) {
      add('M11', file, `enforcement/tool module is ${lines} lines; split the gate by family before adding`);
    }
  }

  // M17 static accessibility contract.
  for (const [file, text] of texts) {
    if (!file.endsWith('.html')) continue;
    for (const match of text.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/g)) {
      if (!/\btype=/.test(match[1])) add('M17', file, 'button without explicit type');
      const label = match[2].replace(/<[^>]+>/g, '').trim();
      if (!label && !/aria-label=/.test(match[1])) add('M17', file, 'button without text or aria-label');
    }
    for (const match of text.matchAll(/<img\b([^>]*)>/g)) {
      if (!/\balt=/.test(match[1])) add('M17', file, 'image without alt');
    }
    for (const match of text.matchAll(/<a\b([^>]*)>/g)) {
      if (/target="_blank"/.test(match[1]) && !/rel="[^"]*noopener/.test(match[1])) {
        add('M17', file, 'target=_blank without rel=noopener');
      }
    }
  }


  // M08 sync/deletion tripwires (behavioral tests remain primary).
  for (const [file, text] of texts) {
    if (!PRODUCTION.test(file) || !CODE.test(file)) continue;
    if (/\.(?:list|listEntries)\(\s*['"]\/?['"]\s*\)/.test(text)) {
      add('M08', file, 'root/full listing in production sync; scope to known folders');
    }
    if (/recursive:\s*true/.test(text) && file !== 'data/dropbox-store.mjs') {
      add('M08', file, 'recursive listing outside the Dropbox mirror index');
    }
    if (/\/delta\b/.test(text) && file !== 'data/onedrive/read.mjs') {
      add('M08', file, 'delta listing outside the OneDrive mirror index');
    }
    if (/^(core|features)\//.test(file) && /sync/.test(file)
      && /from\s+['"][^'"]*core\/mirror\.mjs['"]/.test(text)) {
      add('M08', file, 'mirror must never become a sync source/reference');
    }
  }
  const cleanupText = texts.get('core/lifecycle/cleanup.mjs') ?? '';
  if (cleanupText && !(/snapshot/i.test(cleanupText)
      && /(appliedOp|coverage|throughSeq)/.test(cleanupText))) {
    add('M08', 'core/lifecycle/cleanup.mjs',
      'cleanup path lacks snapshot + applied/coverage guard vocabulary');
  }

  // M12 duplicate visible actions / ownership / automatic controls.
  for (const [file, text] of texts) {
    if (!file.endsWith('.html')) continue;
    const labels = [...text.matchAll(/<button\b[^>]*>([\s\S]*?)<\/button>/g)]
      .map((m) => m[1].replace(/<[^>]+>/g, '').trim()).filter(Boolean);
    for (const label of new Set(labels.filter((v, i) => labels.indexOf(v) !== i))) {
      add('M12', file, `duplicate visible button label: ${label}`);
    }
    if (/data-automatic[^>]*>[\s\S]{0,400}?<button\b/.test(text)) {
      add('M12', file, 'automatic/status-only control is interactive');
    }
  }
  const specRows = [...(texts.get('SPEC.md') ?? '').matchAll(/^\| `([^`]+)` \|/gm)]
    .map((m) => m[1]);
  for (const row of new Set(specRows.filter((v, i) => specRows.indexOf(v) !== i))) {
    add('M12', 'SPEC.md', `duplicate SPEC ownership row: ${row}`);
  }

  // M13 persisted-state tripwires.
  for (const [file, text] of texts) {
    if (!PRODUCTION.test(file) || !CODE.test(file)) continue;
    for (const match of text.matchAll(/setItem\(\s*['"](pixie\.[^'"]+)['"]/g)) {
      if (!/\.v\d+$/.test(match[1])) {
        add('M13', file, `unversioned persisted key: ${match[1]}`);
      }
    }
    if (/setItem\([^)]*quarantine/i.test(text) && !/getItem\([^)]*quarantine/i.test(text)) {
      add('M13', file, 'quarantine state overwritten without reading prior state');
    }
    if (/removeItem\([^)]*(?:quarantine|corrupt|backup)/i.test(text)
      && !/(explicit|user|choice|resolve)/i.test(text)) {
      add('M13', file, 'corrupt/quarantine state removed without explicit choice');
    }
  }

  // M14 version/cache/shell coherence.
  if (texts.has('package.json') && texts.has('service-worker.js')) {
    const pkgVersion = JSON.parse(texts.get('package.json')).version;
    const appVersion = /APP_VERSION = '([^']+)'/.exec(texts.get('app/app-version.mjs') ?? '')?.[1];
    const cache = /pixie-shell-v([0-9.]+)/.exec(texts.get('service-worker.js'))?.[1];
    if (appVersion !== pkgVersion || cache !== pkgVersion) {
      add('M14', 'service-worker.js',
        `version mismatch package=${pkgVersion} app=${appVersion} cache=${cache}`);
    }
    const shellBlock = /const SHELL = \[([\s\S]*?)\];/.exec(texts.get('service-worker.js'))?.[1] ?? '';
    const shell = [...shellBlock.matchAll(/'\.\/([^']+)'/g)]
      .map((m) => m[1]).filter((entry) => entry && !entry.includes('?'));
    for (const entry of new Set(shell.filter((v, i) => shell.indexOf(v) !== i))) {
      add('M14', 'service-worker.js', `duplicate shell entry: ${entry}`);
    }
    for (const file of files) {
      if (!PRODUCTION.test(file) || !file.endsWith('.mjs')) continue;
      if (!shell.includes(file)) add('M14', 'service-worker.js', `production module missing from shell: ${file}`);
    }
    for (const entry of shell) {
      if (/\.(?:mjs|js|css|html|svg|webmanifest)$/.test(entry) && !texts.has(entry)) {
        add('M14', 'service-worker.js', `shell entry does not exist: ${entry}`);
      }
    }
  }

  // M10/M15 binding plan, catch-all protocol, and waivers.
  const plan = texts.get('docs/MITIGATION-PLAN.md') ?? '';
  for (const required of [
    'Unknown-case protocol', 'provisional', 'sibling sweep',
    'permanent guard', 'waiver', 'expiry', 'rollback',
    'evidence level', 'any AI',
  ]) {
    if (!plan.toLowerCase().includes(required.toLowerCase())) {
      add('M15', 'docs/MITIGATION-PLAN.md', `missing binding section/term: ${required}`);
    }
  }
  for (const doc of ['AGENTS.md', 'README.md', 'CONTRIBUTING.md',
    'docs/HOW-TO-CHANGE.md', 'docs/QA-QC.md', 'docs/STANDARDS.md',
    '.github/pull_request_template.md']) {
    if (!(texts.get(doc) ?? '').includes('MITIGATION-PLAN')) {
      add('M10', doc, 'does not bind the reader to docs/MITIGATION-PLAN.md');
    }
  }
  // A waiver suppresses exactly one documented issue: same file,
  // same code, and its reason slug must appear in that issue's
  // detail. A waiver matching nothing is stale and fails; one
  // matching several is ambiguous and fails; neither suppresses.
  const waivers = [];
  for (const [file, text] of texts) {
    if (!/\.(mjs|js|css|html)$/.test(file) || file === 'tools/mitigation-gate.mjs') continue;
    for (const match of text.matchAll(/mitigation-waiver:\s*([^\n]+)/g)) {
      const waiver = match[1];
      const expiry = /expiry=(\d{4}-\d{2}-\d{2})/.exec(waiver)?.[1];
      const code = /code=(M\d{2})/.exec(waiver)?.[1];
      const reason = /reason=([a-z0-9]+(?:-[a-z0-9]+)*)/.exec(waiver)?.[1];
      const expiryDate = expiry ? new Date(`${expiry}T23:59:59Z`) : null;
      if (!code || !/^M(0[1-9]|1[0-7])$/.test(code) || ['M06', 'M08'].includes(code)
        || !reason || !expiry || Number.isNaN(expiryDate.getTime())
        || expiryDate.toISOString().slice(0, 10) !== expiry) {
        add('M15', file, 'waiver must carry a waivable M01-M17 code (never M06/M08), reason=<slug>, and a real expiry=YYYY-MM-DD');
      } else if (expiryDate < now) {
        add('M15', file, `expired mitigation waiver: ${waiver.trim()}`);
      } else waivers.push({ file, code, reason });
    }
  }
  const slug = (detail) => detail.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  const suppressed = new Set();
  for (const waiver of waivers) {
    const matches = problems.filter((problem, index) => !suppressed.has(index)
      && problem.startsWith(`${waiver.code} ${waiver.file}: `)
      && slug(problem).includes(waiver.reason));
    if (matches.length === 1) suppressed.add(problems.indexOf(matches[0]));
    else {
      add('M15', waiver.file, matches.length
        ? `waiver reason=${waiver.reason} matches ${matches.length} ${waiver.code} issues; scope it to one`
        : `stale waiver reason=${waiver.reason} matches no ${waiver.code} issue in this file`);
    }
  }
  return problems.filter((_, index) => !suppressed.has(index)).sort();
}
