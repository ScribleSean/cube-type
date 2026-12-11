// The capture loop. A scenario asks pages to do things (press a key, click, wait); this advances the
// pages' clocks in step, takes one screenshot of each page per video frame, and carries messages
// between race pages. Time only moves inside `wait`, so the frames don't depend on how fast the
// machine is.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const pad = (n) => String(n).padStart(5, '0');
const SPECIAL = {
  ' ': { key: ' ', code: 'Space', vk: 32, text: ' ' },
  Enter: { key: 'Enter', code: 'Enter', vk: 13 },
  Escape: { key: 'Escape', code: 'Escape', vk: 27 },
  Tab: { key: 'Tab', code: 'Tab', vk: 9 },
  Backspace: { key: 'Backspace', code: 'Backspace', vk: 8 },
};

function keySpec(k) {
  if (SPECIAL[k]) return SPECIAL[k];
  if (/^[a-zA-Z]$/.test(k)) return { key: k, code: 'Key' + k.toUpperCase(), vk: k.toUpperCase().charCodeAt(0), text: k };
  if (/^[0-9]$/.test(k)) return { key: k, code: 'Digit' + k, vk: k.charCodeAt(0), text: k };
  throw new Error(`No key event defined for "${k}"`);
}

// A second seeded generator, for typing rhythm. Separate from the page's, so changing the rhythm
// never changes the scramble or the words.
function rhythm(seed) {
  let s = (seed ^ 0x9e3779b9) >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function createStage({ pages, fps, framesDir, seed, log }) {
  const frameMs = 1000 / fps;
  const rnd = rhythm(seed);
  const stills = [];
  const queue = [], registry = new Map();
  let now = 0, frame = 0;

  pages.forEach((p, i) => {
    mkdirSync(join(framesDir, p.id), { recursive: true });
    p.browser.on((m) => {
      if (m.method === 'Runtime.bindingCalled' && m.params.name === '__capSend') queue.push({ from: i, msg: JSON.parse(m.params.payload) });
    });
  });

  // Hand queued race messages to the page that holds the peer they are for, until none are left.
  async function relay() {
    while (queue.length) {
      const { from, msg } = queue.shift();
      if (msg.kind === 'register') { registry.set(msg.from, from); continue; }
      if (msg.kind === 'unregister') { registry.delete(msg.from); continue; }
      const to = registry.get(msg.to);
      const deliver = to === undefined
        ? (msg.kind === 'connect' ? { page: from, msg: { kind: 'nopeer', to: msg.from } } : null)
        : { page: to, msg };
      if (deliver) await pages[deliver.page].browser.evalJs(`window.__capPeer && window.__capPeer.receive(${JSON.stringify(JSON.stringify(deliver.msg))})`);
    }
  }

  async function advance(to) {
    for (const p of pages) await p.browser.evalJs(`window.__cap.advanceTo(${to})`);
    await relay();
    now = to;
  }

  async function capture() {
    for (const p of pages) {
      await p.browser.evalJs('window.__cap.frame()');
      writeFileSync(join(framesDir, p.id, pad(frame) + '.png'), await p.browser.screenshot());
    }
    await relay();
    frame++;
    if (frame % fps === 0) log(`  ${frame / fps}s captured`);
  }

  async function wait(ms) {
    const target = now + ms;
    while (frame * frameMs <= target) {
      await advance(frame * frameMs);
      await capture();
    }
    await advance(target);
  }

  function handle(p) {
    const b = p.browser;
    const settle = async () => { await b.evalJs('window.__cap.settle()'); await relay(); };
    const center = async (selector) => {
      const box = await b.evalJs(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width }; })()`);
      if (!box || !box.w) throw new Error(`Nothing to click at ${selector} on page ${p.id}`);
      return box;
    };
    const mouse = (type, at, extra = {}) => b.send('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, button: 'left', clickCount: 1, ...extra });
    const api = {
      id: p.id,
      read: (expression) => b.evalJs(expression),
      async key(k) {
        const s = keySpec(k);
        const base = { key: s.key, code: s.code, windowsVirtualKeyCode: s.vk, nativeVirtualKeyCode: s.vk };
        await b.send('Input.dispatchKeyEvent', { type: s.text ? 'keyDown' : 'rawKeyDown', ...base, ...(s.text ? { text: s.text, unmodifiedText: s.text } : {}) });
        await b.send('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
        await settle();
      },
      // Types text one key at a time at about `wpm`, with a seeded wobble so it doesn't look robotic.
      async type(text, { wpm = 80 } = {}) {
        const each = 60000 / (wpm * 5);
        for (const ch of text) {
          await api.key(ch);
          await wait(each * (0.7 + rnd() * 0.6));
        }
      },
      async press(selector) {
        const at = await center(selector);
        await mouse('mouseMoved', at, { button: 'none' });
        await mouse('mousePressed', at, { buttons: 1 });
        await settle();
      },
      async release(selector) {
        const at = await center(selector);
        await mouse('mouseReleased', at, { buttons: 0 });
        await settle();
      },
      async click(selector) {
        await api.press(selector);
        await api.release(selector);
      },
    };
    return api;
  }

  return {
    pages: Object.fromEntries(pages.map((p) => [p.id, handle(p)])),
    wait,
    pause: (min, max) => wait(min + rnd() * (max - min)),
    // Waits, one frame at a time, until `expression` is true on a page.
    async until(page, expression, maxMs = 8000) {
      const deadline = now + maxMs;
      while (!(await page.read(expression))) {
        if (now >= deadline) throw new Error(`Scenario stalled waiting for: ${expression}`);
        await wait(frameMs);
      }
    },
    // Marks the next frame to be captured as a named still.
    still(name) { stills.push({ name, frame }); },
    get frames() { return frame; },
    get stills() { return stills; },
    get seconds() { return frame / fps; },
  };
}
