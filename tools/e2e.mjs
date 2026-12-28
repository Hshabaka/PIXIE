// PIXIE tools: browser E2E runner (no dependencies).
// Serves the repository locally, swaps only the Microsoft boot
// module for tests/e2e/harness.mjs (real index DOM, real UI,
// local Graph simulator), and drives headless Chrome/Chromium
// over CDP with real timers. Set PIXIE_CHROME to override
// browser discovery. Requires Node 22+ global WebSocket.
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join, normalize } from 'node:path';

const root = new URL('..', import.meta.url).pathname;
const types = {
  '.html': 'text/html', '.mjs': 'text/javascript', '.js': 'text/javascript',
  '.css': 'text/css', '.json': 'application/json', '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml', '.md': 'text/markdown',
};
const server = createServer((request, response) => {
  const url = new URL(request.url, 'http://127.0.0.1');
  const pathname = url.pathname === '/' ? '/index.html' : url.pathname;
  const file = normalize(join(root, pathname));
  if (!file.startsWith(root) || !existsSync(file)) {
    response.writeHead(404); response.end('not found'); return;
  }
  let body = readFileSync(file);
  if (pathname === '/index.html') {
    body = Buffer.from(body.toString('utf8')
      .replace('./app/sign-in.mjs', './tests/e2e/harness.mjs'));
  }
  response.writeHead(200, {
    'content-type': types[extname(file)] ?? 'application/octet-stream',
    'cache-control': 'no-store',
  });
  response.end(body);
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const { port } = server.address();
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function runBrowser(binary, width, height) {
  const profile = mkdtempSync(join(tmpdir(), 'pixie-e2e-'));
  const child = spawn(binary, [
    '--headless=new', '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage',
    `--window-size=${width},${height}`, `--user-data-dir=${profile}`,
    '--remote-debugging-port=0', 'about:blank',
  ], { stdio: ['ignore', 'pipe', 'pipe'] });
  let err = '';
  let spawnError = null;
  child.on('error', (error) => { spawnError = error; });
  child.stderr.on('data', (chunk) => { err += chunk; });
  try {
    let activePort = null;
    let exited = null;
    child.on('exit', (code, signal) => { exited = signal ?? code; });
    // Chrome on a cold CI runner can take well past five seconds to
    // write DevToolsActivePort. Wait up to 60s, and stop the moment
    // the browser exits: a dead browser never writes that file, so
    // waiting out the budget would only hide the real cause.
    for (let i = 0; i < 600 && !activePort; i += 1) {
      try {
        activePort = readFileSync(join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0];
      } catch {
        if (exited !== null || spawnError) break;
        await sleep(100);
      }
    }
    if (spawnError) throw spawnError;
    if (!activePort) {
      const why = exited !== null ? `browser exited: ${exited}` : 'no DevToolsActivePort within 60s';
      throw new Error(`Chrome did not expose CDP (${why}): ${err.slice(-1000)}`);
    }
    const targets = await (await fetch(`http://127.0.0.1:${activePort}/json/list`)).json();
    const target = targets.find((entry) => entry.type === 'page');
    const socket = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      socket.addEventListener('open', resolve, { once: true });
      socket.addEventListener('error', reject, { once: true });
    });
    let nextId = 0;
    const pending = new Map();
    const exceptions = [];
    socket.addEventListener('message', (event) => {
      const message = JSON.parse(event.data);
      if (message.id && pending.has(message.id)) {
        pending.get(message.id)(message);
        pending.delete(message.id);
      }
      if (message.method === 'Runtime.exceptionThrown') {
        exceptions.push(message.params.exceptionDetails?.text ?? 'exception');
      }
    });
    const send = (method, params = {}) => new Promise((resolve) => {
      const id = ++nextId;
      pending.set(id, resolve);
      socket.send(JSON.stringify({ id, method, params }));
    });
    await send('Runtime.enable');
    await send('Page.enable');
    // A headless window does not give a phone viewport on its own: the
    // page would still lay out at the minimum window width. Emulate the
    // real viewport so a mobile run measures mobile pixels.
    await send('Emulation.setDeviceMetricsOverride', {
      width, height, deviceScaleFactor: 1, mobile: width < 600,
    });
    await send('Page.navigate', { url: `http://127.0.0.1:${port}/index.html` });
    const started = Date.now();
    while (Date.now() - started < 60_000) {
      const reply = await send('Runtime.evaluate', {
        expression: "document.querySelector('#e2e-result')?.textContent ?? ''",
        returnByValue: true,
      });
      const text = reply.result?.result?.value ?? '';
      if (text.startsWith('PIXIE_E2E_')) {
        socket.close();
        return { text, exceptions };
      }
      await sleep(100);
    }
    socket.close();
    return { text: '', exceptions, err };
  } finally {
    child.kill('SIGTERM');
    await sleep(100);
    // Chrome writes its profile until it is really gone, so a single
    // rmdir can race it and fail with ENOTEMPTY on a busy runner.
    // Retry a few times instead of failing the run on cleanup.
    for (let attempt = 0; attempt < 5; attempt += 1) {
      try {
        rmSync(profile, { recursive: true, force: true });
        break;
      } catch (error) {
        if (error.code !== 'ENOTEMPTY' && error.code !== 'EBUSY') throw error;
        await sleep(200 * (attempt + 1));
      }
    }
  }
}

const playwrightChromes = (() => {
  try {
    const base = join(process.env.HOME ?? '', '.cache/ms-playwright');
    return readdirSync(base)
      .filter((name) => name.startsWith('chromium-'))
      .sort().reverse()
      .map((name) => join(base, name, 'chrome-linux64/chrome'));
  } catch { return []; }
})();
const candidates = [process.env.PIXIE_CHROME, ...playwrightChromes,
  'google-chrome', 'google-chrome-stable',
  'chromium', 'chromium-browser', '/opt/meta-chromium/chrome']
  .filter(Boolean)
  .filter((binary) => !binary.startsWith('/') || existsSync(binary));
let found = false;
for (const binary of candidates) {
  let missing = false;
  for (const [label, width, height] of [['laptop', 1366, 900], ['mobile', 390, 844], ['small-mobile', 360, 740]]) {
    let result;
    try {
      result = await runBrowser(binary, width, height);
    } catch (error) {
      if (error.code === 'ENOENT') { missing = true; break; }
      throw error;
    }
    found = true;
    const match = /PIXIE_E2E_(PASS|FAIL) (\{.*\})/s.exec(result.text);
    if (!match || match[1] !== 'PASS' || result.exceptions.length) {
      console.error(`browser E2E ${label} failed via ${binary}`);
      console.error(match?.[2] ?? result.text ?? 'no result');
      console.error(result.exceptions.join('\n'));
      server.close();
      process.exit(1);
    }
    const parsed = JSON.parse(match[2]);
    console.log(`browser E2E ${label} green: ${parsed.steps.length} checks, ${parsed.calls} simulator calls`);
  }
  if (found && !missing) break;
}
server.close();
if (!found) {
  console.error(`no Chrome/Chromium found; tried ${candidates.join(', ')}`);
  process.exit(1);
}
