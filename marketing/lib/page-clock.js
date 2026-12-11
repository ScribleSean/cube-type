// Runs inside the page before any of its scripts. Replaces the clocks, timers, animation frames and
// random numbers with ones the capture controls, so every run of a scenario draws the same frames.
// Kept as a plain function: capture.mjs sends `(${installClock})(options)` to the browser.
export function installClock({ seed, epoch, storage, session }) {
  if (window.__cap) return;

  // mulberry32: a small seeded generator. Good enough for scrambles and word picks, not for secrets.
  let state = seed >>> 0;
  const random = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  Math.random = random;
  try {
    crypto.getRandomValues = (arr) => {
      const bytes = new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength);
      for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(random() * 256);
      return arr;
    };
  } catch {}

  let now = 0, seq = 0, frames = [];
  const timers = new Map();
  const errors = [];
  const guard = (fn, args) => { try { fn(...args); } catch (e) { errors.push(String((e && e.stack) || e)); } };

  const RealDate = Date;
  const realFrame = window.requestAnimationFrame.bind(window);
  class FixedDate extends RealDate {
    constructor(...args) { if (args.length) super(...args); else super(epoch + Math.floor(now)); }
    static now() { return epoch + Math.floor(now); }
  }
  window.Date = FixedDate;
  performance.now = () => now;

  const addTimer = (fn, ms, args, every) => {
    if (typeof fn !== 'function') return 0;
    const id = ++seq, delay = Math.max(0, Number(ms) || 0);
    timers.set(id, { id, at: now + delay, fn, args, every: every ? Math.max(1, delay) : 0 });
    return id;
  };
  window.setTimeout = (fn, ms, ...args) => addTimer(fn, ms, args, false);
  window.setInterval = (fn, ms, ...args) => addTimer(fn, ms, args, true);
  window.clearTimeout = window.clearInterval = (id) => { timers.delete(id); };
  window.requestAnimationFrame = (fn) => { const id = ++seq; frames.push({ id, fn }); return id; };
  window.cancelAnimationFrame = (id) => { frames = frames.filter((f) => f.id !== id); };

  // CSS animations and transitions run on the browser's own clock. Pause each one when it first
  // shows up and move it by hand, so it sits at the same point in the same frame every run.
  const born = new WeakMap();
  function stepAnimations() {
    for (const a of document.getAnimations()) {
      if (!born.has(a)) { born.set(a, now); try { a.pause(); } catch {} }
      const t = now - born.get(a);
      const end = a.effect ? a.effect.getComputedTiming().endTime : Infinity;
      try {
        if (Number.isFinite(end) && t >= end) a.finish(); else a.currentTime = t;
      } catch {}
    }
  }

  function nextTimer(limit) {
    let best = null;
    for (const t of timers.values()) {
      if (t.at <= limit && (!best || t.at < best.at || (t.at === best.at && t.id < best.id))) best = t;
    }
    return best;
  }

  window.__cap = {
    errors,
    get now() { return now; },
    // Run every timer due up to `to`, in time order, then stop the clock there.
    advanceTo(to) {
      for (let guardCount = 0; guardCount < 100000; guardCount++) {
        const t = nextTimer(to);
        if (!t) break;
        now = Math.max(now, t.at);
        if (t.every) t.at += t.every; else timers.delete(t.id);
        guard(t.fn, t.args);
      }
      now = Math.max(now, to);
      stepAnimations();
      return now;
    },
    // One animation frame: what the page asked to draw, then the CSS animations.
    frame() {
      const run = frames;
      frames = [];
      for (const f of run) guard(f.fn, [now]);
      stepAnimations();
      return now;
    },
    settle: stepAnimations,
    // Resolves once the browser has drawn what is on the page now. A screenshot taken sooner can
    // catch a half-repainted element, which differs from run to run.
    painted: () => new Promise((done) => realFrame(() => realFrame(() => done(true)))),
  };

  // The blinking caret in a text field runs on the browser's own clock, which nothing here can
  // step. Hide it, so frames taken while a field has focus match from run to run.
  document.addEventListener('DOMContentLoaded', () => {
    const style = document.createElement('style');
    style.textContent = 'input, textarea { caret-color: transparent !important; }';
    document.head.appendChild(style);
  });

  // Saved state the scenario starts from (a made-up profile, a name, and so on).
  try {
    for (const [k, v] of Object.entries(storage || {})) if (localStorage.getItem(k) === null) localStorage.setItem(k, v);
    for (const [k, v] of Object.entries(session || {})) sessionStorage.setItem(k, v);
  } catch {}
}
