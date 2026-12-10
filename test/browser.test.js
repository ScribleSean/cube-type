import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromePath, killOnExit, killProc } from './helpers/chrome.js';
import { encodeMigrationHash } from '../src/migrate.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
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

async function serveRoot() {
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

async function launchBrowser(bin) {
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
    '--host-resolver-rules=MAP fonts.googleapis.com ~NOTFOUND, MAP fonts.gstatic.com ~NOTFOUND, MAP 0.peerjs.com ~NOTFOUND, MAP country-race-turn.scriblesean.workers.dev ~NOTFOUND',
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

  return { evalJs, goto, waitFor, setViewport, errors, close };
}

test('chromePath uses CR_CHROME only, refuses regular Chrome apps, and contains no home-folder path', () => {
  const helperSrc = readFileSync(new URL('./helpers/chrome.js', import.meta.url), 'utf8');
  const testSrc = readFileSync(new URL('./browser.test.js', import.meta.url), 'utf8');
  const localPathRe = new RegExp('Developer' + '/tools');
  assert.doesNotMatch(helperSrc, localPathRe);
  assert.doesNotMatch(helperSrc, /homedir\(/);
  assert.doesNotMatch(testSrc, localPathRe);
  assert.throws(() => chromePath({}), /Set CR_CHROME/);
  assert.throws(
    () => chromePath({ CR_CHROME: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' }),
    /Refusing to drive/,
  );
  assert.throws(
    () => chromePath({ CR_CHROME: '/Applications/Chromium.app/Contents/MacOS/Chromium' }),
    /Refusing to drive/,
  );
  if (process.env.CR_CHROME) {
    const bin = chromePath();
    assert.ok(existsSync(bin));
  }
});

test('real Chrome for Testing smoke: #migrate handoff, discreet race link, ?race & #CODE redirects, and paste handling', async (t) => {
  let bin;
  try { bin = chromePath(); } catch (err) {
    if (/Set CR_CHROME/.test(err.message)) { t.skip(err.message); return; }
    throw err;
  }
  const { server, base } = await serveRoot();
  const browser = await launchBrowser(bin);
  try {
    // 1. Cross-origin #migrate handoff asks before importing: confirm imports profile, scrubs hash, applies theme, skips onboarding
    await browser.setViewport(390, 844, true);
    const payload = {
      version: 1,
      active: 'p1',
      profiles: {
        p1: {
          name: 'alex',
          created: 100,
          onboarded: true,
          settings: { theme: 'frost', sound: false },
          records: [{ mode: 'sprint', time: 19.25, wpm: 60, acc: 0.98, finesse: 0.92, faults: 1, turns: 48, at: 1000 }],
        },
      },
    };
    await browser.goto(`${base}/${encodeMigrationHash(payload)}`);
    await browser.waitFor(`!document.getElementById('migrate').hidden && location.hash === ''`);
    // Before confirming, active profile is still blank default 'player'
    assert.equal(await browser.evalJs(`document.getElementById('btn-profile').textContent`), 'player');
    await browser.evalJs(`document.querySelector('#migrate [data-act="confirm"]').click()`);
    await browser.waitFor(`document.documentElement.dataset.theme === 'frost' && document.getElementById('migrate').hidden`);
    const rootState = await browser.evalJs(`({
      theme: document.documentElement.dataset.theme,
      hash: location.hash,
      onboardingHidden: document.getElementById('onboarding').hidden,
      profileBtn: document.getElementById('btn-profile').textContent,
      profileRight: document.getElementById('btn-profile').getBoundingClientRect().right,
      stored: JSON.parse(localStorage.getItem('cubetype:profiles')),
    })`);
    assert.equal(rootState.theme, 'frost');
    assert.equal(rootState.hash, '');
    assert.equal(rootState.onboardingHidden, true);
    assert.equal(rootState.profileBtn, 'alex');
    assert.ok(rootState.profileRight > 0 && rootState.profileRight <= 390, `#btn-profile must be on-screen at 390px (right=${rootState.profileRight})`);
    assert.equal(rootState.stored.profiles.p1.records[0].time, 19.25);

    // 1b. Crafted #migrate link with fake 0.01s record asks and, when canceled, leaves profiles untouched
    const hostile = {
      version: 1,
      active: 'evil',
      profiles: {
        evil: { name: 'evil', onboarded: true, settings: { theme: 'arcade' }, records: [] },
        p1: { name: 'spoof', records: [{ mode: 'sprint', time: 0.01, wpm: 50, acc: 1, finesse: 1, faults: 0, turns: 20, at: 2000 }] },
      },
    };
    await browser.goto('about:blank');
    await browser.goto(`${base}/${encodeMigrationHash(hostile)}`);
    await browser.waitFor(`!document.getElementById('migrate').hidden`);
    await browser.evalJs(`document.querySelector('#migrate [data-act="cancel"]').click()`);
    const afterCancel = await browser.evalJs(`({
      theme: document.documentElement.dataset.theme,
      profileBtn: document.getElementById('btn-profile').textContent,
      ids: Object.keys(JSON.parse(localStorage.getItem('cubetype:profiles')).profiles),
    })`);
    assert.deepEqual(afterCancel, { theme: 'frost', profileBtn: 'alex', ids: ['p1'] });

    // 2. Discreet race entry inside #profilepanel opens /race/
    await browser.evalJs(`document.getElementById('btn-profile').click()`);
    const panelState = await browser.evalJs(`({
      open: !document.getElementById('profilepanel').hidden,
      raceHref: document.getElementById('link-race').getAttribute('href'),
      hasExport: !!document.getElementById('btn-export'),
      hasImport: !!document.getElementById('btn-import'),
      hasCopyLink: !!document.getElementById('btn-copy-link'),
    })`);
    assert.deepEqual(panelState, { open: true, raceHref: 'race/', hasExport: true, hasImport: true, hasCopyLink: true });
    await browser.evalJs(`document.getElementById('link-race').click()`);
    await browser.waitFor(`location.pathname === '/race/' && typeof window.raceState === 'function' && document.body.dataset.view === 'start'`);

    // 3. Pasting a full invite URL with trailing text into #code extracts only the code and makes Join primary
    const pastedState = await browser.evalJs(`(() => {
      const input = document.getElementById('code');
      const dt = new DataTransfer();
      dt.setData('text/plain', 'https://cube.arackal.org/race/#K7M2P9Q8 see you there');
      input.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
      return { value: input.value, joinPrimary: document.getElementById('join').classList.contains('primary') };
    })()`);
    assert.deepEqual(pastedState, { value: 'K7M2P9Q8', joinPrimary: true });

    // 4. Match-over layout check at 390px, 320px, and 1440px: "Round" heading never truncates, rematch stays 1 line, no overflow
    await browser.evalJs(`(() => {
      document.body.dataset.view = 'over';
      document.getElementById('winner').textContent = 'WWWWWWWWWWWWWWWWWWWW wins 3–2';
      document.getElementById('rounds-me').textContent = 'MMMMMMMMMMMMMMMMMMMM';
      document.getElementById('rounds-op').textContent = 'WWWWWWWWWWWWWWWWWWWW';
      document.getElementById('rounds').innerHTML = '<tr><td>1</td><td>11.00+</td><td>10.50</td><td>WWWWWWWWWWWWWWWWWWWW</td></tr>';
      document.getElementById('rematch').textContent = 'Accept rematch';
      document.getElementById('rematch-note').textContent = 'WWWWWWWWWWWWWWWWWWWW wants a rematch';
      document.getElementById('rematch-note').hidden = false;
    })()`);
    const checkSummary = () => browser.evalJs(`(() => {
      const th1 = document.querySelector('.rounds th:nth-child(1)');
      return {
        rematchH: Math.round(document.getElementById('rematch').getBoundingClientRect().height),
        leaveH: Math.round(document.getElementById('leave').getBoundingClientRect().height),
        roundTruncated: th1.scrollWidth > th1.clientWidth,
        overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
      };
    })()`);
    const layout390 = await checkSummary();
    assert.equal(layout390.rematchH, layout390.leaveH, 'rematch button must not wrap taller than leave at 390px');
    assert.equal(layout390.roundTruncated, false, '"Round" heading must not truncate at 390px');
    assert.equal(layout390.overflow, false, 'no horizontal overflow at 390px');

    await browser.setViewport(320, 568, true);
    const layout320 = await checkSummary();
    assert.equal(layout320.roundTruncated, false, '"Round" heading must not truncate at 320px');
    assert.equal(layout320.overflow, false, 'no horizontal overflow at 320px with 20-char names');

    await browser.setViewport(1440, 900, false);
    const layout1440 = await checkSummary();
    assert.equal(layout1440.roundTruncated, false, '"Round" heading must not truncate at 1440px');
    assert.equal(layout1440.overflow, false, 'no horizontal overflow at 1440px');

    // 5. Back link returns to Cube Type
    await browser.setViewport(390, 844, true);
    await browser.goto(`${base}/race/`);
    await browser.evalJs(`document.querySelector('a.backlink').click()`);
    await browser.waitFor(`location.pathname === '/' && !!document.getElementById('arena')`);

    // 6. ?race redirects immediately to /race/
    await browser.goto(`${base}/?race`);
    await browser.waitFor(`location.pathname === '/race/' && typeof window.raceState === 'function' && document.body.dataset.view === 'start'`);

    // 7. Legacy /#ABCD5 invite link redirects to /race/#ABCD5, pre-fills #code, focuses #name, and makes Join primary
    await browser.goto(`${base}/#ABCD5`);
    await browser.waitFor(`location.pathname === '/race/' && location.hash === '#ABCD5' && document.getElementById('code').value === 'ABCD5'`);
    const inviteState = await browser.evalJs(`({
      code: document.getElementById('code').value,
      focusedId: document.activeElement && document.activeElement.id,
      joinPrimary: document.getElementById('join').classList.contains('primary'),
      quitOutsideResult: !document.getElementById('result').contains(document.getElementById('quit-race')),
    })`);
    assert.deepEqual(inviteState, { code: 'ABCD5', focusedId: 'name', joinPrimary: true, quitOutsideResult: true });

    assert.deepEqual(browser.errors, [], `Uncaught browser errors: ${browser.errors.join(' | ')}`);
  } finally {
    await browser.close();
    server.close();
  }
});
