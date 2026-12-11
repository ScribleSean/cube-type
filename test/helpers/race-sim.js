import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const LOGIC_SRC = readFileSync(new URL('../../race/logic.js', import.meta.url), 'utf8');
const CORE_SRC = readFileSync(new URL('../../race/race-core.js', import.meta.url), 'utf8');
const RACE_SRC = readFileSync(new URL('../../race/race.js', import.meta.url), 'utf8');

const RACE_SCRIPT = new vm.Script(RACE_SRC, { filename: 'race/race.js' });

// Load pure stateless Logic and Race modules once for fast simulation instantiation.
function loadPureModules() {
  const ctx = { URLSearchParams };
  ctx.window = ctx;
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(LOGIC_SRC, ctx, { filename: 'race/logic.js' });
  vm.runInContext(CORE_SRC, ctx, { filename: 'race/race-core.js' });
  return { Logic: ctx.Logic, Race: ctx.Race };
}

export const { Logic, Race } = loadPureModules();

const ELEMENT_IDS = [
  'conn', 'name', 'host', 'code', 'join',
  'room-code', 'invite-url', 'copy', 'share', 'quit-lobby',
  'me-name', 'me-score', 'op-score', 'op-name', 'round', 'pips', 'op-state',
  'scramble', 'net', 'pad', 'time', 'cancel',
  'result', 'result-line', 'my-time-label', 'my-time', 'op-time-label', 'op-time',
  'next', 'next-wait', 'quit-race',
  'winner', 'rounds-me', 'rounds-op', 'rounds', 'rematch-note', 'rematch', 'leave',
];

const HIDDEN_BY_DEFAULT = new Set(['conn', 'cancel', 'result', 'next-wait', 'rematch-note']);

// ---------- Seeded PRNG (Mulberry32) ----------
export function createRng(seed) {
  let a = (seed >>> 0) || 1;
  function next() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  return {
    next,
    int(min, max) {
      return min + Math.floor(next() * (max - min + 1));
    },
    chance(p) {
      return p > 0 && next() < p;
    },
    pick(arr) {
      return arr[Math.floor(next() * arr.length)];
    },
  };
}

// ---------- Virtual Clock (zero real timers or sleeps) ----------
export class VirtualClock {
  constructor(startMs = 1_700_000_000_000) {
    this._now = startMs;
    this._nextId = 1;
    this._seq = 1;
    this._timers = new Map();
    this._rafs = new Map();
  }

  get now() {
    return this._now;
  }

  setTimeout(fn, ms = 0) {
    const id = this._nextId++;
    const delay = Math.max(0, Number(ms) || 0);
    this._timers.set(id, { id, fn, at: this._now + delay, interval: null, seq: this._seq++ });
    return id;
  }

  clearTimeout(id) {
    this._timers.delete(id);
  }

  setInterval(fn, ms = 0) {
    const id = this._nextId++;
    const step = Math.max(1, Number(ms) || 1);
    this._timers.set(id, { id, fn, at: this._now + step, interval: step, seq: this._seq++ });
    return id;
  }

  clearInterval(id) {
    this._timers.delete(id);
  }

  schedule(delayMs, fn) {
    return this.setTimeout(fn, Math.max(0, delayMs));
  }

  requestAnimationFrame(fn) {
    const id = this._nextId++;
    this._rafs.set(id, fn);
    return id;
  }

  cancelAnimationFrame(id) {
    this._rafs.delete(id);
  }

  advance(ms) {
    const target = this._now + Math.max(0, ms);
    while (true) {
      let earliest = null;
      for (const t of this._timers.values()) {
        if (t.at <= target && (!earliest || t.at < earliest.at || (t.at === earliest.at && t.seq < earliest.seq))) {
          earliest = t;
        }
      }
      if (!earliest) break;
      this._now = earliest.at;
      if (earliest.interval !== null) {
        earliest.at = this._now + earliest.interval;
        earliest.seq = this._seq++;
      } else {
        this._timers.delete(earliest.id);
      }
      earliest.fn();
    }
    this._now = target;
  }

  activeCount() {
    return this._timers.size;
  }
}

export async function flushMicrotasks(rounds = 4) {
  for (let i = 0; i < rounds; i++) {
    await Promise.resolve();
  }
}

// ---------- Emitter ----------
class Emitter {
  constructor() {
    this._handlers = new Map();
  }
  on(ev, fn) {
    let list = this._handlers.get(ev);
    if (!list) {
      list = [];
      this._handlers.set(ev, list);
    }
    list.push(fn);
  }
  emit(ev, ...args) {
    const list = this._handlers.get(ev);
    if (!list) return;
    for (const fn of list.slice()) fn(...args);
  }
}

// ---------- Fake Network Transport ----------
export const DEFAULT_FAULT_CONFIG = {
  latencyMs: 0,
  jitterMs: 0,
  lossRate: 0,
  duplicateRate: 0,
  duplicateDelayMs: 60,
  reorderRate: 0,
  reorderDelayMs: 120,
  connectDelayMs: 5,
  peerOpenDelayMs: 5,
  unavailableIdHoldMs: 0,
};

export class FakeTransport {
  constructor({ clock = new VirtualClock(), rng = createRng(1), config = {}, trace = null } = {}) {
    this.clock = clock;
    this.rng = rng;
    this.config = { ...DEFAULT_FAULT_CONFIG, ...config };
    this.trace = trace;
    this.peers = new Map();
    this.heldIds = new Map(); // id -> releaseAt timestamp (simulates brief unavailable-id after host reload)
    this.connections = new Set(); // active link pairs { a, b, blackholedAtoB, blackholedBtoA, closed }
    this.inFlight = 0;
    this.stats = {
      sent: 0,
      delivered: 0,
      dropped: 0,
      duplicated: 0,
      reordered: 0,
      disconnects: 0,
    };
  }

