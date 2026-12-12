import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { raceCard } from '../src/share/model.js';

const LOGIC_SRC = readFileSync(new URL('../race/logic.js', import.meta.url), 'utf8');
const CORE_SRC = readFileSync(new URL('../race/race-core.js', import.meta.url), 'utf8');
const RACE_SRC = readFileSync(new URL('../race/race.js', import.meta.url), 'utf8');
const RACE_HTML = readFileSync(new URL('../race/index.html', import.meta.url), 'utf8');
const RACE_CSS = readFileSync(new URL('../race/race.css', import.meta.url), 'utf8');

// Extract real ancestor relationships (id + data-v) from race/index.html so stub click()
// cannot click buttons trapped inside a hidden ancestor or an inactive view.
function parseHtmlAncestors(html) {
  const voidTags = new Set(['meta', 'link', 'input', 'br', 'hr', 'img']);
  const stack = [];
  const ancestors = new Map(); // id -> array of { id, view } from nearest parent outward
  const tagRe = /<(\/?)([a-z0-9-]+)([^>]*)>/gi;
  let m;
  while ((m = tagRe.exec(html))) {
    const [, closing, rawTag, attrs] = m;
    const tag = rawTag.toLowerCase();
    if (closing) {
      while (stack.length && stack.pop().tag !== tag) {}
      continue;
    }
    const id = attrs.match(/\bid="([^"]+)"/)?.[1] || '';
    const view = attrs.match(/\bdata-v="([^"]+)"/)?.[1] || '';
    if (id) {
      ancestors.set(id, stack.slice().reverse().filter((x) => x.id || x.view));
    }
    if (!voidTags.has(tag) && !attrs.trim().endsWith('/')) {
      stack.push({ tag, id, view });
    }
  }
  return ancestors;
}
const HTML_ANCESTORS = parseHtmlAncestors(RACE_HTML);

const ELEMENT_IDS = [
  'conn', 'name', 'host', 'code', 'join',
  'room-code', 'invite-url', 'copy', 'share', 'quit-lobby',
  'me-name', 'me-score', 'op-score', 'op-name', 'round', 'pips', 'op-state',
  'scramble', 'net', 'pad', 'time', 'cancel',
  'result', 'result-line', 'my-time-label', 'my-time', 'op-time-label', 'op-time',
  'next', 'next-wait', 'quit-race',
  'winner', 'rounds-me', 'rounds-op', 'rounds', 'rematch-note', 'rematch', 'leave',
];

function createStorage(initial = {}, { blocked = false } = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem(k) { return map.has(k) ? map.get(k) : null; },
    setItem(k, v) { if (blocked) throw new Error('QuotaExceededError'); map.set(String(k), String(v)); },
    removeItem(k) { if (blocked) throw new Error('QuotaExceededError'); map.delete(String(k)); },
    clear() { map.clear(); },
    _map: map,
  };
}

function createFakeClock(startMs = 1_700_000_000_000) {
  let now = startMs;
  let nextId = 1;
  const timers = new Map();
  const rafs = new Map();

  const clock = {
    get now() { return now; },
    setTimeout(fn, ms = 0) {
      const id = nextId++;
      timers.set(id, { fn, at: now + Math.max(0, ms), interval: null });
      return id;
    },
    clearTimeout(id) { timers.delete(id); },
    setInterval(fn, ms = 0) {
      const id = nextId++;
      const step = Math.max(1, ms);
      timers.set(id, { fn, at: now + step, interval: step });
      return id;
    },
    clearInterval(id) { timers.delete(id); },
    requestAnimationFrame(fn) {
      const id = nextId++;
      rafs.set(id, fn);
      return id;
    },
    cancelAnimationFrame(id) { rafs.delete(id); },
    runRaf() {
      const batch = [...rafs.entries()];
      rafs.clear();
      for (const [, fn] of batch) fn(now);
    },
    advance(ms) {
      const target = now + ms;
      while (true) {
        let earliestId = null;
        let earliest = null;
        for (const [id, t] of timers.entries()) {
          if (t.at <= target && (!earliest || t.at < earliest.at)) {
            earliest = t;
            earliestId = id;
          }
        }
        if (!earliest) break;
        now = earliest.at;
        if (earliest.interval !== null) {
          earliest.at = now + earliest.interval;
        } else {
          timers.delete(earliestId);
        }
        earliest.fn();
      }
      now = target;
    },
    activeCount() { return timers.size; },
    rafCount() { return rafs.size; },
  };
  return clock;
}

class Emitter {
  constructor() { this._handlers = new Map(); }
  on(ev, fn) {
    if (!this._handlers.has(ev)) this._handlers.set(ev, []);
    this._handlers.get(ev).push(fn);
  }
  emit(ev, ...args) {
    for (const fn of (this._handlers.get(ev) || []).slice()) fn(...args);
  }
}

class PeerBus {
  constructor() { this.peers = new Map(); }
  createPeerClass(onCreate) {
    const bus = this;
    return class FakePeer extends Emitter {
      constructor(id, opts) {
        super();
        this.id = id;
        this.opts = opts;
        this.iceSnapshot = opts?.config?.iceServers ? structuredClone(opts.config.iceServers) : [];
        this.open = false;
        this.disconnected = false;
        this.destroyed = false;
        this._conns = new Set();
        onCreate?.(this);
        queueMicrotask(() => {
          if (this.destroyed) return;
          if (bus.peers.has(id)) {
            this.emit('error', { type: 'unavailable-id' });
            return;
          }
          bus.peers.set(id, this);
          this.open = true;
          this.emit('open', id);
        });
      }
      connect(targetId) {
        const local = new Emitter();
        local.open = false;
        local.peer = targetId;
        let remote = null;
        local.send = (msg) => {
          if (!local.open || !remote || !remote.open) return;
          remote.emit('data', structuredClone(msg));
        };
        local.close = () => {
          if (!local.open) return;
          local.open = false;
          local.emit('close');
          if (remote && remote.open) {
            remote.open = false;
            remote.emit('close');
          }
        };
        this._conns.add(local);
        queueMicrotask(() => {
          if (this.destroyed) return;
          const target = bus.peers.get(targetId);
          if (!target || target.destroyed) {
            this.emit('error', { type: 'peer-unavailable' });
            return;
          }
          remote = new Emitter();
          remote.open = true;
          remote.peer = this.id;
          remote.send = (msg) => {
            if (!remote.open || !local.open) return;
            local.emit('data', structuredClone(msg));
          };
          remote.close = () => {
            if (!remote.open) return;
            remote.open = false;
            remote.emit('close');
            if (local.open) {
              local.open = false;
              local.emit('close');
            }
          };
          target._conns.add(remote);
          local.open = true;
          target.emit('connection', remote);
          local.emit('open');
        });
        return local;
      }
      reconnect() { this.disconnected = false; }
      destroy() {
        this.destroyed = true;
        this.open = false;
        if (bus.peers.get(this.id) === this) bus.peers.delete(this.id);
        for (const c of this._conns) c.close();
        this._conns.clear();
      }
    };
  }
}

