// Starts a headless browser and talks to it over the DevTools protocol. The browser is the one the
// repo's browser tests use (CR_CHROME, a Chrome for Testing headless shell); see test/helpers/chrome.js.
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromePath, killOnExit, killProc } from '../../test/helpers/chrome.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const procs = [];
let exitHookSet = false;

function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.on('error', reject);
    s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
  });
}

// Every host fails to resolve, so a page can't reach an outside service. The one exception is
// `site`: that name is pointed at the local server, so the page sees its real address in links it
// shows. `allowHosts` opens named hosts again (the web fonts, when asked for).
function resolverRules(site, allowHosts) {
  return [`MAP ${site.host} 127.0.0.1:${site.port}`, 'MAP * ~NOTFOUND', 'EXCLUDE localhost', ...allowHosts.map((h) => `EXCLUDE ${h}`)].join(', ');
}

export function browserPath() { return chromePath(); }

export async function launch({ site, allowHosts = [] }) {
  const bin = chromePath();
  if (!exitHookSet) { killOnExit(procs); exitHookSet = true; }
  const port = await freePort();
  const dir = mkdtempSync(join(tmpdir(), 'ct-capture-'));
  const proc = spawn(bin, [
    '--headless=new', '--mute-audio', '--no-first-run', '--no-default-browser-check', '--hide-scrollbars',
    '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
    '--force-color-profile=srgb', '--font-render-hinting=none', '--disable-lcd-text',
    // Finish every drawing stage before a frame is shown, so a screenshot never holds a stale tile.
    '--run-all-compositor-stages-before-draw', '--disable-checker-imaging', '--disable-partial-raster', '--disable-threaded-animation',
    // Put the page together on the CPU. With the GPU path, a scaled or fading element could come
    // out one shade different in a pixel or two from run to run.
    '--disable-gpu-compositing',
    `--host-resolver-rules=${resolverRules(site, allowHosts)}`,
    // Plain http to the mapped name: no upgrade to https, and treat it like the real (secure) site.
    '--disable-features=HttpsUpgrades,HttpsFirstBalancedModeAutoEnable', `--unsafely-treat-insecure-origin-as-secure=http://${site.host}`,
    `--remote-debugging-port=${port}`, `--user-data-dir=${dir}`, 'about:blank',
  ], { stdio: 'ignore', detached: true });
  procs.push(proc);

  let wsUrl = null;
  for (let i = 0; i < 80 && !wsUrl; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      wsUrl = (list.find((x) => x.type === 'page' && x.webSocketDebuggerUrl) || {}).webSocketDebuggerUrl || null;
    } catch {}
    if (!wsUrl) await sleep(150);
  }
  const cleanup = () => {
    killProc(proc);
    const i = procs.indexOf(proc);
    if (i >= 0) procs.splice(i, 1);
    try { rmSync(dir, { recursive: true, force: true }); } catch {}
  };
  if (!wsUrl) { cleanup(); throw new Error('The browser did not open a debugging target.'); }

  const ws = new WebSocket(wsUrl);
  let nextId = 0;
  const pending = new Map(), listeners = new Set(), errors = [];
  ws.onmessage = (e) => {
    const msg = JSON.parse(e.data);
    if (msg.id && pending.has(msg.id)) { const done = pending.get(msg.id); pending.delete(msg.id); done(msg); }
    else for (const fn of listeners) fn(msg);
  };
  // From here on, a failure must still stop the browser and remove its profile folder.
  const orCleanUp = async (work) => { try { return await work(); } catch (err) { try { ws.close(); } catch {} cleanup(); throw err; } };
  await orCleanUp(() => new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = () => reject(new Error('Could not connect to the browser.')); }));

  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++nextId;
    const timer = setTimeout(() => { pending.delete(id); reject(new Error(`${method} timed out`)); }, 30000);
    pending.set(id, (msg) => {
      clearTimeout(timer);
      if (msg.error) reject(new Error(`${method}: ${msg.error.message}`)); else resolve(msg.result);
    });
    ws.send(JSON.stringify({ id, method, params }));
  });
  const on = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
  on((m) => {
    if (m.method === 'Runtime.exceptionThrown') {
      const d = m.params.exceptionDetails;
      errors.push((d.exception && d.exception.description) || d.text);
    }
  });
  await orCleanUp(async () => {
    await send('Runtime.enable');
    await send('Page.enable');
    await send('Emulation.setFocusEmulationEnabled', { enabled: true });
  });

  async function evalJs(expression) {
    const res = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (res.exceptionDetails) throw new Error((res.exceptionDetails.exception && res.exceptionDetails.exception.description) || res.exceptionDetails.text);
    return res.result.value;
  }

  async function goto(url) {
    const loaded = new Promise((resolve) => {
      const off = on((m) => { if (m.method === 'Page.loadEventFired') { off(); resolve(); } });
    });
    await send('Page.navigate', { url });
    await loaded;
  }

  // Polls in real time. Used only before a capture starts, while the page loads.
  async function waitFor(expression, timeoutMs = 15000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      try { if (await evalJs(expression)) return; } catch {}
      await sleep(50);
    }
    throw new Error(`Timed out waiting for: ${expression}`);
  }

  async function setViewport({ width, height, scale = 1, mobile = false }) {
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile });
  }

  async function screenshot() {
    const { data } = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
    return Buffer.from(data, 'base64');
  }

  async function close() {
    try { ws.close(); } catch {}
    cleanup();
    await new Promise((resolve) => {
      if (proc.exitCode !== null) return resolve();
      proc.once('exit', resolve);
      setTimeout(resolve, 1000);
    });
  }

  return { send, on, evalJs, goto, waitFor, setViewport, screenshot, close, errors };
}
