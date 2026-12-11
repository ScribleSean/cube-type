// A small driver for the replay browser tests: serves the repo and steers a Chrome for Testing
// headless shell over the DevTools protocol. The browser itself comes from test/helpers/chrome.js.
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { killOnExit, killProc } from '../helpers/chrome.js';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon',
};
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const procs = [];
killOnExit(procs);

export async function serveRoot() {
  const server = http.createServer((req, res) => {
    const pathname = normalize(decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname));
    let full = join(ROOT, pathname);
    if (existsSync(full) && statSync(full).isDirectory()) full = join(full, 'index.html');
    if (!full.startsWith(ROOT) || !existsSync(full)) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'content-type': TYPES[extname(full)] || 'application/octet-stream', 'cache-control': 'no-store' });
    res.end(readFileSync(full));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { server, base: `http://127.0.0.1:${server.address().port}` };
}

function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.on('error', reject);
    s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
  });
}

// Each launch is a fresh profile: an empty user-data directory that is removed on close.
export async function launchBrowser(bin) {
  const port = await freePort();
  const dir = mkdtempSync(join(tmpdir(), 'ct-replay-'));
  const proc = spawn(bin, [
    '--headless=new', '--mute-audio', '--no-first-run', '--no-default-browser-check',
    '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
    // Font hosts do not resolve, so a test run reaches nothing outside this machine. Requests to them are still seen and counted.
    '--host-resolver-rules=MAP fonts.googleapis.com ~NOTFOUND, MAP fonts.gstatic.com ~NOTFOUND',
    `--remote-debugging-port=${port}`, `--user-data-dir=${dir}`, 'about:blank',
  ], { stdio: 'ignore', detached: true });
  procs.push(proc);

  let wsUrl = null;
  for (let i = 0; i < 60 && !wsUrl; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      wsUrl = list.find((x) => x.type === 'page' && x.webSocketDebuggerUrl)?.webSocketDebuggerUrl || null;
    } catch {}
    if (!wsUrl) await sleep(150);
  }
  if (!wsUrl) {
    killProc(proc);
    rmSync(dir, { recursive: true, force: true });
    throw new Error('Chrome for Testing did not open a debugging target');
  }

  const ws = new WebSocket(wsUrl);
  let nextId = 0;
  const pending = new Map(), listeners = [], errors = [], requests = [];
  ws.onmessage = (e) => {
    const msg = JSON.parse(e.data);
    if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
    else for (const fn of [...listeners]) fn(msg);
  };
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });

  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++nextId;
    const timer = setTimeout(() => { pending.delete(id); reject(new Error(`${method} timed out`)); }, 15000);
    pending.set(id, (msg) => { clearTimeout(timer); resolve(msg); });
    ws.send(JSON.stringify({ id, method, params }));
  });

  listeners.push((m) => {
    if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
    // Every request the page makes, of any kind, with where it was going.
    if (m.method === 'Network.requestWillBeSent') requests.push(m.params.request.url);
    if (m.method === 'Network.webSocketCreated') requests.push(m.params.url);
  });
  await send('Runtime.enable');
  await send('Page.enable');
  await send('Network.enable');

  async function evalJs(expression) {
    const res = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true, userGesture: true });
    if (res.result?.exceptionDetails) throw new Error(res.result.exceptionDetails.exception?.description || res.result.exceptionDetails.text);
    return res.result?.result?.value;
  }
  async function goto(url) {
    const loaded = new Promise((resolve) => {
      const onMsg = (m) => {
        if (m.method !== 'Page.loadEventFired') return;
        listeners.splice(listeners.indexOf(onMsg), 1);
        resolve();
      };
      listeners.push(onMsg);
    });
    await send('Page.navigate', { url });
    await loaded;
  }
  async function waitFor(expr, timeoutMs = 8000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      try { if (await evalJs(expr)) return; } catch {}
      await sleep(40);
    }
    throw new Error(`Timed out waiting for: ${expr}`);
  }
  async function close() {
    try { ws.close(); } catch {}
    killProc(proc);
    const i = procs.indexOf(proc);
    if (i >= 0) procs.splice(i, 1);
    await new Promise((resolve) => {
      if (proc.exitCode !== null || proc.killed) return resolve();
      proc.once('exit', resolve);
      setTimeout(resolve, 1000);
    });
    try { rmSync(dir, { recursive: true, force: true }); } catch {}
  }

  return {
    evalJs, goto, waitFor, close, errors, requests, send,
    async setViewport(width, height, mobile = width < 700) {
      await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile });
      await sleep(120);
    },
    reducedMotion: (on) => send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: on ? 'reduce' : '' }] }),
    allowClipboard: (origin) => send('Browser.grantPermissions', { origin, permissions: ['clipboardReadWrite', 'clipboardSanitizedWrite'] }),
    async key(key, { shift = false, code = key.length === 1 ? `Key${key.toUpperCase()}` : key } = {}) {
      const base = { key, code, modifiers: shift ? 8 : 0, text: key.length === 1 ? key : undefined };
      await send('Input.dispatchKeyEvent', { type: 'keyDown', ...base });
      await send('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
    },
    // A real drag: press at (x0, y), move in steps to (x1, y), release.
    async drag(x0, x1, y, steps = 8) {
      await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: x0, y, button: 'left', buttons: 1, clickCount: 1 });
      for (let i = 1; i <= steps; i++) {
        await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x0 + ((x1 - x0) * i) / steps, y, button: 'left', buttons: 1 });
        await sleep(16);
      }
      await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: x1, y, button: 'left', buttons: 0, clickCount: 1 });
    },
    async click(x, y) {
      await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 });
      await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1 });
    },
    async screenshot() {
      const res = await send('Page.captureScreenshot', { format: 'png' });
      return Buffer.from(res.result.data, 'base64');
    },
  };
}
