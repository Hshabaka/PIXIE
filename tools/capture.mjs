// PIXIE tools: screenshot capture over the real UI.
// Serves the repository with the capture harness in place of the
// Microsoft boot, drives headless Chrome over CDP at one viewport, asks the
// harness for each named view, and writes a PNG per view. Used to show the
// owner the built interface before anything is published.
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join, normalize } from 'node:path';

const root = new URL('..', import.meta.url).pathname;
const outDir = process.env.PIXIE_CAPTURE_DIR ?? '/tmp';
const types = {
  '.html': 'text/html', '.mjs': 'text/javascript', '.js': 'text/javascript',
  '.css': 'text/css', '.json': 'application/json', '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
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
      .replace('./app/sign-in.mjs', './tests/capture/harness.mjs'));
  }
  response.writeHead(200, {
    'content-type': types[extname(file)] ?? 'application/octet-stream',
    'cache-control': 'no-store',
  });
  response.end(body);
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const { port } = server.address();

const VIEWPORTS = {
  pc: { width: 1280, height: 800, mobile: false, shots: [
    ['pc-home', 'window.__capture.home()'],
    ['pc-hashtag', "window.__capture.hashtag('tag-pixie')"],
    ['pc-menu-folder', "window.__capture.menu('page-projects')"],
    ['pc-menu-page', "window.__capture.menu('page-release')"],
    ['pc-drag', "window.__capture.drag('page-release', 'page-projects')"],
    ['pc-settings', "window.__capture.settings('account')"],
    ['pc-theme-drop', "window.__capture.themeDrop('accent')"],
    ['pc-folded', "(document.querySelector('#close-settings')?.click(), window.__capture.folded())"],
    ['pc-page', "window.__capture.page('page-release-page')"],
  ] },
  mobile: { width: 390, height: 844, mobile: true, shots: [
    ['mobile-home', 'window.__capture.home()'],
    ['mobile-drawer', 'window.__capture.drawer ? window.__capture.drawer() : window.__capture.mobileDrawer()'],
    ['mobile-menu', "(window.__capture.mobileDrawer(), window.__capture.menu('page-projects'))"],
    ['mobile-drag', "(window.__capture.mobileDrawer(), window.__capture.drag('page-release', 'page-projects'))"],
    ['mobile-settings', "window.__capture.settings('account')"],
  ] },
};

async function capture(binary, viewport) {
  const profile = mkdtempSync(join(tmpdir(), 'pixie-shot-'));
  const child = spawn(binary, [
    '--headless=new', '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage',
    `--window-size=${viewport.width},${viewport.height}`, `--user-data-dir=${profile}`,
    '--remote-debugging-port=0', 'about:blank',
  ], { stdio: ['ignore', 'pipe', 'pipe'] });
  let err = '';
  child.stderr.on('data', (chunk) => { err += chunk; });
  try {
    let activePort = null;
    for (let i = 0; i < 600 && !activePort; i += 1) {
      try {
        activePort = readFileSync(join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0];
      } catch { await sleep(100); }
    }
    if (!activePort) throw new Error(`Chrome did not expose CDP: ${err.slice(-400)}`);
    const targets = await (await fetch(`http://127.0.0.1:${activePort}/json/list`)).json();
    const target = targets.find((entry) => entry.type === 'page');
    const socket = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      socket.addEventListener('open', resolve, { once: true });
      socket.addEventListener('error', reject, { once: true });
    });
    let nextId = 0;
    const pending = new Map();
    const problems = [];
    socket.addEventListener('message', (event) => {
      const message = JSON.parse(event.data);
      if (message.id && pending.has(message.id)) {
        pending.get(message.id)(message);
        pending.delete(message.id);
      }
      if (message.method === 'Runtime.exceptionThrown') {
        problems.push(message.params.exceptionDetails?.exception?.description
          ?? message.params.exceptionDetails?.text ?? 'exception');
      }
      if (message.method === 'Runtime.consoleAPICalled') {
        problems.push(message.params.args?.map((arg) => arg.value ?? arg.description).join(' '));
      }
    });
    const send = (method, params = {}) => new Promise((resolve) => {
      const id = ++nextId;
      pending.set(id, resolve);
      socket.send(JSON.stringify({ id, method, params }));
    });
    await send('Runtime.enable');
    await send('Page.enable');
    await send('Emulation.setDeviceMetricsOverride', {
      width: viewport.width, height: viewport.height, deviceScaleFactor: 2, mobile: viewport.mobile,
    });
    await send('Page.navigate', { url: `http://127.0.0.1:${port}/index.html` });
    const started = Date.now();
    let ready = false;
    while (Date.now() - started < 20000) {
      const reply = await send('Runtime.evaluate', {
        expression: "document.documentElement.dataset.capture ?? ''", returnByValue: true,
      });
      if (reply.result?.result?.value === 'ready') { ready = true; break; }
      await sleep(100);
    }
    if (!ready) throw new Error(`capture harness never signalled ready: ${problems.slice(-4).join(' | ')}`);
    const probe = `(() => {
      const box = (sel) => { const node = document.querySelector(sel); if (!node) return null;
        const r = node.getBoundingClientRect();
        return [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)]; };
      return JSON.stringify({ scroll: [document.documentElement.scrollHeight, window.innerHeight],
        header: box('header'), home: box('#home-view'), shell: box('.shell'), sidebar: box('#sidebar'),
        work: box('.work'), head: box('.work-head'), lines: box('#home-lines'),
        input: box('.home-input'), bottom: box('#bottom-bar'), nav: box('#open-nav'),
        rowH: (() => { const n = document.querySelector('.sb-row'); return n ? Math.round(n.getBoundingClientRect().height) : null; })(),
        listH: (() => { const n = document.querySelector('.sb-list'); return n ? [Math.round(n.getBoundingClientRect().height), n.scrollHeight] : null; })(),
        rows: document.querySelectorAll('#home-lines .home-line').length,
        navRows: document.querySelectorAll('.sidebar-nav .nav-row').length });
    })()`;
    for (const [name, expression] of viewport.shots) {
      await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      await sleep(400);
      const shot = await send('Page.captureScreenshot', { format: 'png', fromSurface: true });
      const data = shot.result?.data;
      if (!data) throw new Error(`no screenshot data for ${name}`);
      const path = join(outDir, `${name}.png`);
      writeFileSync(path, Buffer.from(data, 'base64'));
      const measured = await send('Runtime.evaluate', { expression: probe, returnByValue: true });
      console.log(`${name} ${viewport.width}x${viewport.height} -> ${path}`);
      console.log(`  box ${measured.result?.result?.value ?? 'n/a'}`);
    }
    socket.close();
  } finally {
    child.kill('SIGTERM');
    await sleep(100);
    rmSync(profile, { recursive: true, force: true });
  }
}

const binary = process.env.PIXIE_CHROME ?? 'google-chrome';
for (const [label, viewport] of Object.entries(VIEWPORTS)) {
  await capture(binary, viewport);
  console.log(`captured ${label}`);
}
server.close();