async function flush(rounds = 3) {
  for (let i = 0; i < rounds; i++) {
    await new Promise((r) => setImmediate(r));
  }
}

function createElement(id = '', tag = 'div', doc) {
  const listeners = new Map();
  const attrs = new Map();
  const el = {
    id,
    tagName: tag.toUpperCase(),
    value: '',
    _textContent: '',
    get textContent() { return this._textContent; },
    set textContent(v) { this._textContent = v == null ? '' : String(v); },
    hidden: false,
    disabled: false,
    _classes: new Set(id === 'host' ? ['btn', 'primary'] : id === 'join' ? ['btn'] : []),
    get className() { return [...this._classes].join(' '); },
    set className(v) { this._classes = new Set(String(v || '').split(/\s+/).filter(Boolean)); },
    classList: {
      toggle(c, force) {
        const on = force === undefined ? !el._classes.has(c) : !!force;
        if (on) el._classes.add(c); else el._classes.delete(c);
        return on;
      },
      contains(c) { return el._classes.has(c); },
      add(...cs) { for (const c of cs) el._classes.add(c); },
      remove(...cs) { for (const c of cs) el._classes.delete(c); },
    },
    dataset: {},
    children: [],
    _innerHTML: '',
    get innerHTML() { return this._innerHTML; },
    set innerHTML(v) { this._innerHTML = String(v); this.children = []; },
    onclick: null,
    appendChild(child) { this.children.push(child); return child; },
    setAttribute(k, v) { attrs.set(k, String(v)); },
    getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    dispatchEvent(type, ev = {}) {
      const event = { target: el, preventDefault() {}, ...ev };
      for (const fn of listeners.get(type) || []) fn(event);
      return event;
    },
    click() {
      if (el.hidden) throw new Error(`Cannot click hidden element #${el.id}`);
      for (const anc of HTML_ANCESTORS.get(el.id) || []) {
        if (anc.id && doc.getElementById(anc.id)?.hidden) {
          throw new Error(`Cannot click #${el.id}: hidden inside #${anc.id}`);
        }
        if (anc.view && doc.body.dataset.view !== anc.view) {
          throw new Error(`Cannot click #${el.id}: view "${anc.view}" is inactive (active: "${doc.body.dataset.view}")`);
        }
      }
      if (el.disabled) return;
      const event = { target: el, detail: 1, preventDefault() {} };
      if (typeof el.onclick === 'function') el.onclick(event);
      for (const fn of listeners.get('click') || []) fn(event);
    },
    focus() { doc.activeElement = el; },
    blur() { if (doc.activeElement === el) doc.activeElement = null; },
    select() {},
    setPointerCapture() {},
    closest() { return null; },
  };
  return el;
}

function createClient({
  bus = new PeerBus(),
  clock = createFakeClock(),
  hash = '',
  local = {},
  blockLocalStorage = false,
  session = { 'sbr-ice': '' },
  fetchImpl = async () => { throw new Error('unexpected fetch'); },
  rngSeed = 1,
} = {}) {
  const localStorage = createStorage(local, { blocked: blockLocalStorage });
  const sessionStorage = createStorage(session);
  const createdPeers = [];
  const docListeners = new Map();
  const winListeners = new Map();
  let wakeReleases = 0;

  const doc = {
    activeElement: null,
    hidden: false,
    visibilityState: 'visible',
    body: { dataset: { view: 'start' } },
    _els: new Map(),
    getElementById(id) { return this._els.get(id) || null; },
    createElement(tag) { return createElement('', tag, doc); },
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
    },
    dispatch(type, ev = {}) {
      const event = { target: { closest: () => null }, preventDefault() {}, ...ev };
      for (const fn of docListeners.get(type) || []) fn(event);
    },
  };
  for (const id of ELEMENT_IDS) {
    const el = createElement(id, 'div', doc);
    if (id === 'conn' || id === 'cancel' || id === 'result' || id === 'next-wait' || id === 'rematch-note') el.hidden = true;
    doc._els.set(id, el);
  }

  const location = {
    origin: 'https://cube.arackal.org',
    pathname: '/race/',
    hash,
  };
  const history = {
    calls: [],
    replaceState(_state, _title, url) {
      this.calls.push(url);
      if (typeof url === 'string' && url.startsWith('#')) location.hash = url;
      else if (url === location.pathname) location.hash = '';
      else if (typeof url === 'string' && url.includes('#')) location.hash = '#' + url.split('#')[1];
      else location.hash = '';
    },
  };

  let seed = rngSeed >>> 0;
  const crypto = {
    getRandomValues(arr) {
      for (let i = 0; i < arr.length; i++) {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        arr[i] = (seed >>> 24) & 0xff;
      }
      return arr;
    },
  };

  class FakeAbortController {
    constructor() { this.signal = { aborted: false }; }
    abort() { this.signal.aborted = true; }
  }

  const RealDate = Date;
  const FakeDate = new Proxy(RealDate, {
    get(target, prop, receiver) {
      if (prop === 'now') return () => clock.now;
      return Reflect.get(target, prop, receiver);
    },
  });

  const ctx = {
    URLSearchParams,
    Date: FakeDate,
    performance: { now: () => clock.now },
    setTimeout: (fn, ms) => clock.setTimeout(fn, ms),
    clearTimeout: (id) => clock.clearTimeout(id),
    setInterval: (fn, ms) => clock.setInterval(fn, ms),
    clearInterval: (id) => clock.clearInterval(id),
    requestAnimationFrame: (fn) => clock.requestAnimationFrame(fn),
    cancelAnimationFrame: (id) => clock.cancelAnimationFrame(id),
    document: doc,
    location,
    history,
    localStorage,
    sessionStorage,
    crypto,
    AbortController: FakeAbortController,
    fetch: fetchImpl,
    navigator: {
      clipboard: { writeText: async () => {} },
      wakeLock: {
        request: async () => ({
          release: async () => { wakeReleases++; },
        }),
      },
    },
    Peer: bus.createPeerClass((p) => createdPeers.push(p)),
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, []);
      winListeners.get(type).push(fn);
    },
    dispatch(type, ev = {}) {
      const event = { preventDefault() {}, ...ev };
      for (const fn of winListeners.get(type) || []) fn(event);
    },
  };
  ctx.window = ctx;
  ctx.globalThis = ctx;

  vm.createContext(ctx);
  vm.runInContext(LOGIC_SRC, ctx, { filename: 'race/logic.js' });
  vm.runInContext(CORE_SRC, ctx, { filename: 'race/race-core.js' });
  vm.runInContext(RACE_SRC, ctx, { filename: 'race/race.js' });

  const $ = (id) => doc.getElementById(id);

  function doSolve(durationMs, { inspectMs = 0 } = {}) {
    if (inspectMs > 0) {
      $('pad').dispatchEvent('pointerdown', { button: 0, pointerId: 1 });
      clock.advance(50);
      ctx.dispatch('pointerup', { pointerId: 1 });
      clock.advance(inspectMs);
    }
    $('pad').dispatchEvent('pointerdown', { button: 0, pointerId: 2 });
    clock.advance(350); // past HOLD_MS (300)
    ctx.dispatch('pointerup', { pointerId: 2 });
    clock.advance(durationMs);
    $('pad').dispatchEvent('pointerdown', { button: 0, pointerId: 3 });
    ctx.dispatch('pointerup', { pointerId: 3 });
  }

  return {
    ctx,
    doc,
    $,
    clock,
    location,
    history,
    localStorage,
    sessionStorage,
    createdPeers,
    doSolve,
    get wakeReleases() { return wakeReleases; },
    cleanup() {
      // Leave if active so fake intervals/peers are cleaned up
      if (ctx.raceState().code) {
        const view = doc.body.dataset.view;
        if (view === 'lobby') $('quit-lobby').click();
        else if (view === 'over') $('leave').click();
        else {
          clock.advance(600);
          $('quit-race').click();
        }
      }
    },
  };
}

