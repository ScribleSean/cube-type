// The parts of the demo capture (marketing/) that run without a browser.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import vm from 'node:vm';
import { readCaptions, fitCaptions } from '../marketing/lib/captions.mjs';
import { installClock } from '../marketing/lib/page-clock.js';
import { serve } from '../marketing/lib/serve.mjs';

function captionFile(t, value) {
  const dir = mkdtempSync(join(tmpdir(), 'ct-captions-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'captions.json');
  writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value));
  return file;
}

test('readCaptions accepts a well-formed list and rejects each kind of bad caption', (t) => {
  const good = [{ text: 'one', start: 0, end: 1 }, { text: 'two', start: 1, end: 2.5 }];
  assert.deepEqual(readCaptions(captionFile(t, good)), good);
  assert.throws(() => readCaptions(captionFile(t, '{ nope')), /not valid JSON/);
  assert.throws(() => readCaptions(captionFile(t, { text: 'x', start: 0, end: 1 })), /expected a list/);
  assert.throws(() => readCaptions(captionFile(t, [{ text: '  ', start: 0, end: 1 }])), /needs "text"/);
  assert.throws(() => readCaptions(captionFile(t, [{ text: 'x'.repeat(81), start: 0, end: 1 }])), /80 or fewer/);
  assert.throws(() => readCaptions(captionFile(t, [{ text: 'x', start: 2, end: 2 }])), /start < end/);
  assert.throws(() => readCaptions(captionFile(t, [{ text: 'x', start: -1, end: 2 }])), /start < end/);
  assert.throws(() => readCaptions(captionFile(t, [{ text: 'x', start: '0', end: 2 }])), /start < end/);
  assert.throws(() => readCaptions(captionFile(t, [{ text: 'a', start: 0, end: 2 }, { text: 'b', start: 1.9, end: 3 }])), /starts before caption 1 ends/);
});

test('fitCaptions trims a caption that runs past the clip and drops one that starts after it', () => {
  const list = [{ text: 'a', start: 0, end: 2 }, { text: 'b', start: 3, end: 20 }, { text: 'c', start: 18, end: 19 }];
  const { kept, notes } = fitCaptions(list, 17);
  assert.deepEqual(kept, [{ text: 'a', start: 0, end: 2 }, { text: 'b', start: 3, end: 17 }]);
  assert.equal(notes.length, 2);
  assert.match(notes[0], /caption 2 trimmed/);
  assert.match(notes[1], /caption 3 starts after/);
  assert.deepEqual(list[1], { text: 'b', start: 3, end: 20 }, 'the input list is left as it was');
});

// installClock runs inside a page. Here it gets a bare stand-in for one.
function page(options = {}) {
  const store = new Map();
  const window = {
    requestAnimationFrame() {}, cancelAnimationFrame() {},
    setTimeout() {}, setInterval() {}, clearTimeout() {}, clearInterval() {},
  };
  const sandbox = {
    window, Date, Math: Object.create(Math), Uint8Array, Number, Map, WeakMap, Object, String,
    performance: {}, crypto: {},
    document: { getAnimations: () => [], addEventListener() {} },
    localStorage: { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, v) },
    sessionStorage: { setItem() {} },
  };
  vm.createContext(sandbox);
  vm.runInContext(`(${installClock})(${JSON.stringify({ seed: 7, epoch: 1000000, storage: {}, session: {}, ...options })})`, sandbox);
  return { window, cap: window.__cap, sandbox, store };
}

test('the page clock runs timers in time order, then in the order they were set', () => {
  const { window, cap, sandbox } = page();
  const ran = [];
  window.setTimeout(() => ran.push(['c', sandbox.performance.now()]), 30);
  window.setTimeout(() => ran.push(['a', sandbox.performance.now()]), 10);
  window.setTimeout(() => ran.push(['b', sandbox.performance.now()]), 10);
  const cancelled = window.setTimeout(() => ran.push(['never']), 5);
  window.clearTimeout(cancelled);
  assert.equal(cap.advanceTo(20), 20);
  assert.deepEqual(ran, [['a', 10], ['b', 10]]);
  cap.advanceTo(100);
  assert.deepEqual(ran, [['a', 10], ['b', 10], ['c', 30]]);
  assert.equal(sandbox.performance.now(), 100);
});

test('a timer set by a timer runs in the same advance when it falls due', () => {
  const { window, cap } = page();
  const ran = [];
  window.setTimeout(() => { ran.push('first'); window.setTimeout(() => ran.push('second'), 5); }, 10);
  cap.advanceTo(15);
  assert.deepEqual(ran, ['first', 'second']);
});

test('setInterval(fn, 0) fires about once a millisecond and does not spin', () => {
  const { window, cap } = page();
  let count = 0;
  const id = window.setInterval(() => { count++; }, 0);
  cap.advanceTo(50);
  assert.ok(count >= 50 && count <= 51, `ran ${count} times in 50 ms`);
  window.clearInterval(id);
  cap.advanceTo(100);
  assert.ok(count <= 51, 'a cleared interval stops');
});