  setConfig(patch) {
    Object.assign(this.config, patch);
  }

  _log(event) {
    if (this.trace) this.trace.push({ t: this.clock.now, ...event });
  }

  _deliveryDelay() {
    const base = this.config.latencyMs || 0;
    const jitter = this.config.jitterMs || 0;
    let d = base;
    if (jitter > 0) {
      d += Math.round((this.rng.next() * 2 - 1) * jitter);
    }
    return Math.max(0, d);
  }

  // Register a peer ID as temporarily occupied (e.g. host page reload while broker still holds old ID).
  holdPeerId(id, durationMs) {
    if (durationMs > 0) {
      this.heldIds.set(id, this.clock.now + durationMs);
    }
  }

  // Inject a one-sided disconnect: close only `side` ('host' | 'guest') while blackholing the remote end
  // (or if silent=true, blackhole both directions without emitting 'close' on either side).
  injectDisconnect({ side = 'guest', silent = false } = {}) {
    let affected = 0;
    for (const pair of [...this.connections]) {
      if (pair.closed) continue;
      if (silent) {
        pair.blackholedAtoB = true;
        pair.blackholedBtoA = true;
        affected++;
      } else {
        const target = side === 'host' ? pair.hostEnd : pair.guestEnd;
        const other = side === 'host' ? pair.guestEnd : pair.hostEnd;
        if (target && target.open) {
          pair.blackholedAtoB = true;
          pair.blackholedBtoA = true;
          target.open = false;
          target.emit('close');
          // Remote end stays `open = true` (half-open) until heartbeat DROP_MS or replacement!
          if (other) other._halfOpen = true;
          affected++;
        }
      }
    }
    if (affected > 0) {
      this.stats.disconnects++;
      this._log({ kind: silent ? 'net:silent-drop' : `net:one-sided-drop:${side}` });
    }
    return affected;
  }

  // Temporarily blackhole all traffic on existing connections for `durationMs` (optional),
  // or drop a single direction.
  blackholeDirection(direction, enabled = true) {
    for (const pair of this.connections) {
      if (pair.closed) continue;
      if (direction === 'guest-to-host') pair.blackholedGuestToHost = enabled;
      else if (direction === 'host-to-guest') pair.blackholedHostToGuest = enabled;
    }
  }

  createPeerClass(role, onCreate) {
    const transport = this;
    return class SimPeer extends Emitter {
      constructor(id, opts) {
        super();
        this.id = id;
        this.opts = opts;
        this.role = role;
        this.open = false;
        this.disconnected = false;
        this.destroyed = false;
        this._conns = new Set();
        onCreate?.(this);

        const openDelay = transport.config.peerOpenDelayMs ?? 5;
        transport.clock.schedule(openDelay, () => {
          if (this.destroyed) return;
          const heldUntil = transport.heldIds.get(id) || 0;
          if (transport.peers.has(id) || transport.clock.now < heldUntil) {
            this.emit('error', { type: 'unavailable-id' });
            return;
          }
          transport.peers.set(id, this);
          this.open = true;
          this.emit('open', id);
        });
      }

      connect(targetId) {
        const guestEnd = new Emitter();
        guestEnd.open = false;
        guestEnd.peer = targetId;
        guestEnd._seq = 0;

        const pair = {
          guestEnd,
          hostEnd: null,
          blackholedAtoB: false,
          blackholedBtoA: false,
          blackholedGuestToHost: false,
          blackholedHostToGuest: false,
          closed: false,
        };

        const deliverFrame = (fromRole, fromEnd, toEnd, rawMsg) => {
          if (!fromEnd.open) return;
          const payload = structuredClone(rawMsg);
          transport.stats.sent++;

          if (
            pair.closed ||
            pair.blackholedAtoB ||
            pair.blackholedBtoA ||
            (fromRole === 'guest' && pair.blackholedGuestToHost) ||
            (fromRole === 'host' && pair.blackholedHostToGuest)
          ) {
            transport.stats.dropped++;
            return;
          }

          if (transport.rng.chance(transport.config.lossRate)) {
            transport.stats.dropped++;
            transport._log({ kind: 'net:drop', from: fromRole, tMsg: payload && payload.t });
            return;
          }

          let delay = transport._deliveryDelay();
          if (transport.rng.chance(transport.config.reorderRate)) {
            const extra = transport.rng.int(10, Math.max(10, transport.config.reorderDelayMs || 120));
            delay += extra;
            transport.stats.reordered++;
          }

          const scheduleOne = (d, cloned) => {
            transport.inFlight++;
            transport.clock.schedule(d, () => {
              transport.inFlight--;
              if (pair.closed || !toEnd || !toEnd.open) return;
              if (
                (fromRole === 'guest' && (pair.blackholedAtoB || pair.blackholedGuestToHost)) ||
                (fromRole === 'host' && (pair.blackholedBtoA || pair.blackholedHostToGuest))
              ) {
                return;
              }
              transport.stats.delivered++;
              toEnd.emit('data', cloned);
            });
          };

          scheduleOne(delay, payload);

          if (transport.rng.chance(transport.config.duplicateRate)) {
            const dupDelay = delay + transport.rng.int(5, Math.max(10, transport.config.duplicateDelayMs || 60));
            transport.stats.duplicated++;
            scheduleOne(dupDelay, structuredClone(rawMsg));
          }
        };

        guestEnd.send = (msg) => {
          deliverFrame('guest', guestEnd, pair.hostEnd, msg);
        };

        guestEnd.close = () => {
          if (!guestEnd.open) return;
          guestEnd.open = false;
          pair.closed = true;
          transport.connections.delete(pair);
          guestEnd.emit('close');
          const remote = pair.hostEnd;
          if (remote && remote.open) {
            const d = transport._deliveryDelay();
            transport.clock.schedule(d, () => {
              if (remote.open) {
                remote.open = false;
                remote.emit('close');
              }
            });
          }
        };

        this._conns.add(guestEnd);

        const connectDelay = (transport.config.connectDelayMs ?? 5) + transport._deliveryDelay();
        transport.clock.schedule(connectDelay, () => {
          if (this.destroyed) return;
          const target = transport.peers.get(targetId);
          if (!target || target.destroyed) {
            this.emit('error', { type: 'peer-unavailable' });
            return;
          }

          const hostEnd = new Emitter();
          hostEnd.open = true;
          hostEnd.peer = this.id;
          pair.hostEnd = hostEnd;

          hostEnd.send = (msg) => {
            deliverFrame('host', hostEnd, guestEnd, msg);
          };

          hostEnd.close = () => {
            if (!hostEnd.open) return;
            hostEnd.open = false;
            pair.closed = true;
            transport.connections.delete(pair);
            hostEnd.emit('close');
            if (guestEnd.open) {
              const d = transport._deliveryDelay();
              transport.clock.schedule(d, () => {
                if (guestEnd.open) {
                  guestEnd.open = false;
                  guestEnd.emit('close');
                }
              });
            }
          };

          target._conns.add(hostEnd);
          transport.connections.add(pair);
          guestEnd.open = true;
          target.emit('connection', hostEnd);
          guestEnd.emit('open');
        });

        return guestEnd;
      }

      reconnect() {
        this.disconnected = false;
      }

      destroy() {
        this.destroyed = true;
        this.open = false;
        if (transport.peers.get(this.id) === this) {
          transport.peers.delete(this.id);
        }
        for (const c of [...this._conns]) c.close();
        this._conns.clear();
      }
    };
  }
}