test('race/index.html contains all expected DOM ids, metadata, favicons, PeerJS path, and back link', () => {
  for (const id of ELEMENT_IDS) {
    assert.match(RACE_HTML, new RegExp(`id="${id}"`), `missing #${id} in race/index.html`);
  }
  assert.match(RACE_HTML, /<meta property="og:url" content="https:\/\/cube\.arackal\.org\/race\/">/);
  assert.match(RACE_HTML, /<meta property="og:image" content="https:\/\/cube\.arackal\.org\/race\/og\.png">/);
  assert.match(RACE_HTML, /<meta name="twitter:image" content="https:\/\/cube\.arackal\.org\/race\/og\.png">/);
  assert.match(RACE_HTML, /<link rel="icon" href="\.\.\/favicon\.ico" sizes="32x32">/);
  assert.match(RACE_HTML, /<link rel="icon" href="\.\.\/favicon\.svg" type="image\/svg\+xml">/);
  assert.match(RACE_HTML, /<script src="\.\.\/vendor\/peerjs\.min\.js"><\/script>/);
  assert.match(RACE_HTML, /<a class="linkbtn backlink" href="\.\.\/">cube·type<\/a>/);
  assert.doesNotMatch(RACE_HTML, /site\.webmanifest/);
});

test('hosting a race generates https://cube.arackal.org/race/#CODE and updates lobby fields', async () => {
  const host = createClient();
  host.$('name').value = 'Alice';
  host.$('host').click();
  await flush();

  const code = host.ctx.raceState().code;
  assert.match(code, /^[A-Z2-9]{5}$/);
  assert.equal(host.doc.body.dataset.view, 'lobby');
  assert.equal(host.$('room-code').textContent, code);
  assert.equal(host.$('invite-url').value, `https://cube.arackal.org/race/#${code}`);
  assert.equal(host.location.hash, `#${code}`);
  assert.equal(host.createdPeers.length, 1);
  assert.equal(host.createdPeers[0].id, `cube-race-${code}`);
  assert.equal(JSON.parse(host.localStorage.getItem('sb:name')), 'Alice');
});

test('opening #CODE without a saved name pre-fills #code and focuses #name; with a saved name auto-joins', async () => {
  const firstVisit = createClient({ hash: '#ab12c' });
  assert.equal(firstVisit.doc.body.dataset.view, 'start');
  assert.equal(firstVisit.$('code').value, 'AB12C');
  assert.equal(firstVisit.doc.activeElement, firstVisit.$('name'));
  assert.equal(firstVisit.ctx.raceState().code, '');
  assert.equal(firstVisit.$('conn').hidden, true);

  const returning = createClient({
    hash: '#AB12C',
    local: { 'sb:name': JSON.stringify('Bob') },
  });
  assert.equal(returning.ctx.raceState().code, 'AB12C');
  assert.equal(returning.$('conn').hidden, false);
  assert.equal(returning.$('conn').textContent, 'Connecting…');
  await flush();
  assert.equal(returning.createdPeers.length, 1);
  assert.match(returning.createdPeers[0].id, /^cube-race-guest-/);
});