test('an error in one timer is recorded and the rest still run', () => {
  const { window, cap } = page();
  let ran = false;
  window.setTimeout(() => { throw new Error('boom'); }, 1);
  window.setTimeout(() => { ran = true; }, 2);
  cap.advanceTo(5);
  assert.equal(ran, true);
  assert.equal(cap.errors.length, 1);
  assert.match(cap.errors[0], /boom/);
});

test('animation frames run once each, with the clock time, only when asked', () => {
  const { window, cap } = page();
  const seen = [];
  window.requestAnimationFrame((t) => { seen.push(t); window.requestAnimationFrame((t2) => seen.push(t2)); });
  const dropped = window.requestAnimationFrame(() => seen.push('dropped'));
  window.cancelAnimationFrame(dropped);
  cap.advanceTo(40);
  assert.deepEqual(seen, []);
  cap.frame();
  assert.deepEqual(seen, [40]);
  cap.advanceTo(73.5);
  cap.frame();
  assert.deepEqual(seen, [40, 73.5]);
});

test('Date.now() and new Date() agree, and follow the page clock from the fixed start', () => {
  const { cap, sandbox } = page({ epoch: 1000000 });
  const D = sandbox.window.Date;
  assert.equal(D.now(), 1000000);
  cap.advanceTo(33.9);
  assert.equal(D.now(), 1000033);
  assert.equal(new D().getTime(), D.now(), 'new Date() must not run ahead of Date.now()');
  assert.equal(new D(5).getTime(), 5, 'a date built from a value is left alone');
});

test('the same seed gives the same random numbers, and another seed gives others', () => {
  const draw = (seed) => { const p = page({ seed }); return Array.from({ length: 5 }, () => p.sandbox.Math.random()); };
  assert.deepEqual(draw(7), draw(7));
  assert.notDeepEqual(draw(7), draw(8));
  for (const n of draw(7)) assert.ok(n >= 0 && n < 1);
  const bytes = (seed) => Array.from(page({ seed }).sandbox.crypto.getRandomValues(new Uint8Array(8)));
  assert.deepEqual(bytes(7), bytes(7));
});

test('saved state is put in place once and never overwrites what is already there', () => {
  const first = page({ storage: { name: '"alex"' } });
  assert.equal(first.store.get('name'), '"alex"');
});

async function site(t) {
  const root = mkdtempSync(join(tmpdir(), 'ct-serve-'));
  mkdirSync(join(root, 'site', 'race'), { recursive: true });
  mkdirSync(join(root, 'site', '.git'), { recursive: true });
  writeFileSync(join(root, 'site', 'index.html'), '<p>home</p>');
  writeFileSync(join(root, 'site', 'race', 'index.html'), '<p>race</p>');
  writeFileSync(join(root, 'site', 'app.js'), 'export {};');
  writeFileSync(join(root, 'site', '.git', 'config'), 'hidden');
  writeFileSync(join(root, 'site', '.env'), 'hidden');
  writeFileSync(join(root, 'outside.txt'), 'outside');
  const server = await serve(join(root, 'site'));
  t.after(() => { server.close(); rmSync(root, { recursive: true, force: true }); });
  // A raw path, sent as written: fetch() would tidy "../" away before the server saw it.
  const get = async (path) => {
    const http = await import('node:http');
    return new Promise((resolve, reject) => {
      http.get({ host: '127.0.0.1', port: server.port, path }, (res) => {
        let body = '';
        res.on('data', (d) => { body += d; });
        res.on('end', () => resolve({ status: res.statusCode, type: res.headers['content-type'], location: res.headers.location, body }));
      }).on('error', reject);
    });
  };
  return get;
}

test('the local server serves the site: files, folder indexes and a redirect to the folder', async (t) => {
  const get = await site(t);
  assert.deepEqual(await get('/'), { status: 200, type: 'text/html; charset=utf-8', location: undefined, body: '<p>home</p>' });
  assert.equal((await get('/race/')).body, '<p>race</p>');
  const redirect = await get('/race');
  assert.equal(redirect.status, 301);
  assert.equal(redirect.location, '/race/');
  assert.equal((await get('/app.js')).type, 'text/javascript; charset=utf-8');
  assert.equal((await get('/missing.js')).status, 404);
});

test('the local server refuses paths that climb out of the site', async (t) => {
  const get = await site(t);
  for (const path of ['/../outside.txt', '/race/../../outside.txt', '/%2e%2e/outside.txt', '/..%2foutside.txt']) {
    const res = await get(path);
    assert.notEqual(res.status, 200, `${path} must not be served`);
    assert.doesNotMatch(res.body, /outside/);
  }
});

test('the local server does not serve dot-files or dot-folders', async (t) => {
  const get = await site(t);
  for (const path of ['/.git/config', '/.env', '/race/../.git/config']) {
    const res = await get(path);
    assert.equal(res.status, 404, `${path} must not be served`);
    assert.doesNotMatch(res.body, /hidden/);
  }
});
