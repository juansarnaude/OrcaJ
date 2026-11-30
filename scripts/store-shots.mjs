// Screenshots for Orca's plugin page: the real editor bundles from dist/ rendered in headless Microsoft Edge (or Chrome),
// with a stand-in Orca host whose answers come from a demo project on disk (its files and its Git history).
// Usage: npm run build && node scripts/store-shots.mjs <demo-project-folder>
import { execFileSync, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';

const demo = path.resolve(process.argv[2] ?? '');
if (!process.argv[2] || !existsSync(path.join(demo, 'pom.xml'))) throw new Error('Usage: node scripts/store-shots.mjs <demo-project-folder>');
const SHOWN = '/home/dev/orcaj-demo'; // neutral path shown in the screenshots instead of the real one
const output = path.resolve('assets/screenshots');
const browser = [process.env.BROWSER, 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find((file) => file && existsSync(file));
if (!browser) throw new Error('Set BROWSER to a Chromium-based browser');

const files = {};
async function collect(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) { if (!['.git', 'target', '.orcaj'].includes(entry.name)) await collect(full); }
    else if (entry.name.endsWith('.java')) files[path.relative(demo, full).split(path.sep).join('/')] = (await readFile(full, 'utf8')).replace(/\r\n/g, '\n');
  }
}
await collect(demo);
const find = (suffix) => Object.keys(files).find((name) => name.endsWith(suffix));
const position = (text, offset) => { const before = text.slice(0, offset).split('\n'); return { line: before.length - 1, character: before.at(-1).length }; };
function target(file, offset, length) {
  const text = files[file];
  const start = position(text, offset), end = position(text, offset + length);
  return { uri: `file://${SHOWN}/${file}`, label: file, range: { start, end }, symbol: text.slice(offset, offset + length), packageName: /package\s+([\w.]+);/.exec(text)?.[1], module: 'shop', signature: text.split('\n')[start.line].trim(), source: 'project' };
}
const declaration = (file, word) => target(file, files[file].search(new RegExp(`\\b${word}\\(`)), word.length);

const service = find('orders/OrderService.java');
const implementations = ['payments/CardGateway.java', 'payments/TransferGateway.java'].map((name) => declaration(find(name), 'charge'));
const references = Object.keys(files).sort().flatMap((file) => [...files[file].matchAll(/\bOrder\b/g)]
  .filter((match) => !/^\s*(import|package)\b/.test(files[file].slice(files[file].lastIndexOf('\n', match.index) + 1)))
  .map((match) => target(file, match.index, 'Order'.length)));
const fileTargets = Object.keys(files).sort().map((file) => ({ uri: `file://${SHOWN}/${file}`, label: file, symbol: file.split('/').pop(), range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } } }));

const git = (...args) => execFileSync('git', ['-C', demo, ...args], { encoding: 'utf8' });
const [head, parent] = git('log', '-2', '--format=%H').trim().split('\n');
const history = git('log', '-5', '--format=%H%x00%s%x00%aI').trim().split('\n').map((line) => { const [revision, subject, date] = line.split('\0'); return { revision, subject, date }; });
const changed = git('diff', '--name-only', parent, head, '--').trim().split('\n').filter((name) => name.endsWith('.java'));
const reviewed = changed[0];
const review = {
  initialize: { repositories: [SHOWN], workspace: SHOWN, selector: 'demo' },
  history,
  commit: { revision: head, parent, subject: history[0].subject, date: history[0].date, files: changed.map((name) => ({ status: 'M', beforePath: name, afterPath: name })) },
  file: { before: { repository: SHOWN, revision: parent, path: reviewed, side: 'before', text: git('show', `${parent}:${reviewed}`).replace(/\r\n/g, '\n') }, after: { repository: SHOWN, revision: head, path: reviewed, side: 'after', text: git('show', `${head}:${reviewed}`).replace(/\r\n/g, '\n') }, generation: 1 }
};

const scenes = {
  '1-editor': { page: 'editor', file: service, caption: 'Java with Spring and Lombok, colored by the language server' },
  '2-implementations': { page: 'editor', file: service, keys: [{ key: 'b', ctrlKey: true, altKey: true }], targets: implementations, kind: 'implementation' },
  '3-references': { page: 'editor', file: service, keys: [{ key: 'F12', shiftKey: true }], targets: references, kind: 'references' },
  '4-find-file': { page: 'editor', file: service, keys: [{ key: 'n', ctrlKey: true, shiftKey: true }], type: 'gate' },
  '5-commit-review': { page: 'review' }
};