test('host + guest full handshake, third player rejected as full, +2 marking, match summary, and rematch', async () => {
  const bus = new PeerBus();
  const clock = createFakeClock();

  const host = createClient({ bus, clock, rngSeed: 11 });
  host.$('name').value = 'Alice';
  host.$('host').click();
  await flush();

  const code = host.ctx.raceState().code;
  assert.equal(host.doc.body.dataset.view, 'lobby');

  // Guest joins via hash with saved name
  const guest = createClient({
    bus,
    clock,
    hash: `#${code}`,
    local: { 'sb:name': JSON.stringify('Bob') },
    rngSeed: 22,
  });
  await flush();

  // Both transitioned to race view with same scramble and synced names
  assert.equal(host.doc.body.dataset.view, 'race');
  assert.equal(guest.doc.body.dataset.view, 'race');
  assert.equal(host.$('op-name').textContent, 'Bob');
  assert.equal(guest.$('op-name').textContent, 'Alice');
  const r1Scramble = host.$('scramble').textContent;
  assert.equal(guest.$('scramble').textContent, r1Scramble);
  assert.ok(host.localStorage.getItem(`sbr:seat:${code}`));

  // Third player tries to join the same room -> rejected with "full"
  const intruder = createClient({
    bus,
    clock,
    hash: `#${code}`,
    local: { 'sb:name': JSON.stringify('Eve') },
    rngSeed: 33,
  });
  await flush();
  assert.equal(intruder.$('conn').textContent, 'This race already has two players.');
  assert.equal(intruder.doc.body.dataset.view, 'start');
  assert.equal(host.$('op-name').textContent, 'Bob');

  // Impersonator knowing guest's uid but not the per-room seat secret -> also rejected with "full"
  const spoofer = createClient({
    bus,
    clock,
    hash: `#${code}`,
    local: {
      'sb:name': JSON.stringify('Mallory'),
      'sbr:id': guest.localStorage.getItem('sbr:id'),
    },
    rngSeed: 99,
  });
  await flush();
  assert.equal(spoofer.$('conn').textContent, 'This race already has two players.');
  assert.equal(spoofer.doc.body.dataset.view, 'start');
  assert.equal(host.$('op-name').textContent, 'Bob');

  // Round 1: Host gets a +2 penalty (15.5s inspection + 9.00s solve = 11.00+), Guest gets 10.50s -> Guest wins R1
  host.doSolve(9000, { inspectMs: 15500 });
  assert.equal(host.$('result').hidden, false);
  assert.equal(host.$('my-time').textContent, '11.00+');
  assert.equal(host.$('result-line').textContent, 'Waiting for Bob…');

  guest.doSolve(10500);
  await flush();

  assert.equal(host.$('my-time').textContent, '11.00+');
  assert.equal(host.$('op-time').textContent, '10.50');
  assert.equal(host.$('op-time').dataset.win, '1');
  assert.equal(host.$('result-line').textContent, 'Bob took round 1');
  assert.equal(guest.$('op-time').textContent, '11.00+');
  assert.equal(guest.$('my-time').textContent, '10.50');
  assert.equal(guest.$('result-line').textContent, 'You took round 1');
  assert.equal(host.ctx.raceResult(), null, 'no share card before the match is decided');

  // Advance through rounds 2, 3, 4 where Host wins 3-1
  const nextRound = async () => {
    clock.advance(600); // pass settled() 500ms guard
    host.$('next').click();
    assert.equal(host.$('next').disabled, true);
    assert.equal(host.$('next-wait').hidden, false);
    guest.$('next').click();
    await flush();
  };

  await nextRound();
  assert.equal(host.$('round').textContent, 'Round 2');
  assert.equal(guest.$('round').textContent, 'Round 2');
  assert.notEqual(host.$('scramble').textContent, r1Scramble);
  assert.equal(host.$('scramble').textContent, guest.$('scramble').textContent);

  // Round 2: Host wins (8.00 vs 9.50) -> 1-1
  host.doSolve(8000);
  guest.doSolve(9500);
  await flush();
  await nextRound();

  // Round 3: Host wins (7.50 vs 9.00) -> 2-1
  host.doSolve(7500);
  guest.doSolve(9000);
  await flush();
  await nextRound();

  // Round 4: Host wins (7.00 vs 8.50) -> 3-1 -> Match over!
  host.doSolve(7000);
  guest.doSolve(8500);
  await flush();

  assert.equal(host.doc.body.dataset.view, 'over');
  assert.equal(guest.doc.body.dataset.view, 'over');
  assert.equal(host.$('winner').textContent, 'You win 3–1');
  assert.equal(guest.$('winner').textContent, 'Alice wins 3–1');

  // Verify +2 marking appears in the match summary table (Row 1)
  assert.equal(host.$('rounds').children.length, 4);
  const hostR1Cells = host.$('rounds').children[0].children.map((td) => td.textContent);
  assert.deepEqual(hostR1Cells, ['1', '11.00+', '10.50', 'Bob']);
  const guestR1Cells = guest.$('rounds').children[0].children.map((td) => td.textContent);
  assert.deepEqual(guestR1Cells, ['1', '10.50', '11.00+', 'You']);

  // The share card reads the finished match from raceResult(), each side with itself first.
  const hostCard = raceCard(host.ctx.raceResult());
  assert.deepEqual(hostCard.players, [
    { name: 'Alice', score: '3', winner: true, best: '7.00' },
    { name: 'Bob', score: '1', winner: false, best: '8.50' },
  ]);
  assert.equal(hostCard.rounds, '4 rounds');
  assert.deepEqual([...host.ctx.raceResult().rounds[0].plus], [true, false]);
  const guestCard = raceCard(guest.ctx.raceResult());
  assert.deepEqual(guestCard.players.map((p) => [p.name, p.score, p.winner]), [['Bob', '1', false], ['Alice', '3', true]]);
  assert.equal(guestCard.scoreLine, '1–3');

  // Rematch: ignored in the first 500ms after match over (prevents accidental stop-tap clicks), works after.
  host.$('rematch').click();
  await flush();
  assert.equal(host.$('rematch').disabled, false, 'rematch ignored during settle window');
  clock.advance(600);

  host.$('rematch').click();
  await flush();
  assert.equal(host.$('rematch').disabled, true);
  assert.equal(host.$('rematch').textContent, 'Waiting…');
  assert.equal(host.$('rematch-note').textContent, 'Waiting for Bob');
  assert.equal(host.$('rematch-note').hidden, false);
  assert.equal(guest.$('rematch').textContent, 'Accept rematch');
  assert.equal(guest.$('rematch-note').textContent, 'Alice wants a rematch');
  assert.equal(guest.$('rematch-note').hidden, false);

  guest.$('rematch').click();
  await flush();
  assert.equal(host.doc.body.dataset.view, 'race');
  assert.equal(guest.doc.body.dataset.view, 'race');
  assert.equal(host.$('round').textContent, 'Round 1');
  assert.equal(host.$('me-score').textContent, '0');
  assert.equal(host.$('op-score').textContent, '0');
  assert.notEqual(host.$('scramble').textContent, r1Scramble);
  assert.equal(host.$('scramble').textContent, guest.$('scramble').textContent);
});

