// A local static server and a headless Chrome for Testing driven over its debugging port. Shared by the
// browser tests and the share-card screenshot script.
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { killOnExit, killProc } from './chrome.js';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const procs = [];
killOnExit(procs);

async function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.on('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });
}

export async function serveRoot() {
  const server = http.createServer((req, res) => {
    const pathname = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname);
    const full = join(ROOT, pathname);
    if (existsSync(full) && statSync(full).isDirectory()) {
      if (!pathname.endsWith('/')) {
        res.writeHead(301, { location: pathname + '/' });
        return res.end();
      }
      const idx = join(full, 'index.html');
      if (!existsSync(idx)) { res.writeHead(404); return res.end(); }
      res.writeHead(200, { 'content-type': TYPES['.html'] });
      return res.end(readFileSync(idx));
    }
    if (!existsSync(full)) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'content-type': TYPES[extname(full)] || 'application/octet-stream' });
    return res.end(readFileSync(full));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { server, base: `http://127.0.0.1:${server.address().port}` };
}

// Tests block every outside host. `fonts: true` lets the web fonts load, for the screenshot script.
export async function launchBrowser(bin, { fonts = false } = {}) {
  const blocked = [...(fonts ? [] : ['fonts.googleapis.com', 'fonts.gstatic.com']), '0.peerjs.com', 'country-race-turn.scriblesean.workers.dev'];
  const port = await freePort();
  const dir = mkdtempSync(join(tmpdir(), 'ct-chrome-'));
  const proc = spawn(bin, [
    '--headless=new',
    '--mute-audio',
    '--no-first-run',
    '--no-default-browser-check',
    '--use-gl=angle',
    '--use-angle=swiftshader',
    '--enable-unsafe-swiftshader',
    `--host-resolver-rules=${blocked.map((h) => `MAP ${h} ~NOTFOUND`).join(', ')}`,
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${dir}`,
    'about:blank',
  ], { stdio: 'ignore', detached: true });
  procs.push(proc);

  let wsUrl = null;
  for (let i = 0; i < 50; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      const target = list.find((x) => x.type === 'page' && x.webSocketDebuggerUrl);
      if (target) { wsUrl = target.webSocketDebuggerUrl; break; }
    } catch {}
    await sleep(150);
  }
  if (!wsUrl) {
    killProc(proc);
    rmSync(dir, { recursive: true, force: true });
    throw new Error('Chrome for Testing did not open a debugging target');
  }

  const ws = new WebSocket(wsUrl);
  let nextId = 0;
  const pending = new Map();
  const listeners = [];
  const errors = [];

  ws.onmessage = (e) => {
    const msg = JSON.parse(e.data);
    if (msg.id && pending.has(msg.id)) {
      pending.get(msg.id)(msg);
      pending.delete(msg.id);
    } else {
      for (const fn of listeners) fn(msg);
    }
  };
  await new Promise((resolve, reject) => {
    ws.onopen = resolve;
    ws.onerror = reject;
  });

  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++nextId;
    const timer = setTimeout(() => { pending.delete(id); reject(new Error(`${method} timed out`)); }, 15000);
    pending.set(id, (msg) => { clearTimeout(timer); resolve(msg); });
    ws.send(JSON.stringify({ id, method, params }));
  });

  listeners.push((m) => {
    if (m.method === 'Runtime.exceptionThrown') {
      errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
    }
  });
  await send('Runtime.enable');
  await send('Page.enable');

  async function evalJs(expression) {
    const res = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (res.result?.exceptionDetails) {
      throw new Error(res.result.exceptionDetails.exception?.description || res.result.exceptionDetails.text);
    }
    return res.result?.result?.value;
  }

  async function goto(url) {
    const loaded = new Promise((resolve) => {
      const onMsg = (m) => {
        if (m.method === 'Page.loadEventFired') {
          const idx = listeners.indexOf(onMsg);
          if (idx >= 0) listeners.splice(idx, 1);
          resolve();
        }
      };
      listeners.push(onMsg);
    });
    await send('Page.navigate', { url });
    await loaded;
  }

  async function waitFor(expr, timeoutMs = 5000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      try { if (await evalJs(expr)) return; } catch {}
      await sleep(50);
    }
    throw new Error(`Timed out waiting for: ${expr}`);
  }

  async function close() {
    try { ws.close(); } catch {}
    killProc(proc);
    const idx = procs.indexOf(proc);
    if (idx >= 0) procs.splice(idx, 1);
    await new Promise((resolve) => {
      if (proc.exitCode !== null || proc.killed) return resolve();
      proc.once('exit', resolve);
      setTimeout(resolve, 1000);
    });
    try { rmSync(dir, { recursive: true, force: true }); } catch {}
  }

  async function setViewport(width, height, mobile = width < 700) {
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile });
    await sleep(100);
  }

  // A real key press, so the browser treats focus as keyboard focus (:focus-visible).
  const KEYS = { Tab: 9, Enter: 13, Escape: 27, ' ': 32 };
  async function press(key, { shift = false } = {}) {
    const base = { key, code: key === ' ' ? 'Space' : key, windowsVirtualKeyCode: KEYS[key], modifiers: shift ? 8 : 0 };
    await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...base });
    if (key === 'Enter' || key === ' ') await send('Input.dispatchKeyEvent', { type: 'char', ...base, text: key === 'Enter' ? '\r' : ' ' });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
  }

  /** The page as PNG bytes. */
  async function screenshot() {
    const res = await send('Page.captureScreenshot', { format: 'png' });
    return Buffer.from(res.result.data, 'base64');
  }

  return { evalJs, goto, waitFor, setViewport, press, screenshot, errors, close };
}