// Runs inside the page before the plugin's own module: a stand-in for Orca's frame API.
const host = (scene, data) => `<script>
(() => {
  const scene = ${JSON.stringify(scene).replaceAll('<', '\\u003c')};
  const data = ${JSON.stringify(data).replaceAll('<', '\\u003c')};
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const text = scene.file ? data.files[scene.file] : '{}';
  const answers = {
    attach: () => ({ uri: 'file://' + data.shown + '/' + scene.file, path: data.shown + '/' + scene.file, root: data.shown }),
    'history-state': () => ({ back: true, forward: false }),
    semantic: () => [], 'review-semantic': () => [], 'review-definition': () => [],
    navigate: () => ({ targets: scene.targets || [], kind: scene.kind || 'definition' }),
    files: (input) => { const query = String(input.query || '').toLowerCase(); const list = data.fileTargets.filter((t) => t.label.toLowerCase().includes(query)); return { targets: list, total: list.length }; },
    preview: (input) => ({ text: data.files[input.label] || '', firstLine: 0, range: input.range, path: input.label }),
    'review-initialize': () => data.review.initialize, 'review-history': () => data.review.history,
    'review-load': () => data.review.commit, 'review-file': () => data.review.file
  };
  window.orca = {
    settings: { get: async (key) => key ? 'orca' : { syntaxPalette: 'orca' }, set: async () => {}, onDidChange: () => ({ dispose() {} }) },
    document: { session: async () => ({ value: text, readOnly: false, change() {}, flush: async () => {}, onReplace: () => ({ dispose() {} }), dispose() {} }) },
    plugin: {
      on: (name, handler) => { if (name === 'server-state') setTimeout(() => handler({ ready: true }), 50); return { dispose() {} }; },
      request: async (name, input) => { await sleep(10); return (answers[name] || (() => ({ ok: true })))(input || {}); }
    }
  };
  addEventListener('load', async () => {
    if (scene.page === 'review') {
      for (let i = 0; i < 200 && !document.querySelector('.cm-mergeView'); i++) await sleep(20);
      await sleep(600);
      window.__shotReady = true;
      return;
    }
    for (let i = 0; i < 200 && !/Connected/.test(document.getElementById('status-text')?.textContent || ''); i++) await sleep(20);
    if (!scene.keys && !scene.type) { await sleep(300); window.__shotReady = true; return; }
    await sleep(200);
    const content = document.querySelector('.cm-content');
    for (const key of scene.keys || []) content.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...key }));
    if (scene.type) {
      await sleep(250);
      const input = document.querySelector('.java-picker-search');
      if (!input) throw new Error('file search did not open');
      input.value = scene.type;
      input.dispatchEvent(new Event('input', { bubbles: true }));
    }
    await sleep(900);
    window.__shotReady = true;
  });
})();
</script>`;
const theme = `<style>:root{--orca-background:#111113;--orca-foreground:#e7e7ea;--orca-card:#18181b;--orca-popover:#1b1b1f;--orca-popover-foreground:#e7e7ea;--orca-muted:#232328;--orca-muted-foreground:#9b9ba4;--orca-border:#2c2c33;--orca-primary:#5b8cff;--orca-accent:#23304a;--orca-ring:#5b8cff;--orca-destructive:#f87171}</style>`;

const data = { files, shown: SHOWN, fileTargets, review };
const server = createServer(async (request, response) => {
  try {
    const url = new URL(request.url, 'http://localhost');
    const scene = scenes[url.searchParams.get('scene')];
    if (scene && url.pathname === '/') {
      const page = await readFile(scene.page === 'review' ? 'dist/review.html' : 'dist/editor.html', 'utf8');
      response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      response.end(page.replace('</head>', `${theme}</head>`).replace('<script type="module"', `${host(scene, data)}<script type="module"`));
      return;
    }
    const file = path.join('dist', path.normalize(url.pathname).replace(/^[\\/]+/, ''));
    if (!file.startsWith(`dist${path.sep}`) || !existsSync(file)) { response.writeHead(404); response.end(); return; }
    response.writeHead(200, { 'Content-Type': file.endsWith('.css') ? 'text/css' : 'text/javascript' });
    response.end(await readFile(file));
  } catch (error) { response.writeHead(500); response.end(String(error)); }
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const port = server.address().port;

await mkdir(output, { recursive: true });
const profile = await mkdtemp(path.join(tmpdir(), 'orcaj-shots-'));
const edge = spawn(browser, ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--no-first-run', '--no-default-browser-check', `--user-data-dir=${profile}`, '--remote-debugging-port=0', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
try {
  const devtools = await new Promise((resolve, reject) => {
    let text = '';
    edge.stderr.on('data', (chunk) => { text += chunk; const match = /DevTools listening on (ws:\/\/\S+)/.exec(text); if (match) resolve(match[1]); });
    edge.on('exit', (code) => reject(new Error(`browser exited with ${code}`)));
  });
  const debugPort = new URL(devtools).port;
  for (const name of Object.keys(scenes)) {
    const page = await (await fetch(`http://127.0.0.1:${debugPort}/json/new?about:blank`, { method: 'PUT' })).json();
    const socket = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
    let id = 0;
    const pending = new Map();
    socket.onmessage = (event) => { const message = JSON.parse(event.data); pending.get(message.id)?.(message); pending.delete(message.id); };
    const call = (method, params = {}) => new Promise((resolve, reject) => {
      const n = ++id;
      pending.set(n, (message) => message.error ? reject(new Error(`${method}: ${message.error.message}`)) : resolve(message.result));
      socket.send(JSON.stringify({ id: n, method, params }));
    });
    await call('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1.25, mobile: false });
    await call('Emulation.setLocaleOverride', { locale: 'en-US' });
    await call('Emulation.setTimezoneOverride', { timezoneId: 'UTC' });
    await call('Page.enable');
    await call('Page.navigate', { url: `http://127.0.0.1:${port}/?scene=${name}` });
    let ready = false;
    for (let i = 0; i < 150 && !ready; i++) {
      await sleep(100);
      ready = (await call('Runtime.evaluate', { expression: 'window.__shotReady === true', returnByValue: true })).result.value === true;
    }
    if (!ready) throw new Error(`${name}: the page never became ready`);
    const { data: png } = await call('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
    const file = path.join(output, `${name}.png`);
    await writeFile(file, Buffer.from(png, 'base64'));
    socket.close();
    console.log(file);
  }
} finally {
  server.close();
  edge.kill();
  await sleep(500);
  await rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