test('leaving a room resets an in-progress inspection/timer and clears hash back to /race/', async () => {
  const bus = new PeerBus();
  const clock = createFakeClock();

  const host = createClient({ bus, clock, rngSeed: 41 });
  host.$('name').value = 'Host';
  host.$('host').click();
  await flush();
  const code = host.ctx.raceState().code;

  const guest = createClient({
    bus,
    clock,
    hash: `#${code}`,
    local: { 'sb:name': JSON.stringify('Guest') },
    rngSeed: 42,
  });
  await flush();

  // Start inspection on host (short tap on pad)
  host.$('pad').dispatchEvent('pointerdown', { button: 0, pointerId: 1 });
  clock.advance(50);
  host.ctx.dispatch('pointerup', { pointerId: 1 });
  assert.equal(host.$('pad').className, 'pad inspect');
  assert.equal(host.$('cancel').hidden, false);
  assert.ok(host.clock.rafCount() > 0);

  // Leave the race via #quit-race (after settled() window)
  clock.advance(600);
  host.$('quit-race').click();
  await flush();

  assert.equal(host.doc.body.dataset.view, 'start');
  assert.equal(host.ctx.raceState().code, '');
  assert.equal(host.location.hash, '');
  assert.equal(host.history.calls.at(-1), '/race/');
  assert.equal(host.$('pad').className, 'pad idle');
  assert.equal(host.$('cancel').hidden, true);
  assert.equal(host.clock.rafCount(), 0);
  assert.equal(host.wakeReleases, 1);
});

test('TURN relay fetches default worker URL, caches TURN servers into ICE.iceServers, respects sbr-ice override, and falls back to STUN', async () => {
  // 1. Default URL fetch + caching into ICE.iceServers
  const calls = [];
  const clock1 = createFakeClock();
  const c1 = createClient({
    clock: clock1,
    session: {}, // no sbr-ice override -> default worker URL
    fetchImpl: async (url, opts) => {
      calls.push({ url, opts });
      return {
        ok: true,
        status: 200,
        json: async () => ({
          ttl: 3600,
          iceServers: [
            { urls: ['turn:turn.example.com:3478', 'turns:turn.example.com:5349'], username: 'u1', credential: 'p1' },
            { urls: 'javascript:bad' }, // should be stripped by cleanServers
          ],
        }),
      };
    },
  });

  c1.$('host').click();
  await flush();

  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://country-race-turn.scriblesean.workers.dev/ice');
  assert.equal(calls[0].opts.credentials, 'omit');
  assert.equal(calls[0].opts.cache, 'no-store');

  assert.equal(c1.createdPeers.length, 1);
  assert.deepEqual(c1.createdPeers[0].iceSnapshot, [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: ['turn:turn.example.com:3478', 'turns:turn.example.com:5349'], username: 'u1', credential: 'p1' },
  ]);

  // Reading ICE.iceServers again within TTL uses cached relay without another fetch
  const cached = structuredClone(c1.createdPeers[0].opts.config.iceServers);
  assert.equal(cached.length, 2);
  assert.equal(calls.length, 1);

  // 2. sessionStorage sbr-ice="" skips fetch completely and uses STUN only
  let emptyFetchCount = 0;
  const c2 = createClient({
    session: { 'sbr-ice': '' },
    fetchImpl: async () => { emptyFetchCount++; throw new Error('should not fetch'); },
  });
  c2.$('host').click();
  await flush();
  assert.equal(emptyFetchCount, 0);
  assert.deepEqual(c2.createdPeers[0].iceSnapshot, [{ urls: 'stun:stun.l.google.com:19302' }]);

  // 3. sessionStorage sbr-ice custom URL is respected
  const customUrls = [];
  const c3 = createClient({
    session: { 'sbr-ice': 'https://custom.relay.test/ice' },
    fetchImpl: async (url) => {
      customUrls.push(url);
      return {
        ok: true,
        status: 200,
        json: async () => ({
          ttl: 600,
          iceServers: [{ urls: 'turns:custom.relay.test:443', username: 'cu', credential: 'cp' }],
        }),
      };
    },
  });
  c3.$('host').click();
  await flush();
  assert.deepEqual(customUrls, ['https://custom.relay.test/ice']);
  assert.deepEqual(c3.createdPeers[0].iceSnapshot, [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: ['turns:custom.relay.test:443'], username: 'cu', credential: 'cp' },
  ]);

  // 4. Fetch failure falls back cleanly to STUN
  let failCalls = 0;
  const c4 = createClient({
    session: {},
    fetchImpl: async () => { failCalls++; throw new Error('network down'); },
  });
  c4.$('host').click();
  await flush();
  assert.equal(failCalls, 1);
  assert.equal(c4.createdPeers.length, 1);
  assert.deepEqual(c4.createdPeers[0].iceSnapshot, [{ urls: 'stun:stun.l.google.com:19302' }]);
});

test('race HTML/CSS avoid iOS standalone storage split, support 8-char codes, and scroll wide summary tables', () => {
  assert.doesNotMatch(RACE_HTML, /apple-mobile-web-app-capable/);
  assert.match(RACE_HTML, /id="code"[^>]*maxlength="8"/);
  assert.match(RACE_CSS, /\.tablecard\s*\{[^}]*overflow-x:\s*auto/);
});

test('join enforces 4-8 char codes, accepts pasted invite URLs, and Enter in #name joins a pre-filled invite', async () => {
  const bus = new PeerBus();
  const c1 = createClient({ bus });
  c1.$('name').value = 'Sam';
  c1.$('code').value = 'ABC';
  c1.$('join').click();
  await flush();
  assert.equal(c1.ctx.raceState().code, '', '3-char code must not join');
  assert.equal(c1.doc.activeElement, c1.$('code'));

  // Pasting a full invite URL into #code extracts the code via paste handler (avoiding maxlength=8 -> "HTTPS")
  let pastePrevented = false;
  c1.$('code').dispatchEvent('paste', {
    clipboardData: { getData: () => 'https://cube.arackal.org/race/#K7M2P9Q8' },
    preventDefault() { pastePrevented = true; },
  });
  assert.equal(pastePrevented, true);
  assert.equal(c1.$('code').value, 'K7M2P9Q8');
  c1.$('join').click();
  await flush();
  assert.equal(c1.ctx.raceState().code, 'K7M2P9Q8');

  // Truncated scheme like "https://" must never be accepted as room "HTTPS"
  const cScheme = createClient({ bus });
  cScheme.$('code').value = 'https://';
  cScheme.$('join').click();
  await flush();
  assert.equal(cScheme.ctx.raceState().code, '', 'truncated https:// must not join room HTTPS');

  // Leaving a connected guest room via stop() must not fire dropped() or schedule a stray redial
  const busStop = new PeerBus();
  const hostClock = createFakeClock();
  const guestClock = createFakeClock();
  const hStop = createClient({ bus: busStop, clock: hostClock, rngSeed: 91 });
  hStop.$('name').value = 'H';
  hStop.$('host').click();
  await flush();
  const stopCode = hStop.ctx.raceState().code;
  const gStop = createClient({ bus: busStop, clock: guestClock, hash: `#${stopCode}`, local: { 'sb:name': JSON.stringify('G') }, rngSeed: 92 });
  await flush();
  guestClock.advance(600);
  gStop.$('quit-race').click();
  await flush();
  assert.equal(gStop.$('conn').hidden, true, 'leaving as guest must not flash dropped status');
  assert.equal(guestClock.activeCount(), 0, 'leaving as guest must not schedule a stray reconnect timer');

  // First-time invite link: Enter in #name submits join when #code is pre-filled
  const c2 = createClient({ bus, hash: '#ABCD5' });
  assert.equal(c2.$('code').value, 'ABCD5');
  assert.equal(c2.doc.activeElement, c2.$('name'));
  c2.$('name').value = 'Jo';
  c2.$('name').dispatchEvent('keydown', { key: 'Enter' });
  await flush();
  assert.equal(c2.ctx.raceState().code, 'ABCD5');
});

