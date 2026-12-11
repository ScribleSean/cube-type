// A minimal Chrome DevTools Protocol client over the browser-level WebSocket, with flat sessions.
// Uses the repo's Chromium helper: CR_CHROME must point at a Chrome for Testing headless shell.
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { killProc } from '../test/helpers/chrome.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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

/**
 * Starts the headless shell and connects to its browser target.
 * Returns { send(method, params, sessionId), on(fn), off(fn), proc, close() }.
 */
export async function launch(bin, { procs = [] } = {}) {
  const port = await freePort();
  const dir = mkdtempSync(join(tmpdir(), 'qa-clicker-'));
  const proc = spawn(bin, [
    '--headless=new',
    '--mute-audio',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-background-networking',
    '--disable-component-update',
    '--disable-sync',
    '--use-gl=angle',
    '--use-angle=swiftshader',
    '--enable-unsafe-swiftshader',
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${dir}`,
    'about:blank',
  ], { stdio: 'ignore', detached: true });
  procs.push(proc);

  let wsUrl = null;
  for (let i = 0; i < 60 && !wsUrl; i++) {
    try {
      const v = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
      wsUrl = v.webSocketDebuggerUrl || null;
    } catch {}
    if (!wsUrl) await sleep(150);
  }
  const cleanup = () => {
    killProc(proc);
    const i = procs.indexOf(proc);
    if (i >= 0) procs.splice(i, 1);
    try { rmSync(dir, { recursive: true, force: true }); } catch {}
  };
  if (!wsUrl) { cleanup(); throw new Error('Chrome for Testing did not open a debugging endpoint'); }

  const ws = new WebSocket(wsUrl);
  let nextId = 0;
  const pending = new Map();
  const listeners = new Set();
  ws.onmessage = (e) => {
    const msg = JSON.parse(e.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject, method } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(`${method}: ${msg.error.message}`));
      else resolve(msg.result || {});
    } else {
      for (const fn of [...listeners]) fn(msg);
    }
  };
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  ws.onclose = () => {
    for (const { reject, method } of pending.values()) reject(new Error(`${method}: browser connection closed`));
    pending.clear();
  };

  function send(method, params = {}, sessionId, timeoutMs = 15000) {
    return new Promise((resolve, reject) => {
      const id = ++nextId;
      const timer = setTimeout(() => { pending.delete(id); reject(new Error(`${method} timed out`)); }, timeoutMs);
      pending.set(id, {
        method,
        resolve: (v) => { clearTimeout(timer); resolve(v); },
        reject: (e) => { clearTimeout(timer); reject(e); },
      });
      const msg = { id, method, params };
      if (sessionId) msg.sessionId = sessionId;
      ws.send(JSON.stringify(msg));
    });
  }

  async function close() {
    try { ws.close(); } catch {}
    killProc(proc);
    await new Promise((resolve) => {
      if (proc.exitCode !== null || proc.signalCode) return resolve();
      proc.once('exit', resolve);
      setTimeout(resolve, 1000);
    });
    cleanup();
  }

  return { send, on: (fn) => listeners.add(fn), off: (fn) => listeners.delete(fn), proc, close };
}