// ---------- Minimal DOM & Storage for race/race.js ----------
export function createStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem(k) {
      return map.has(k) ? map.get(k) : null;
    },
    setItem(k, v) {
      map.set(String(k), String(v));
    },
    removeItem(k) {
      map.delete(String(k));
    },
    clear() {
      map.clear();
    },
    snapshot() {
      return Object.fromEntries(map.entries());
    },
    _map: map,
  };
}

function createElement(id, tag, doc) {
  const listeners = new Map();
  const attrs = new Map();
  const classes = new Set(id === 'host' ? ['btn', 'primary'] : id === 'join' ? ['btn'] : []);
  const el = {
    id,
    tagName: tag.toUpperCase(),
    value: '',
    _textContent: '',
    get textContent() { return this._textContent; },
    set textContent(v) { this._textContent = v == null ? '' : String(v); },
    hidden: HIDDEN_BY_DEFAULT.has(id),
    disabled: false,
    get className() { return [...classes].join(' '); },
    set className(v) {
      classes.clear();
      for (const c of String(v || '').split(/\s+/)) if (c) classes.add(c);
    },
    classList: {
      toggle(c, force) {
        const on = force === undefined ? !classes.has(c) : !!force;
        if (on) classes.add(c); else classes.delete(c);
        return on;
      },
      contains(c) { return classes.has(c); },
      add(...cs) { for (const c of cs) classes.add(c); },
      remove(...cs) { for (const c of cs) classes.delete(c); },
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
      let list = listeners.get(type);
      if (!list) { list = []; listeners.set(type, list); }
      list.push(fn);
    },
    dispatchEvent(type, ev = {}) {
      const event = { target: el, preventDefault() {}, ...ev };
      for (const fn of listeners.get(type) || []) fn(event);
      return event;
    },
    click() {
      if (el.hidden || el.disabled) return;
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

// ---------- Race Client Instance ----------
export function createSimClient({
  transport,
  clock = transport.clock,
  role = 'guest',
  hash = '',
  local = {},
  rngSeed = 1,
} = {}) {
  const localStorage = createStorage(local);
  const sessionStorage = createStorage({ 'sbr-ice': '' });
  const createdPeers = [];
  const docListeners = new Map();
  const winListeners = new Map();
  const ownedTimers = new Set();
  const ownedRafs = new Set();

  const doc = {
    activeElement: null,
    hidden: false,
    visibilityState: 'visible',
    body: { dataset: { view: 'start' } },
    _els: new Map(),
    getElementById(id) { return this._els.get(id) || null; },
    createElement(tag) { return createElement('', tag, doc); },
    addEventListener(type, fn) {
      let list = docListeners.get(type);
      if (!list) { list = []; docListeners.set(type, list); }
      list.push(fn);
    },
    dispatch(type, ev = {}) {
      const event = { target: { closest: () => null }, preventDefault() {}, ...ev };
      for (const fn of docListeners.get(type) || []) fn(event);
    },
  };

  for (const id of ELEMENT_IDS) {
    doc._els.set(id, createElement(id, 'div', doc));
  }

  const location = {
    origin: 'https://example.test',
    pathname: '/race/',
    hash,
  };
  const history = {
    replaceState(_state, _title, url) {
      if (typeof url === 'string' && url.startsWith('#')) location.hash = url;
      else if (url === location.pathname) location.hash = '';
      else if (typeof url === 'string' && url.includes('#')) location.hash = '#' + url.split('#')[1];
      else location.hash = '';
    },
  };

  let seed = (rngSeed >>> 0) || 1;
  const crypto = {
    getRandomValues(arr) {
      for (let i = 0; i < arr.length; i++) {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        arr[i] = (seed >>> 24) & 0xff;
      }
      return arr;
    },
  };

  const FakeDate = {
    now: () => clock.now,
  };

  const ctx = {
    URLSearchParams,
    Logic,
    Race,
    Date: FakeDate,
    performance: { now: () => clock.now },
    setTimeout(fn, ms) {
      const id = clock.setTimeout(() => {
        ownedTimers.delete(id);
        fn();
      }, ms);
      ownedTimers.add(id);
      return id;
    },
    clearTimeout(id) {
      ownedTimers.delete(id);
      clock.clearTimeout(id);
    },
    setInterval(fn, ms) {
      const id = clock.setInterval(fn, ms);
      ownedTimers.add(id);
      return id;
    },
    clearInterval(id) {
      ownedTimers.delete(id);
      clock.clearInterval(id);
    },
    requestAnimationFrame(fn) {
      const id = clock.requestAnimationFrame(fn);
      ownedRafs.add(id);
      return id;
    },
    cancelAnimationFrame(id) {
      ownedRafs.delete(id);
      clock.cancelAnimationFrame(id);
    },
    document: doc,
    location,
    history,
    localStorage,
    sessionStorage,
    crypto,
    AbortController: class { constructor() { this.signal = { aborted: false }; } abort() { this.signal.aborted = true; } },
    fetch: async () => { throw new Error('unexpected fetch in sim'); },
    navigator: { clipboard: { writeText: async () => {} } },
    Peer: transport.createPeerClass(role, (p) => createdPeers.push(p)),
    addEventListener(type, fn) {
      let list = winListeners.get(type);
      if (!list) { list = []; winListeners.set(type, list); }
      list.push(fn);
    },
    dispatch(type, ev = {}) {
      const event = { preventDefault() {}, ...ev };
      for (const fn of winListeners.get(type) || []) fn(event);
    },
  };
  ctx.window = ctx;
  ctx.globalThis = ctx;

  vm.createContext(ctx);
  RACE_SCRIPT.runInContext(ctx);

  const $ = (id) => doc.getElementById(id);
  let pointerSeq = 1;

  function doSolve(durationMs, { inspectMs = 0 } = {}) {
    if (inspectMs > 0) {
      const p1 = pointerSeq++;
      $('pad').dispatchEvent('pointerdown', { button: 0, pointerId: p1 });
      clock.advance(50);
      ctx.dispatch('pointerup', { pointerId: p1 });
      clock.advance(inspectMs);
    }
    const p2 = pointerSeq++;
    $('pad').dispatchEvent('pointerdown', { button: 0, pointerId: p2 });
    clock.advance(350);
    ctx.dispatch('pointerup', { pointerId: p2 });
    clock.advance(durationMs);
    const p3 = pointerSeq++;
    $('pad').dispatchEvent('pointerdown', { button: 0, pointerId: p3 });
    ctx.dispatch('pointerup', { pointerId: p3 });
  }

  // Simulate an abrupt page unload / reload: clears all page timers & destroys peers without clicking Leave.
  function teardown({ holdHostIdMs = 0 } = {}) {
    for (const id of ownedTimers) clock.clearTimeout(id);
    ownedTimers.clear();
    for (const id of ownedRafs) clock.cancelAnimationFrame(id);
    ownedRafs.clear();
    for (const p of createdPeers) {
      const pid = p.id;
      try { p.destroy(); } catch {}
      if (holdHostIdMs > 0) transport.holdPeerId(pid, holdHostIdMs);
    }
  }

  function getUid() {
    try { return JSON.parse(localStorage.getItem('sbr:id')); } catch { return null; }
  }

  function getHostMatch(code) {
    try {
      const raw = localStorage.getItem('sbr:host:' + code);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }

  function getDomScores() {
    const me = Number($('me-score').textContent);
    const op = Number($('op-score').textContent);
    return { me: Number.isNaN(me) ? 0 : me, op: Number.isNaN(op) ? 0 : op };
  }

  return {
    role,
    ctx,
    doc,
    $,
    clock,
    location,
    localStorage,
    createdPeers,
    doSolve,
    teardown,
    getUid,
    getHostMatch,
    getDomScores,
    state: () => ctx.raceState(),
    view: () => doc.body.dataset.view,
  };
}

// ---------- Invariant Verification ----------
const UNSAFE_NAME_RE = /[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/;

export function checkInvariants({
  host,
  guest,
  code,
  expectedHostUid,
  expectedGuestUid,
  groundTruth, // { [game]: { [round]: { [uid]: { ms, pen } } } }
  prevScore,   // { game, host, guest } | null
  settled = false,
}) {
  const m = host.getHostMatch(code);
  if (!m) {
    return { ok: false, invariant: 'host-match-exists', detail: 'Host match missing from storage' };
  }

  // Invariant 5: A rejoin never swaps or duplicates players.
  if (m.players[0] !== expectedHostUid) {
    return { ok: false, invariant: 'no-player-swap-or-dup', detail: `Host slot changed: expected ${expectedHostUid}, got ${m.players[0]}` };
  }
  if (m.players[1] !== null && m.players[1] === m.players[0]) {
    return { ok: false, invariant: 'no-player-swap-or-dup', detail: `Duplicate player in players array: ${JSON.stringify(m.players)}` };
  }
  if (expectedGuestUid && m.players[1] !== null && m.players[1] !== expectedGuestUid) {
    return { ok: false, invariant: 'no-player-swap-or-dup', detail: `Guest slot swapped: expected ${expectedGuestUid}, got ${m.players[1]}` };
  }

  // Invariant 6: Names are always sanitized.
  for (const [uid, name] of Object.entries(m.names || {})) {
    if (typeof name !== 'string' || UNSAFE_NAME_RE.test(name) || name.length > 20 || name !== Race.cleanName(name)) {
      return { ok: false, invariant: 'names-sanitized', detail: `Unsanitized name in match for ${uid}: ${JSON.stringify(name)}` };
    }
  }
  for (const client of [host, guest]) {
    if (!client) continue;
    for (const elId of ['me-name', 'op-name']) {
      const txt = client.$(elId).textContent;
      if (UNSAFE_NAME_RE.test(txt) || txt.length > 20) {
        return { ok: false, invariant: 'names-sanitized', detail: `Unsanitized DOM #${elId} on ${client.role}: ${JSON.stringify(txt)}` };
      }
    }
  }

  // Invariant 2: A round is never counted twice.
  const sc = Race.score(m);
  let hWins = 0;
  let gWins = 0;
  for (let r = 1; r <= m.round; r++) {
    const o = Race.outcome(m, r);
    if (o.done && o.winner === expectedHostUid) hWins++;
    else if (o.done && o.winner === expectedGuestUid) gWins++;
  }
  const hostScore = sc[expectedHostUid] || 0;
  const guestScore = expectedGuestUid ? (sc[expectedGuestUid] || 0) : 0;
  if (hostScore !== hWins || guestScore !== gWins) {
    return { ok: false, invariant: 'no-double-count', detail: `Score mismatch vs per-round outcomes: score=${JSON.stringify(sc)}, counted={h:${hWins},g:${gWins}}` };
  }
  if (hWins + gWins > m.round) {
    return { ok: false, invariant: 'no-double-count', detail: `More wins (${hWins + gWins}) than rounds (${m.round})` };
  }
  if (prevScore && prevScore.game === m.game) {
    if (hostScore < prevScore.host || guestScore < prevScore.guest) {
      return { ok: false, invariant: 'no-double-count', detail: `Score regressed: prev=${JSON.stringify(prevScore)}, now={h:${hostScore},g:${guestScore}}` };
    }
    if (hostScore - prevScore.host > 1 || guestScore - prevScore.guest > 1) {
      return { ok: false, invariant: 'no-double-count', detail: `Score jumped by >1 in one step: prev=${JSON.stringify(prevScore)}, now={h:${hostScore},g:${guestScore}}` };
    }
  }

  // Invariant 4: The match ends exactly when someone reaches 3.
  const champ = Race.champion(m);
  const maxScore = Math.max(hostScore, guestScore);
  if (maxScore > Race.WIN) {
    return { ok: false, invariant: 'ends-at-3', detail: `Score exceeded 3: host=${hostScore}, guest=${guestScore}` };
  }
  if (maxScore === Race.WIN && !champ) {
    return { ok: false, invariant: 'ends-at-3', detail: `Score reached 3 but champion() is null` };
  }
  if (maxScore < Race.WIN && champ) {
    return { ok: false, invariant: 'ends-at-3', detail: `champion()=${champ} before reaching 3 (host=${hostScore}, guest=${guestScore})` };
  }
  if (m.players[1]) {
    if (champ && host.view() !== 'over') {
      return { ok: false, invariant: 'ends-at-3', detail: `Host reached 3 but view is "${host.view()}"` };
    }
    if (!champ && host.view() === 'over') {
      return { ok: false, invariant: 'ends-at-3', detail: `Host view is "over" before reaching 3` };
    }
  }

  // When settled, check cross-client agreement and ground-truth solves.
  if (settled && guest && m.players[1]) {
    // Invariant 3: A solve is never lost or altered by loss or duplication.
    const gameTruth = groundTruth[m.game] || {};
    for (const [rStr, players] of Object.entries(gameTruth)) {
      const r = Number(rStr);
      for (const [uid, expected] of Object.entries(players)) {
        const actual = m.solves[r] && m.solves[r][uid];
        if (!actual) {
          return { ok: false, invariant: 'solve-not-lost-or-altered', detail: `Lost solve for ${uid} in game ${m.game} round ${r}: expected ${JSON.stringify(expected)}` };
        }
        if (actual.ms !== expected.ms || actual.pen !== expected.pen) {
          return { ok: false, invariant: 'solve-not-lost-or-altered', detail: `Altered solve for ${uid} in game ${m.game} round ${r}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}` };
        }
      }
    }

    // Invariant 1: Both sides agree on the score once messages settle.
    const hDom = host.getDomScores();
    const gDom = guest.getDomScores();
    if (hDom.me !== hostScore || hDom.op !== guestScore) {
      return { ok: false, invariant: 'score-agreement', detail: `Host DOM score ${JSON.stringify(hDom)} != host model {me:${hostScore},op:${guestScore}}` };
    }
    if (gDom.me !== guestScore || gDom.op !== hostScore) {
      return { ok: false, invariant: 'score-agreement', detail: `Guest DOM score ${JSON.stringify(gDom)} != host model {me:${guestScore},op:${hostScore}}` };
    }
    if (host.view() !== guest.view()) {
      return { ok: false, invariant: 'score-agreement', detail: `View mismatch after settle: host="${host.view()}", guest="${guest.view()}"` };
    }
    if (host.state().round !== guest.state().round) {
      return { ok: false, invariant: 'score-agreement', detail: `Round mismatch after settle: host=${host.state().round}, guest=${guest.state().round}` };
    }

    // Check no duplicate rows in summary table when match is over.
    if (champ) {
      const seenRounds = new Set();
      for (const tr of host.$('rounds').children) {
        const rNum = tr.children[0]?.textContent;
        if (seenRounds.has(rNum)) {
          return { ok: false, invariant: 'no-double-count', detail: `Duplicate round row ${rNum} in host summary table` };
        }
        seenRounds.add(rNum);
      }
    }
  }

  return {
    ok: true,
    score: { game: m.game, host: hostScore, guest: guestScore },
  };
}

// ---------- Named Simulation Profiles ----------
export const PROFILES = {
  clean: {
    latencyMs: 10,
    jitterMs: 5,
    lossRate: 0,
    duplicateRate: 0,
    reorderRate: 0,
    disconnectChance: 0,
    silentDropChance: 0,
    guestReloadChance: 0,
    hostReloadChance: 0,
    racingGuestChance: 0,
    unavailableIdHoldMs: 0,
  },
  'mobile-3G-like': {
    latencyMs: 180,
    jitterMs: 120,
    lossRate: 0,
    duplicateRate: 0.05,
    duplicateDelayMs: 90,
    reorderRate: 0.12,
    reorderDelayMs: 250,
    disconnectChance: 0.15,
    silentDropChance: 0.08,
    guestReloadChance: 0,
    hostReloadChance: 0,
    racingGuestChance: 0.1,
    unavailableIdHoldMs: 0,
  },
  lossy: {
    latencyMs: 60,
    jitterMs: 40,
    lossRate: 0.25,
    duplicateRate: 0.2,
    duplicateDelayMs: 80,
    reorderRate: 0.25,
    reorderDelayMs: 180,
    disconnectChance: 0.1,
    silentDropChance: 0.05,
    guestReloadChance: 0,
    hostReloadChance: 0,
    racingGuestChance: 0.1,
    unavailableIdHoldMs: 0,
  },
  flapping: {
    latencyMs: 50,
    jitterMs: 30,
    lossRate: 0,
    duplicateRate: 0.05,
    reorderRate: 0.05,
    disconnectChance: 0.55,
    silentDropChance: 0.35,
    guestReloadChance: 0,
    hostReloadChance: 0,
    racingGuestChance: 0.2,
    unavailableIdHoldMs: 0,
  },
  'reload-mid-round': {
    latencyMs: 40,
    jitterMs: 25,
    lossRate: 0,
    duplicateRate: 0.05,
    reorderRate: 0.05,
    disconnectChance: 0.1,
    silentDropChance: 0.05,
    guestReloadChance: 0.35,
    hostReloadChance: 0.35,
    racingGuestChance: 0.25,
    unavailableIdHoldMs: 1500,
  },
};

const DIRTY_NAMES = [
  'Alice',
  'Bob',
  '  Eve\u0000\u0007\u202eSpoof  ',
  'VeryLongPlayerNameExceedingTwentyChars',
  'X\u2066Y\u2069Z\t\n  Player',
  '<img src=x>',
  '   ',
];

function makeReloadedClient(oldClient, { transport, clock, code, rngSeed, holdHostIdMs = 0 }) {
  const saved = oldClient.localStorage.snapshot();
  const role = oldClient.role;
  oldClient.teardown({ holdHostIdMs });
  const fresh = createSimClient({
    transport,
    clock,
    role,
    hash: `#${code}`,
    local: saved,
    rngSeed,
  });
  if (role === 'guest' && fresh.view() === 'start' && !fresh.state().code) {
    fresh.$('join').click();
  }
  return fresh;
}

// Run one full first-to-3 match under `profileName` and `seed`.
// Returns { ok, profile, seed, invariant?, detail?, rounds, trace, stats }.
export async function runMatch(profileName, seed, overrides = {}) {
  const baseProfile = PROFILES[profileName];
  if (!baseProfile) throw new Error(`Unknown profile: ${profileName}`);
  const profile = { ...baseProfile, ...overrides };

  const rng = createRng(seed);
  const clock = new VirtualClock();
  const trace = [];
  const transport = new FakeTransport({ clock, rng, config: profile, trace });

  const hostName = rng.pick(DIRTY_NAMES);
  const guestName = rng.pick(DIRTY_NAMES);
  const racingName = rng.pick(DIRTY_NAMES);

  let host = createSimClient({ transport, clock, role: 'host', rngSeed: rng.int(1, 0x7fffffff) });
  host.$('name').value = hostName;
  host.$('host').click();
  trace.push({ t: clock.now, kind: 'host:create', name: hostName });
  await flushMicrotasks();
  clock.advance(50);

  const code = host.state().code;
  const hostUid = host.getUid();

  // Guest joins; optionally a second guest races to join at the same time.
  const guestLocal = { 'sb:name': JSON.stringify(guestName) };
  let guest = createSimClient({
    transport,
    clock,
    role: 'guest',
    hash: `#${code}`,
    local: guestLocal,
    rngSeed: rng.int(1, 0x7fffffff),
  });
  const guestUid = guest.getUid();
  if (guest.view() === 'start' && !guest.state().code) {
    guest.$('join').click();
  }
  trace.push({ t: clock.now, kind: 'guest:join', uid: guestUid, name: guestName });

  let racer = null;
  let racerUid = null;
  if (rng.chance(profile.racingGuestChance)) {
    const stagger = rng.int(0, 15);
    if (stagger > 0) clock.advance(stagger);
    racer = createSimClient({
      transport,
      clock,
      role: 'guest',
      hash: `#${code}`,
      local: { 'sb:name': JSON.stringify(racingName) },
      rngSeed: rng.int(1, 0x7fffffff),
    });
    if (racer.view() === 'start' && !racer.state().code) {
      racer.$('join').click();
    }
    racerUid = racer.getUid();
    trace.push({ t: clock.now, kind: 'racer:join', uid: racerUid, name: racingName });
  }

  await flushMicrotasks();

  // Wait for initial handshake to establish (up to 15s virtual time).
  const waitUntil = async (pred, maxMs = 20000, stepMs = 100) => {
    let elapsed = 0;
    while (elapsed < maxMs) {
      if (pred()) return true;
      clock.advance(stepMs);
      await flushMicrotasks(2);
      elapsed += stepMs;
    }
    return pred();
  };

  // Allow host and a guest to complete handshake.
  const joined = await waitUntil(() => {
    const m = host.getHostMatch(code);
    return m && m.players[1] !== null && (guest.view() === 'race' || (racer && racer.view() === 'race'));
  }, 20000, 100);

  if (!joined) {
    host.teardown();
    guest.teardown();
    if (racer) racer.teardown();
    return { ok: false, profile: profileName, seed, invariant: 'handshake', detail: 'Failed to establish initial race handshake within 20s', rounds: 0, trace, stats: transport.stats };
  }

  // If a racing guest won the seat, make them the active guest and verify the loser got rejected.
  const mAfterJoin = host.getHostMatch(code);
  let activeGuestUid = guestUid;
  if (racer && mAfterJoin.players[1] === racerUid) {
    const loser = guest;
    guest = racer;
    racer = loser;
    activeGuestUid = racerUid;
  }
  if (racer) {
    // Wait briefly so the loser receives { t: 'full' } if not dropped.
    await waitUntil(() => racer.$('conn').textContent === 'This race already has two players.' || !racer.state().code, 3000, 100);
    racer.teardown();
    racer = null;
  }

  const groundTruth = { 1: {} };
  let prevScore = { game: 1, host: 0, guest: 0 };

  const verify = (settled = false) => {
    const res = checkInvariants({
      host,
      guest,
      code,
      expectedHostUid: hostUid,
      expectedGuestUid: activeGuestUid,
      groundTruth,
      prevScore,
      settled,
    });
    if (res.ok) prevScore = res.score;
    return res;
  };

  // Settle helper: advances virtual clock without changing fault config, waiting for
  // in-flight messages & reconnects to converge up to `maxMs`.
  const settle = async (pred, maxMs = 25000) => {
    return waitUntil(() => transport.inFlight === 0 && pred(), maxMs, 100);
  };

  let check = verify(true);
  if (!check.ok) {
    host.teardown();
    guest.teardown();
    return { ok: false, profile: profileName, seed, ...check, rounds: 0, trace, stats: transport.stats };
  }

  const maybeInjectFault = async (phase) => {
    if (rng.chance(profile.disconnectChance)) {
      const silent = rng.chance(profile.silentDropChance);
      const side = rng.chance(0.5) ? 'guest' : 'host';
      transport.injectDisconnect({ side, silent });
      clock.advance(rng.int(50, 400));
    }
    if (rng.chance(profile.guestReloadChance)) {
      trace.push({ t: clock.now, kind: 'guest:reload', phase });
      guest = makeReloadedClient(guest, { transport, clock, code, rngSeed: rng.int(1, 0x7fffffff) });
      await flushMicrotasks();
      clock.advance(rng.int(50, 300));
    }
    if (rng.chance(profile.hostReloadChance)) {
      const holdMs = profile.unavailableIdHoldMs ? rng.int(0, profile.unavailableIdHoldMs) : 0;
      trace.push({ t: clock.now, kind: 'host:reload', phase, holdMs });
      host = makeReloadedClient(host, { transport, clock, code, rngSeed: rng.int(1, 0x7fffffff), holdHostIdMs: holdMs });
      await flushMicrotasks();
      clock.advance(rng.int(50, 300));
    }
  };

  const MAX_ROUNDS = 25;
  let roundsPlayed = 0;

  for (let roundIdx = 1; roundIdx <= MAX_ROUNDS; roundIdx++) {
    // Wait until both host and guest are in 'race' view on roundIdx (or match over).
    await settle(() => {
      const hm = host.getHostMatch(code);
      if (!hm) return false;
      if (Race.champion(hm)) return guest.view() === 'over';
      return host.view() === 'race' && guest.view() === 'race' && host.state().round === roundIdx && guest.state().round === roundIdx;
    }, 25000);

    const hmNow = host.getHostMatch(code);
    if (Race.champion(hmNow)) break;

    check = verify(true);
    if (!check.ok) {
      host.teardown();
      guest.teardown();
      return { ok: false, profile: profileName, seed, ...check, rounds: roundsPlayed, trace, stats: transport.stats };
    }

    if (host.state().round !== roundIdx || guest.state().round !== roundIdx) {
      host.teardown();
      guest.teardown();
      return {
        ok: false,
        profile: profileName,
        seed,
        invariant: 'progress',
        detail: `Stuck before round ${roundIdx}: host.round=${host.state().round} (${host.view()}), guest.round=${guest.state().round} (${guest.view()})`,
        rounds: roundsPlayed,
        trace,
        stats: transport.stats,
      };
    }

    // Generate solve parameters (include ties, +2, and DNF occasionally).
    const hDur = rng.int(1200, 12000);
    const gDur = rng.chance(0.12) ? hDur + rng.int(-4, 4) : rng.int(1200, 12000);
    const hInspect = rng.chance(0.1) ? 15500 : rng.chance(0.05) ? 17500 : 0;
    const gInspect = rng.chance(0.1) ? 15500 : rng.chance(0.05) ? 17500 : 0;
    const penFor = (insp) => (insp > 17000 ? 'dnf' : insp > 15000 ? 2 : 0);

    groundTruth[1][roundIdx] = groundTruth[1][roundIdx] || {};

    const hostFirst = rng.chance(0.5);
    const order = hostFirst ? ['host', 'guest'] : ['guest', 'host'];

    for (const who of order) {
      await maybeInjectFault(`before-${who}-solve-r${roundIdx}`);
      check = verify(false);
      if (!check.ok) {
        host.teardown();
        guest.teardown();
        return { ok: false, profile: profileName, seed, ...check, rounds: roundsPlayed, trace, stats: transport.stats };
      }

      if (who === 'host') {
        // Ensure host is in race view before solving (e.g. if host just reloaded).
        await waitUntil(() => host.view() === 'race', 15000, 100);
        const dur = Math.max(1, hDur);
        const pen = penFor(hInspect);
        trace.push({ t: clock.now, kind: 'host:solve', round: roundIdx, ms: dur, pen });
        host.doSolve(dur, { inspectMs: hInspect });
        groundTruth[1][roundIdx][hostUid] = { ms: dur, pen };
      } else {
        // Ensure guest is in race view on roundIdx before solving (e.g. if guest just reloaded).
        await waitUntil(() => guest.view() === 'race' && guest.state().round === roundIdx, 15000, 100);
        if (guest.view() !== 'race' || guest.state().round !== roundIdx) {
          host.teardown();
          guest.teardown();
          return {
            ok: false,
            profile: profileName,
            seed,
            invariant: 'progress',
            detail: `Guest never reached round ${roundIdx} to solve (view=${guest.view()}, round=${guest.state().round})`,
            rounds: roundsPlayed,
            trace,
            stats: transport.stats,
          };
        }
        const dur = Math.max(1, gDur);
        const pen = penFor(gInspect);
        trace.push({ t: clock.now, kind: 'guest:solve', round: roundIdx, ms: dur, pen });
        guest.doSolve(dur, { inspectMs: gInspect });
        groundTruth[1][roundIdx][activeGuestUid] = { ms: dur, pen };
      }

      await flushMicrotasks(2);
      check = verify(false);
      if (!check.ok) {
        host.teardown();
        guest.teardown();
        return { ok: false, profile: profileName, seed, ...check, rounds: roundsPlayed, trace, stats: transport.stats };
      }

      await maybeInjectFault(`after-${who}-solve-r${roundIdx}`);
    }

    roundsPlayed++;

    // Settle round completion.
    await settle(() => {
      const hm = host.getHostMatch(code);
      if (!hm) return false;
      const o = Race.outcome(hm, roundIdx);
      if (!o.done) return false;
      const sc = Race.score(hm);
      const hDom = host.getDomScores();
      const gDom = guest.getDomScores();
      return (
        hDom.me === (sc[hostUid] || 0) &&
        hDom.op === (sc[activeGuestUid] || 0) &&
        gDom.me === (sc[activeGuestUid] || 0) &&
        gDom.op === (sc[hostUid] || 0) &&
        host.view() === guest.view()
      );
    }, 25000);

    check = verify(true);
    if (!check.ok) {
      host.teardown();
      guest.teardown();
      return { ok: false, profile: profileName, seed, ...check, rounds: roundsPlayed, trace, stats: transport.stats };
    }

    const hmDone = host.getHostMatch(code);
    if (Race.champion(hmDone)) break;

    // Advance past 500ms settled() click guard and click Next on both sides.
    const nextOrder = rng.chance(0.5) ? ['host', 'guest'] : ['guest', 'host'];
    for (const who of nextOrder) {
      clock.advance(600);
      await flushMicrotasks(2);
      if (who === 'host') {
        await waitUntil(() => host.view() === 'race' && !host.$('next').hidden, 15000, 100);
        clock.advance(600);
        trace.push({ t: clock.now, kind: 'host:next', round: roundIdx });
        host.$('next').click();
      } else {
        await waitUntil(() => guest.view() === 'race' && !guest.$('next').hidden, 15000, 100);
        clock.advance(600);
        trace.push({ t: clock.now, kind: 'guest:next', round: roundIdx });
        guest.$('next').click();
      }
      await flushMicrotasks(2);
      await maybeInjectFault(`after-${who}-next-r${roundIdx}`);
      check = verify(false);
      if (!check.ok) {
        host.teardown();
        guest.teardown();
        return { ok: false, profile: profileName, seed, ...check, rounds: roundsPlayed, trace, stats: transport.stats };
      }
    }

    // If guest reloaded right after clicking Next (clearing in-memory `asked`), wait for reconnect and click Next again if still on roundIdx.
    if (profile.guestReloadChance > 0) {
      await waitUntil(() => guest.view() === 'race' || guest.view() === 'over', 15000, 100);
      if (guest.view() === 'race' && guest.state().round === roundIdx && !guest.$('next').hidden && !guest.$('next').disabled) {
        clock.advance(600);
        trace.push({ t: clock.now, kind: 'guest:next-retry', round: roundIdx });
        guest.$('next').click();
        await flushMicrotasks(2);
      }
    }
  }

  // Final settle & invariant check.
  await settle(() => {
    const hm = host.getHostMatch(code);
    return !!(hm && Race.champion(hm) && host.view() === 'over' && guest.view() === 'over');
  }, 25000);

  const finalCheck = verify(true);
  const hmFinal = host.getHostMatch(code);
  host.teardown();
  guest.teardown();

  if (!finalCheck.ok) {
    return { ok: false, profile: profileName, seed, ...finalCheck, rounds: roundsPlayed, trace, stats: transport.stats };
  }
  if (!hmFinal || !Race.champion(hmFinal)) {
    return {
      ok: false,
      profile: profileName,
      seed,
      invariant: 'match-completed',
      detail: `Match did not reach a champion within ${MAX_ROUNDS} rounds`,
      rounds: roundsPlayed,
      trace,
      stats: transport.stats,
    };
  }

  return { ok: true, profile: profileName, seed, rounds: roundsPlayed, trace, stats: transport.stats };
}