test('untrusted peer payloads cannot crash handlers, spoof live state, or spoof guest match state', async () => {
  const bus = new PeerBus();
  const clock = createFakeClock();

  const host = createClient({ bus, clock, rngSeed: 51 });
  host.$('name').value = 'Host';
  host.$('host').click();
  await flush();
  const code = host.ctx.raceState().code;

  const guest = createClient({
    bus,
    clock,
    hash: `#${code}`,
    local: { 'sb:name': JSON.stringify('Guest') },
    rngSeed: 52,
  });
  await flush();

  const guestConn = [...guest.createdPeers[0]._conns][0];
  const hostConn = [...host.createdPeers[0]._conns][0];
  const guestUid = JSON.parse(guest.localStorage.getItem('sbr:id'));

  // 1. Hostile non-string objects in live/name must not throw on host
  assert.doesNotThrow(() => {
    guestConn.send({ t: 'live', live: { toString: null, valueOf: null } });
    guestConn.send({ t: 'name', name: { toString: null, valueOf: null } });
  });

  // 2. Spoofing live: "done" or huge strings must not set Done or arbitrary dataset.state
  guestConn.send({ t: 'live', live: 'done' });
  assert.notEqual(host.$('op-state').textContent, 'Done');
  guestConn.send({ t: 'live', live: 'x'.repeat(200) });
  assert.notEqual(host.$('op-state').dataset.state, 'x'.repeat(200));

  // Valid allowlisted live states still work
  guestConn.send({ t: 'live', live: 'solving' });
  assert.equal(host.$('op-state').textContent, 'Solving');

  // 3. Malicious host state with players:[guestUid, null] or [guestUid, guestUid] or hostile live must not crash or kick guest to lobby
  assert.doesNotThrow(() => {
    hostConn.send({ t: 'state', m: { game: 1, round: 1, players: [guestUid, null], names: {}, solves: {}, ready: {}, rematch: {} }, live: 'ready' });
    hostConn.send({ t: 'state', m: { game: 1, round: 1, players: [guestUid, guestUid], names: {}, solves: {}, ready: {}, rematch: {} }, live: 'ready' });
    hostConn.send({ t: 'state', m: { game: 1, round: 1, players: [JSON.parse(host.localStorage.getItem('sbr:id')), guestUid], names: { [guestUid]: { toString: null, valueOf: null } }, solves: {}, ready: {}, rematch: {} }, live: { toString: null, valueOf: null } });
  });
  assert.equal(guest.doc.body.dataset.view, 'race');

  // 4. Stale rematch game id is ignored by host
  // Play 3 fast wins for host so match reaches over
  const finish = async (hMs, gMs) => {
    host.$('pad').dispatchEvent('pointerdown', { button: 0, pointerId: 1 });
    clock.advance(350);
    host.ctx.dispatch('pointerup', { pointerId: 1 });
    clock.advance(hMs);
    host.$('pad').dispatchEvent('pointerdown', { button: 0, pointerId: 1 });
    host.ctx.dispatch('pointerup', { pointerId: 1 });
    await flush();
    guest.$('pad').dispatchEvent('pointerdown', { button: 0, pointerId: 2 });
    clock.advance(350);
    guest.ctx.dispatch('pointerup', { pointerId: 2 });
    clock.advance(gMs);
    guest.$('pad').dispatchEvent('pointerdown', { button: 0, pointerId: 2 });
    guest.ctx.dispatch('pointerup', { pointerId: 2 });
    await flush();
  };
  await finish(1000, 2000); clock.advance(600); host.$('next').click(); guest.$('next').click(); await flush();
  await finish(1000, 2000); clock.advance(600); host.$('next').click(); guest.$('next').click(); await flush();
  await finish(1000, 2000);
  assert.equal(host.doc.body.dataset.view, 'over');
  guestConn.send({ t: 'rematch', game: 99 }); // wrong game number
  await flush();
  assert.equal(host.$('rematch').textContent, 'Rematch', 'wrong game rematch must be ignored');
});

test('replacing an active connection does not trigger a spurious dropped() status, and Infinity ttl refreshes normally', async () => {
  const bus = new PeerBus();
  const clock = createFakeClock();
  let relayFetches = 0;
  const host = createClient({
    bus,
    clock,
    rngSeed: 61,
    session: {},
    fetchImpl: async () => {
      relayFetches++;
      return {
        ok: true,
        status: 200,
        json: async () => ({
          ttl: Infinity,
          iceServers: [{ urls: 'turns:relay.example:443', username: 'u', credential: 'p' }],
        }),
      };
    },
  });
  host.$('name').value = 'Host';
  host.$('host').click();
  await flush();
  const code = host.ctx.raceState().code;

  const guest = createClient({
    bus,
    clock,
    hash: `#${code}`,
    local: { 'sb:name': JSON.stringify('Guest') },
    rngSeed: 62,
  });
  await flush();

  // Guest opens a second connection while the first is still open (e.g., network handover)
  const guestUid = JSON.parse(guest.localStorage.getItem('sbr:id'));
  const guestKey = JSON.parse(guest.localStorage.getItem(`sbr:key:${code}`));
  const replacement = guest.createdPeers[0].connect(`cube-race-${code}`);
  await flush();
  replacement.send({ t: 'hello', uid: guestUid, key: guestKey, name: 'Guest' });
  await flush();
  assert.equal(host.$('conn').hidden, true, 'replacing connection must not flash disconnected status');
  assert.equal(host.$('conn').textContent, '');

  // Infinity ttl must fall back to 7200s, so advancing past 3600s triggers a refresh
  assert.equal(relayFetches, 1);
  clock.advance(4000 * 1000);
  void host.createdPeers[0].opts.config.iceServers;
  await flush();
  assert.equal(relayFetches, 2, 'Infinity ttl should fall back to default 7200s TTL');
});

test('blocked localStorage preserves guest reconnect secret, replays pending solves, and enforces host seat auth', async () => {
  const bus = new PeerBus();
  const clock = createFakeClock();

  const host = createClient({ bus, clock, blockLocalStorage: true, rngSeed: 71 });
  host.$('name').value = 'Host';
  host.$('host').click();
  await flush();
  const code = host.ctx.raceState().code;

  const guest = createClient({
    bus,
    clock,
    hash: `#${code}`,
    local: { 'sb:name': JSON.stringify('Guest') },
    blockLocalStorage: true,
    rngSeed: 72,
  });
  await flush();
  assert.equal(host.doc.body.dataset.view, 'race');
  assert.equal(guest.doc.body.dataset.view, 'race');

  // Drop the guest's connection, finish a solve offline (queued as pending), then auto-reconnect
  const firstConn = [...guest.createdPeers[0]._conns][0];
  firstConn.close();
  await flush();
  assert.equal(guest.ctx.raceState().linked, false);

  guest.$('pad').dispatchEvent('pointerdown', { button: 0, pointerId: 1 });
  clock.advance(350);
  guest.ctx.dispatch('pointerup', { pointerId: 1 });
  clock.advance(1234);
  guest.$('pad').dispatchEvent('pointerdown', { button: 0, pointerId: 1 });
  guest.ctx.dispatch('pointerup', { pointerId: 1 });
  await flush();

  // Advance past reconnect timer (1500ms) so guest redials with its cached secret
  clock.advance(2000);
  await flush();
  assert.equal(guest.ctx.raceState().linked, true, 'guest with blocked storage must reconnect with same secret');
  assert.equal(guest.doc.body.dataset.view, 'race');
  assert.notEqual(guest.$('conn').textContent, 'This race already has two players.');
  assert.equal(host.$('op-state').textContent, 'Done', 'pending solve must replay after reconnect');

  // Now have an intruder connect using the guest's exact uid but a different 24-char key
  const intruderPeer = new (bus.createPeerClass())('cube-race-intruder-1', {});
  await flush();
  const hostMatch = host.ctx.raceState();
  assert.equal(hostMatch.linked, true);
  // Spy on host's state broadcast to read guest's uid (realistic: a passive observer or leaked uid)
  const guestUid = JSON.parse(guest.localStorage.getItem('sbr:id')) || (() => {
    // When localStorage is blocked, guest generated me in memory; extract it from a live state message sent by host
    let uid = null;
    const activeGuestConn = [...guest.createdPeers[0]._conns].find((c) => c.open);
    activeGuestConn.on('data', (d) => { if (d && d.t === 'state') uid = d.m.players[1]; });
    guest.$('pad').dispatchEvent('pointerdown', { button: 0, pointerId: 9 });
    // Trigger a state broadcast via host live change
    host.$('pad').dispatchEvent('pointerdown', { button: 0, pointerId: 9 });
    host.ctx.dispatch('pointerup', { pointerId: 9 });
    return uid;
  })();
  await flush();
  assert.ok(guestUid, 'captured guest uid');

  const intruderConn = intruderPeer.connect(`cube-race-${code}`);
  const intruderMsgs = [];
  intruderConn.on('data', (d) => intruderMsgs.push(d));
  await flush();
  intruderConn.send({ t: 'hello', uid: guestUid, key: 'zzzzzzzzzzzzzzzzzzzzzzzz', name: 'Intruder' });
  await flush();
  assert.deepEqual(intruderMsgs, [{ t: 'full' }], 'host with blocked storage must still reject wrong seat key');

  // Also verify: working host + blocked-storage guest -> guest reconnects with the same secret instead of getting locked out
  const bus2 = new PeerBus();
  const clock2 = createFakeClock();
  const host2 = createClient({ bus: bus2, clock: clock2, rngSeed: 73 });
  host2.$('name').value = 'Host2';
  host2.$('host').click();
  await flush();
  const code2 = host2.ctx.raceState().code;
  const guest2 = createClient({
    bus: bus2,
    clock: clock2,
    hash: `#${code2}`,
    local: { 'sb:name': JSON.stringify('Guest2') },
    blockLocalStorage: true,
    rngSeed: 74,
  });
  await flush();
  assert.equal(guest2.doc.body.dataset.view, 'race');
  [...guest2.createdPeers[0]._conns][0].close();
  await flush();
  clock2.advance(2000);
  await flush();
  assert.equal(guest2.ctx.raceState().linked, true, 'blocked-storage guest must reconnect to working host with same secret');
  assert.notEqual(guest2.$('conn').textContent, 'This race already has two players.');
});

test('keyboard Space, Enter on pad, and Escape control inspection, solve, and cancel', async () => {
  const bus = new PeerBus();
  const clock = createFakeClock();

  const host = createClient({ bus, clock, rngSeed: 81 });
  host.$('name').value = 'Host';
  host.$('host').click();
  await flush();
  const code = host.ctx.raceState().code;

  const guest = createClient({
    bus,
    clock,
    hash: `#${code}`,
    local: { 'sb:name': JSON.stringify('Guest') },
    rngSeed: 82,
  });
  await flush();

  // Short Space press -> inspection, then Escape cancels back to idle 0.00
  host.doc.dispatch('keydown', { code: 'Space', key: ' ' });
  clock.advance(50);
  host.doc.dispatch('keyup', { code: 'Space', key: ' ' });
  assert.equal(host.$('pad').className, 'pad inspect');
  host.doc.dispatch('keydown', { code: 'Escape', key: 'Escape' });
  assert.equal(host.$('pad').className, 'pad idle');
  assert.equal(host.$('time').textContent, '0.00');

  // Hold Space for 350ms -> ready -> release -> running -> Space stops and records solve
  host.doc.dispatch('keydown', { code: 'Space', key: ' ' });
  clock.advance(350);
  assert.equal(host.$('pad').className, 'pad ready');
  host.doc.dispatch('keyup', { code: 'Space', key: ' ' });
  assert.equal(host.$('pad').className, 'pad running');
  clock.advance(4321);
  host.doc.dispatch('keydown', { code: 'Space', key: ' ' });
  host.doc.dispatch('keyup', { code: 'Space', key: ' ' });
  await flush();
  assert.equal(host.$('my-time').textContent, '4.32');

  // Guest uses Enter while focused on #pad
  guest.doc.dispatch('keydown', { code: 'Enter', key: 'Enter', target: guest.$('pad') });
  clock.advance(350);
  assert.equal(guest.$('pad').className, 'pad ready');
  guest.doc.dispatch('keyup', { code: 'Enter', key: 'Enter', target: guest.$('pad') });
  clock.advance(5000);
  guest.doc.dispatch('keydown', { code: 'Enter', key: 'Enter', target: guest.$('pad') });
  guest.doc.dispatch('keyup', { code: 'Enter', key: 'Enter', target: guest.$('pad') });
  await flush();
  assert.equal(guest.$('my-time').textContent, '5.00');
});

test('paste strips trailing text after #CODE, rejects bare URLs, highlights Join as primary, and explains bad join', async () => {
  const bus = new PeerBus();
  const c1 = createClient({ bus });
  assert.equal(c1.$('host').classList.contains('primary'), true);
  assert.equal(c1.$('join').classList.contains('primary'), false);

  // Trailing text after a pasted link must not leak into the code
  let prevented = false;
  c1.$('code').dispatchEvent('paste', {
    clipboardData: { getData: () => 'https://cube.arackal.org/race/#ABCD5 see you there' },
    preventDefault() { prevented = true; },
  });
  assert.equal(prevented, true);
  assert.equal(c1.$('code').value, 'ABCD5');
  assert.equal(c1.$('join').classList.contains('primary'), true);
  assert.equal(c1.$('host').classList.contains('primary'), false);

  // Bare URL with no # code must not become CUBEARAC
  c1.$('code').value = 'cube.arackal.org/race/';
  c1.$('code').dispatchEvent('input');
  assert.equal(c1.$('join').classList.contains('primary'), false);
  c1.$('join').click();
  await flush();
  assert.equal(c1.ctx.raceState().code, '');
  assert.equal(c1.$('conn').hidden, false, 'bad join should show a short hint');
  assert.match(c1.$('conn').textContent, /code/i);

  // ?race=CODE pasted link works
  c1.$('code').dispatchEvent('paste', {
    clipboardData: { getData: () => 'https://cube.arackal.org/?race=K7M2P come play' },
    preventDefault() {},
  });
  assert.equal(c1.$('code').value, 'K7M2P');

  // Invited friend landing on #ABCD5 gets Join as the primary button
  const invited = createClient({ bus, hash: '#ABCD5' });
  assert.equal(invited.$('join').classList.contains('primary'), true);
  assert.equal(invited.$('host').classList.contains('primary'), false);
});

test('deliberate leave shows "left" instead of "disconnected", PeerJS null payloads do not throw, and 320px/390px summary CSS rules exist', async () => {
  const bus = new PeerBus();
  const clock = createFakeClock();
  const host = createClient({ bus, clock, rngSeed: 101 });
  host.$('name').value = 'Alice';
  host.$('host').click();
  await flush();
  const code = host.ctx.raceState().code;

  const guest = createClient({ bus, clock, hash: `#${code}`, local: { 'sb:name': JSON.stringify('Bob') }, rngSeed: 102 });
  await flush();

  // Null/undefined payload inside PeerJS _handleDataMessage must be caught without crashing
  const hostConn = [...host.createdPeers[0]._conns][0];
  hostConn._handleDataMessage = function ({ data }) { return data.__peerData; };
  // Re-establish via a second client whose connection already has PeerJS's _handleDataMessage on connect
  const busNull = new PeerBus();
  const origCreate = busNull.createPeerClass.bind(busNull);
  busNull.createPeerClass = (onCreate) => {
    const Base = origCreate(onCreate);
    return class PeerWithDataMsg extends Base {
      connect(targetId) {
        const c = super.connect(targetId);
        c._handleDataMessage = ({ data }) => data.__peerData;
        return c;
      }
    };
  };
  const hNull = createClient({ bus: busNull, clock, rngSeed: 103 });
  hNull.$('name').value = 'H';
  hNull.$('host').click();
  await flush();
  const gNull = createClient({ bus: busNull, clock, hash: `#${hNull.ctx.raceState().code}`, local: { 'sb:name': JSON.stringify('G') }, rngSeed: 104 });
  await flush();
  const gNullConn = [...gNull.createdPeers[0]._conns][0];
  assert.doesNotThrow(() => gNullConn._handleDataMessage({ data: null }));
  assert.doesNotThrow(() => gNullConn._handleDataMessage({ data: undefined }));

  // Guest deliberately leaves -> host sees "Bob left the race" (not "disconnected")
  clock.advance(600);
  guest.$('quit-race').click();
  await flush();
  assert.match(host.$('conn').textContent, /Bob left the race/i);
  assert.doesNotMatch(host.$('conn').textContent, /disconnected/i);

  // Guest rejoins, then host deliberately leaves -> guest sees "Alice left the race" (not "Lost the host")
  const guest2 = createClient({ bus, clock, hash: `#${code}`, local: { 'sb:name': JSON.stringify('Bob'), 'sbr:id': guest.localStorage.getItem('sbr:id'), [`sbr:key:${code}`]: guest.localStorage.getItem(`sbr:key:${code}`) }, rngSeed: 105 });
  await flush();
  assert.equal(guest2.doc.body.dataset.view, 'race');
  clock.advance(600);
  host.$('quit-race').click();
  await flush();
  assert.match(guest2.$('conn').textContent, /Alice left the race/i);
  assert.doesNotMatch(guest2.$('conn').textContent, /Lost the host/i);

  // Summary CSS prevents 320px overflow and 390px rematch wrapping
  assert.match(RACE_CSS, /\.winner\s*\{[^}]*overflow-wrap:\s*anywhere/);
  assert.match(RACE_CSS, /\.rounds\s*\{[^}]*table-layout:\s*fixed/);
  assert.match(RACE_HTML, /id="rematch-note"/);
});
