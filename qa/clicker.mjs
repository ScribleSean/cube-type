#!/usr/bin/env node
// First-time-user QA clicker for static sites. See qa/README.md.
// Usage: node qa/clicker.mjs <url> [--max-pages N] [--max-clicks N] [--max-time S] [--seed N] [--out report.md]
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromePath, killOnExit } from '../test/helpers/chrome.js';
import { launch } from './cdp.mjs';

export const VIEWPORTS = [
  { width: 390, height: 844, mobile: true },
  { width: 1280, height: 800, mobile: false },
];
export const DEFAULTS = { maxPages: 15, maxClicks: 60, maxTime: 120, seed: 1 };

// Order, title and severity of each check. The report and the summary table use this order.
export const CHECKS = [
  { kind: 'exception', title: 'Uncaught exception', severity: 'high' },
  { kind: 'request', title: 'Failed request', severity: 'high' },
  { kind: 'console-error', title: 'Console error', severity: 'medium' },
  { kind: 'console-warning', title: 'Console warning', severity: 'low' },
  { kind: 'anchor', title: 'Broken same-page anchor', severity: 'medium' },
  { kind: 'overflow', title: 'Horizontal overflow', severity: 'medium' },
  { kind: 'wide', title: 'Element wider than the viewport', severity: 'medium' },
  { kind: 'name', title: 'Control with no accessible name', severity: 'medium' },
  { kind: 'alt', title: 'Image with no alt text', severity: 'low' },
  { kind: 'noop', title: 'Click did nothing visible', severity: 'low' },
];
const CHECK = Object.fromEntries(CHECKS.map((c) => [c.kind, c]));

const NAMED_ROLES = new Set([
  'button', 'link', 'textbox', 'searchbox', 'checkbox', 'radio', 'combobox', 'listbox', 'slider',
  'spinbutton', 'switch', 'tab', 'menuitem', 'menuitemcheckbox', 'menuitemradio',
]);
const WORDS = ['cube', 'maple', 'orbit', 'tile'];
const NUMBERS = ['42', '7', '12'];
const NAMES = ['Rowan Sample', 'Kit Example', 'Jo Testcase'];
const ASSET_EXT = /\.(png|jpe?g|gif|svg|ico|webp|pdf|zip|json|webmanifest|txt|xml|css|js|mjs)$/i;
const BASELINE_MS = 250;
const SETTLE_MS = 400;
const LOAD_SETTLE_MS = 300;
const LOAD_TIMEOUT_MS = 10000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Helpers injected into every page-side script. No globals are left behind except the observer slot.
const H = String.raw`
const __qaSel = (el) => {
  const uniq = (id) => { try { return document.querySelectorAll('#' + CSS.escape(id)).length === 1; } catch { return false; } };
  const parts = [];
  for (let n = el; n && n.nodeType === 1; n = n.parentElement) {
    if (n.id && uniq(n.id)) { parts.unshift('#' + CSS.escape(n.id)); break; }
    if (n === document.body || n === document.documentElement) { parts.unshift(n.tagName.toLowerCase()); break; }
    let i = 1;
    for (let s = n.previousElementSibling; s; s = s.previousElementSibling) if (s.tagName === n.tagName) i++;
    parts.unshift(n.tagName.toLowerCase() + ':nth-of-type(' + i + ')');
  }
  return parts.join(' > ');
};
const __qaLabel = (el) => {
  const raw = el.getAttribute('aria-label') || el.innerText || (el.tagName === 'INPUT' && ['button', 'submit', 'reset'].includes(el.type) ? el.value : '')
    || el.getAttribute('title') || el.getAttribute('placeholder') || el.getAttribute('name') || el.id || '';
  const t = String(raw).replace(/\s+/g, ' ').trim();
  return t.length > 40 ? t.slice(0, 39) + '…' : t;
};
const __qaVisible = (el) => {
  const r = el.getBoundingClientRect();
  if (r.width <= 0 || r.height <= 0) return false;
  return el.checkVisibility ? el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) : true;
};
const __qaSlot = Symbol.for('qa-clicker');
`;

const SCAN = `(() => { ${H}
  const origin = location.origin;
  const here = location.href.split('#')[0];
  const out = { actions: [], links: [], anchors: [], imgs: [], wide: [], url: location.href };
  const CAND = 'a[href], button, summary, [role="button"], [role="tab"], [role="switch"], [role="checkbox"], [role="radio"], [role="menuitem"], [role="link"], [aria-pressed], input, select, textarea';
  for (const el of document.querySelectorAll(CAND)) {
    if (!__qaVisible(el)) continue;
    if (el.disabled || el.getAttribute('aria-disabled') === 'true') continue;
    const tag = el.tagName.toLowerCase();
    const role = el.getAttribute('role') || '';
    const type = tag === 'input' ? (el.getAttribute('type') || 'text').toLowerCase() : '';
    let kind = 'button', how = 'click', skip = '', href = '';
    if (tag === 'a') {
      kind = 'link';
      href = el.getAttribute('href') || '';
      let u = null;
      try { u = new URL(el.href); } catch { skip = 'unparseable href'; }
      if (u && !/^https?:$/.test(u.protocol)) skip = u.protocol.replace(':', '') + ' link, not followed';
      else if (u && u.origin !== origin) skip = 'link to another origin, not followed';
    } else if (tag === 'summary') kind = 'summary';
    else if (tag === 'select') { kind = 'field'; how = 'select'; }
    else if (tag === 'textarea') { kind = 'field'; how = 'type'; }
    else if (tag === 'input') {
      if (['button', 'submit', 'reset', 'image'].includes(type)) kind = 'button';
      else if (type === 'checkbox' || type === 'radio') kind = 'toggle';
      else if (type === 'range') { kind = 'field'; how = 'range'; }
      else if (type === 'hidden') continue;
      else if (type === 'file') { kind = 'field'; skip = 'file input, not filled'; }
      else if (['color', 'date', 'datetime-local', 'month', 'time', 'week'].includes(type)) { kind = 'field'; how = 'value'; }
      else { kind = 'field'; how = 'type'; }
    } else if (role === 'tab') kind = 'tab';
    else if (['switch', 'checkbox', 'radio'].includes(role) || el.hasAttribute('aria-pressed')) kind = 'toggle';
    const hint = [el.getAttribute('name'), el.id, el.getAttribute('autocomplete'), el.getAttribute('placeholder'), el.getAttribute('aria-label')].join(' ');
    out.actions.push({
      selector: __qaSel(el), kind, how, skip, href, tag, type,
      label: __qaLabel(el),
      nameLike: /name|nick|player|user/i.test(hint),
      checkNoop: how === 'click' && !(tag === 'input' && (type === 'checkbox' || type === 'radio')),
    });
  }
  const seenLinks = new Set();
  for (const a of document.querySelectorAll('a[href]')) {
    let u;
    try { u = new URL(a.href); } catch { continue; }
    if (!/^https?:$/.test(u.protocol) || u.origin !== origin) continue;
    const base = u.href.split('#')[0];
    if (base === here) {
      const raw = a.getAttribute('href');
      const id = (() => { try { return decodeURIComponent(u.hash.slice(1)); } catch { return u.hash.slice(1); } })();
      if (!id || id.toLowerCase() === 'top') continue;
      if (document.getElementById(id) || document.getElementsByName(id).length) continue;
      out.anchors.push({ selector: __qaSel(a), href: raw, label: __qaLabel(a) });
    } else if (!seenLinks.has(base)) {
      seenLinks.add(base);
      out.links.push(base);
    }
  }
  for (const img of document.querySelectorAll('img:not([alt])')) {
    out.imgs.push({ selector: __qaSel(img), src: img.getAttribute('src') || '' });
  }
  const W = document.documentElement.clientWidth;
  out.overflow = { sw: document.documentElement.scrollWidth, cw: W };
  const offenders = new Set();
  for (const el of document.body ? document.body.querySelectorAll('*') : []) {
    if (out.wide.length >= 10) break;
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) continue;
    if (r.left >= W || r.right <= 0) continue; // fully off-screen by design: the overflow check covers it
    if (r.right <= W + 1 && r.left >= -1) continue;
    if (!__qaVisible(el)) continue;
    let clipped = false, nested = false;
    for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
      if (offenders.has(p)) { nested = true; break; }
      if (getComputedStyle(p).overflowX !== 'visible') { clipped = true; break; }
    }
    if (clipped) continue;
    offenders.add(el);
    if (nested) continue;
    out.wide.push({ selector: __qaSel(el), width: Math.round(r.width), left: Math.round(r.left), right: Math.round(r.right), vw: W });
  }
  return out;
})()`;

const OBSERVE = `(() => { ${H}
  const q = { noisy: new Set(), muts: 0, armed: false };
  window[__qaSlot] = q;
  new MutationObserver((list) => {
    for (const m of list) {
      if (!q.armed) q.noisy.add(m.target);
      else if (!q.noisy.has(m.target)) q.muts++;
    }
  }).observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
})()`;

const prepare = (sel) => `(() => { ${H}
  const el = document.querySelector(${JSON.stringify(sel)});
  if (!el) return { found: false };
  el.scrollIntoView({ block: 'center', inline: 'center' });
  const r = el.getBoundingClientRect();
  const x = r.left + r.width / 2, y = r.top + r.height / 2;
  const hit = document.elementFromPoint(x, y);
  const hittable = !!hit && (hit === el || el.contains(hit) || (el.labels && [...el.labels].some((l) => l.contains(hit))));
  return { found: true, x, y, hittable, options: el.tagName === 'SELECT' ? [...el.options].map((o) => o.text) : null };
})()`;

const STATE = `(() => { ${H}
  const q = window[__qaSlot];
  return {
    fresh: !q, muts: q ? q.muts : 0, url: location.href, sx: Math.round(scrollX), sy: Math.round(scrollY),
    active: document.activeElement && document.activeElement !== document.body ? __qaSel(document.activeElement) : '',
    sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth,
  };
})()`;
const ARM = `(() => { const q = window[Symbol.for('qa-clicker')]; if (q) q.armed = true; return ${STATE}; })()`;

function prng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function hash(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** The fixed sample value for a form control: a short word, a number or a made-up name. */
export function sampleFor(action, seed) {
  const r = prng(seed ^ hash(action.selector));
  const pick = (list) => list[Math.floor(r() * list.length)];
  if (action.how === 'value') {
    return { color: '#3366cc', date: '2024-03-14', 'datetime-local': '2024-03-14T09:30', month: '2024-03', time: '09:30', week: '2024-W11' }[action.type] || '';
  }
  if (['number', 'tel'].includes(action.type)) return pick(NUMBERS);
  if (action.type === 'email') return 'sample@example.com';
  if (action.type === 'url') return 'https://example.com/';
  if (action.nameLike) return pick(NAMES);
  return pick(WORDS);
}

function describe(a, seed) {
  const label = a.label ? `"${a.label}"` : `\`${a.selector}\``;
  if (a.how === 'type' || a.how === 'value') return `Type "${sampleFor(a, seed)}" into ${a.kind === 'field' ? 'field' : a.kind} ${label}.`;
  if (a.how === 'select') return `Choose the second option in ${label}.`;
  if (a.how === 'range') return `Move slider ${label} to its midpoint.`;
  if (a.kind === 'link') return `Click link ${label} (href \`${a.href}\`).`;
  return `Click ${a.kind} ${label}.`;
}

const shortUrl = (url, origin) => (url.startsWith(origin + '/') ? url.slice(origin.length) : url);
const vpName = (vp) => `${vp.width}x${vp.height}`;

/** Runs the clicker and returns the report object. */
export async function runClicker(startUrl, opts = {}) {
  const o = { ...DEFAULTS, ...opts };
  const start = new URL(startUrl).href;
  const origin = new URL(start).origin;
  // Each viewport gets an equal share of the time still left when it starts, so a slow
  // mobile pass can't use up the desktop pass's time.
  const deadline = Date.now() + o.maxTime * 1000;
  let vpDeadline = deadline;
  const timeUp = () => Date.now() > vpDeadline;
  const coverage = [];
  const raw = [];
  const notes = [];
  const pagesVisited = [];
  const limits = { pages: false, clicks: false, time: false };
  let actionsRun = 0;

  const browser = await launch(o.bin || chromePath(), { procs: o.procs });
  const { send } = browser;
  let cur = null; // { ctxId, sid, frameId, loaded, navigated, popup, reqs, blocked, failedIds }
  let ctx = { page: start, viewport: '', steps: [], selector: '' };
  let ownPending = null;

  const record = (kind, message, extra = {}) => {
    raw.push({ kind, message, page: ctx.page, viewport: ctx.viewport, selector: extra.selector ?? ctx.selector, steps: [...ctx.steps], ...extra.more });
  };
  const note = (page, viewport, selector, label, reason) => notes.push({ page, viewport, selector, label, reason });

  browser.on((m) => {
    const p = m.params || {};
    if (m.method === 'Target.attachedToTarget') {
      const t = p.targetInfo;
      if (!p.waitingForDebugger) return;
      const popup = t.openerId || t.openerFrameId || !ownPending;
      if (t.type === 'page' && popup) {
        if (cur) cur.popup = true;
        note(ctx.page, ctx.viewport, ctx.selector, '', `opened a new window (${t.url || 'about:blank'}); closed before it loaded`);
        send('Target.closeTarget', { targetId: t.targetId }).catch(() => {});
      } else if (t.type === 'page' && ownPending) {
        const resolveOwn = ownPending;
        ownPending = null;
        resolveOwn(p.sessionId);
      } else {
        send('Runtime.runIfWaitingForDebugger', {}, p.sessionId).catch(() => {});
      }
      return;
    }
    if (!cur || m.sessionId !== cur.sid) return;
    switch (m.method) {
      case 'Page.loadEventFired': cur.loaded = true; break;
      case 'Page.frameNavigated': if (!p.frame.parentId) cur.navigated = true; break;
      case 'Page.navigatedWithinDocument': if (p.frameId === cur.frameId) cur.navigated = true; break;
      case 'Page.javascriptDialogOpening':
        send('Page.handleJavaScriptDialog', { accept: p.type === 'beforeunload' }, cur.sid).catch(() => {});
        break;
      case 'Runtime.exceptionThrown': {
        const d = p.exceptionDetails;
        const first = String(d.exception?.description || d.exception?.value || d.text || 'exception').split('\n')[0];
        const at = d.url ? ` (at ${shortUrl(d.url, origin)}:${d.lineNumber + 1}:${d.columnNumber + 1})` : '';
        record('exception', first + at);
        break;
      }
      case 'Runtime.consoleAPICalled': {
        if (!['error', 'warning', 'assert'].includes(p.type)) break;
        const text = (p.args || []).map((a) => (a.value !== undefined ? String(a.value) : a.description || a.type)).join(' ');
        record(p.type === 'warning' ? 'console-warning' : 'console-error', `console.${p.type === 'assert' ? 'assert' : p.type === 'warning' ? 'warn' : 'error'}: ${text.slice(0, 200)}`);
        break;
      }
      case 'Log.entryAdded': {
        const e = p.entry;
        if (e.source === 'network' || !['error', 'warning'].includes(e.level)) break;
        if (e.source === 'rendering' && /GL Driver Message/.test(e.text)) break; // the headless software GPU, not the site
        record(e.level === 'error' ? 'console-error' : 'console-warning', `${e.source}: ${String(e.text).slice(0, 200)}`);
        break;
      }
      case 'Network.requestWillBeSent':
        cur.reqs.set(p.requestId, { url: p.request.url, method: p.request.method });
        break;
      case 'Network.responseReceived': {
        const s = p.response.status;
        if (s >= 400 && !cur.failedIds.has(p.requestId)) {
          cur.failedIds.add(p.requestId);
          const r = cur.reqs.get(p.requestId) || { url: p.response.url, method: 'GET' };
          record('request', `${s} ${r.method} ${shortUrl(r.url, origin)}`);
        }
        break;
      }
      case 'Network.loadingFailed': {
        if (p.canceled || p.errorText === 'net::ERR_ABORTED' || cur.blocked.has(p.requestId) || cur.failedIds.has(p.requestId)) break;
        cur.failedIds.add(p.requestId);
        const r = cur.reqs.get(p.requestId) || { url: '?', method: 'GET' };
        if (r.url.startsWith('data:')) break;
        record('request', `${p.errorText}${p.blockedReason ? ` (${p.blockedReason})` : ''} ${r.method} ${shortUrl(r.url, origin)}`);
        break;
      }
      case 'Fetch.requestPaused': {
        let other = false;
        try { other = new URL(p.request.url).origin !== origin; } catch {}
        if (other && p.frameId === cur.frameId) {
          cur.blocked.add(p.networkId || p.requestId);
          if (cur) cur.navigated = true;
          note(ctx.page, ctx.viewport, ctx.selector, '', `tried to navigate to another origin (${p.request.url}); blocked`);
          send('Fetch.failRequest', { requestId: p.requestId, errorReason: 'BlockedByClient' }, cur.sid).catch(() => {});
        } else {
          send('Fetch.continueRequest', { requestId: p.requestId }, cur.sid).catch(() => {});
        }
        break;
      }
    }
  });

  const evalIn = async (expression) => {
    const res = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, cur.sid);
    if (res.exceptionDetails) throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text);
    return res.result?.value;
  };

  // A brand-new browser context per load: empty storage, cookies and cache, like a first visit.
  async function openFresh(url, vp) {
    if (cur) {
      const old = cur;
      cur = null;
      await send('Target.disposeBrowserContext', { browserContextId: old.ctxId }).catch(() => {});
    }
    const { browserContextId } = await send('Target.createBrowserContext', { disposeOnDetach: true });
    const own = new Promise((r) => { ownPending = r; });
    await send('Target.createTarget', { url: 'about:blank', browserContextId });
    const sid = await own;
    cur = { ctxId: browserContextId, sid, frameId: null, loaded: false, navigated: false, popup: false, reqs: new Map(), blocked: new Set(), failedIds: new Set() };
    await send('Browser.setDownloadBehavior', { behavior: 'deny', browserContextId }).catch(() => {});
    await Promise.all([
      send('Page.enable', {}, sid),
      send('Runtime.enable', {}, sid),
      send('Network.enable', {}, sid),
      send('Log.enable', {}, sid),
      send('Fetch.enable', { patterns: [{ urlPattern: '*', resourceType: 'Document', requestStage: 'Request' }] }, sid),
      send('Page.setInterceptFileChooserDialog', { enabled: true }, sid).catch(() => {}),
      send('Emulation.setDeviceMetricsOverride', { width: vp.width, height: vp.height, deviceScaleFactor: 1, mobile: vp.mobile }, sid),
    ]);
    await send('Runtime.runIfWaitingForDebugger', {}, sid);
    cur.frameId = (await send('Page.getFrameTree', {}, sid)).frameTree.frame.id;
    cur.loaded = false;
    const nav = await send('Page.navigate', { url }, sid, LOAD_TIMEOUT_MS).catch((e) => ({ errorText: e.message }));
    if (!nav.errorText) {
      const until = Date.now() + LOAD_TIMEOUT_MS;
      while (!cur.loaded && Date.now() < until) await sleep(25);
    }
    await sleep(LOAD_SETTLE_MS);
    return !nav.errorText;
  }

  async function namelessControls() {
    await send('DOM.getDocument', { depth: 0 }, cur.sid);
    const { nodes } = await send('Accessibility.getFullAXTree', {}, cur.sid);
    const out = [];
    for (const n of nodes) {
      const role = n.role?.value;
      if (n.ignored || !NAMED_ROLES.has(role) || !n.backendDOMNodeId) continue;
      if (String(n.name?.value ?? '').trim()) continue;
      try {
        const { object } = await send('DOM.resolveNode', { backendNodeId: n.backendDOMNodeId }, cur.sid);
        const r = await send('Runtime.callFunctionOn', {
          objectId: object.objectId,
          functionDeclaration: `function () { ${H} return __qaSel(this); }`,
          returnByValue: true,
        }, cur.sid);
        out.push({ role, selector: r.result.value });
      } catch {}
    }
    return out;
  }

  async function perform(a, prep) {
    const { sid } = cur;
    if (a.how === 'click') {
      if (prep.hittable) {
        const base = { x: prep.x, y: prep.y, button: 'left', clickCount: 1 };
        await send('Input.dispatchMouseEvent', { ...base, type: 'mouseMoved', button: 'none', clickCount: 0 }, sid);
        await send('Input.dispatchMouseEvent', { ...base, type: 'mousePressed' }, sid);
        await send('Input.dispatchMouseEvent', { ...base, type: 'mouseReleased' }, sid);
      } else {
        await evalIn(`document.querySelector(${JSON.stringify(a.selector)}).click()`);
      }
    } else if (a.how === 'type') {
      await evalIn(`(() => { const el = document.querySelector(${JSON.stringify(a.selector)}); el.focus(); if (el.select) el.select(); })()`);
      await send('Input.insertText', { text: sampleFor(a, o.seed) }, sid);
    } else {
      const expr = {
        select: `el.selectedIndex = el.options.length > 1 ? 1 : 0;`,
        range: `el.value = String((Number(el.min || 0) + Number(el.max || 100)) / 2);`,
        value: `el.value = ${JSON.stringify(sampleFor(a, o.seed))};`,
      }[a.how];
      await evalIn(`(() => { const el = document.querySelector(${JSON.stringify(a.selector)}); el.focus(); ${expr}
        el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    }
  }

  async function runAction(pageUrl, vp, a) {
    ctx = { page: pageUrl, viewport: vpName(vp), steps: [], selector: '' };
    await openFresh(pageUrl, vp);
    let prep, pre;
    try {
      await evalIn(OBSERVE);
      prep = await evalIn(prepare(a.selector));
    } catch { prep = null; }
    if (!prep || !prep.found) {
      note(pageUrl, ctx.viewport, a.selector, a.label, 'not found after a fresh load');
      return;
    }
    await sleep(BASELINE_MS);
    try { pre = await evalIn(ARM); } catch { pre = null; }
    ctx = { ...ctx, steps: [describe(a, o.seed)], selector: a.selector };
    cur.navigated = false;
    cur.popup = false;
    const before = raw.length;
    try { await perform(a, prep); } catch (e) {
      note(pageUrl, ctx.viewport, a.selector, a.label, `could not act on it: ${String(e.message).split('\n')[0]}`);
    }
    actionsRun++;
    await sleep(SETTLE_MS);
    let post = null;
    try { post = await evalIn(STATE); } catch {}
    const threw = raw.slice(before).some((r) => r.kind === 'exception');
    if (a.checkNoop && !threw && pre && post && !cur.navigated && !cur.popup && !post.fresh) {
      const changed = post.muts > 0 || post.url !== pre.url || post.sx !== pre.sx || post.sy !== pre.sy
        || (post.active !== pre.active && post.active !== a.selector);
      if (!changed) record('noop', `${a.kind} "${a.label || a.selector}" changed nothing: no DOM, URL, focus or scroll change`);
    }
    if (pre && post && !post.fresh && pre.sw <= pre.cw + 1 && post.sw > post.cw + 1) {
      record('overflow', `page is ${post.sw}px wide in a ${post.cw}px viewport`);
    }
  }

  async function pressKey(pageUrl, vp, key) {
    ctx = { page: pageUrl, viewport: vpName(vp), steps: [], selector: '' };
    await openFresh(pageUrl, vp);
    ctx = { ...ctx, steps: [`Press ${key}.`] };
    const code = { Enter: 13, Escape: 27 }[key];
    const ev = { key, code: key, windowsVirtualKeyCode: code, nativeVirtualKeyCode: code };
    await send('Input.dispatchKeyEvent', { type: 'keyDown', ...ev, ...(key === 'Enter' ? { text: '\r' } : {}) }, cur.sid);
    await send('Input.dispatchKeyEvent', { type: 'keyUp', ...ev }, cur.sid);
    actionsRun++;
    await sleep(SETTLE_MS);
  }

  try {
    await send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true });
    for (const [i, vp] of VIEWPORTS.entries()) {
      const now = Date.now();
      vpDeadline = now + Math.max(0, deadline - now) / (VIEWPORTS.length - i);
      let cut = false;
      const out = () => (cut = cut || timeUp());
      const actionsBefore = actionsRun;
      const queue = [start];
      const queued = new Set([start]);
      let pages = 0;
      while (queue.length && !out()) {
        if (pages >= o.maxPages) { limits.pages = true; break; }
        const pageUrl = queue.shift();
        pages++;
        if (!pagesVisited.includes(pageUrl)) pagesVisited.push(pageUrl);
        ctx = { page: pageUrl, viewport: vpName(vp), steps: [], selector: '' };
        await openFresh(pageUrl, vp);
        let scan;
        try { scan = await evalIn(SCAN); } catch (e) {
          note(pageUrl, ctx.viewport, '', '', `could not scan the page: ${String(e.message).split('\n')[0]}`);
          continue;
        }
        if (new URL(scan.url).origin !== origin) continue;
        for (const x of scan.anchors) record('anchor', `href="${x.href}" has no element with that id or name`, { selector: x.selector });
        for (const x of scan.imgs) record('alt', `<img src="${x.src}"> has no alt attribute`, { selector: x.selector });
        if (scan.overflow.sw > scan.overflow.cw + 1) record('overflow', `page is ${scan.overflow.sw}px wide in a ${scan.overflow.cw}px viewport`);
        for (const x of scan.wide) record('wide', `${x.width}px wide, spans ${x.left} to ${x.right}px in a ${x.vw}px viewport`, { selector: x.selector });
        for (const x of await namelessControls().catch(() => [])) record('name', `${x.role} has no accessible name`, { selector: x.selector });
        for (const link of scan.links) {
          if (queued.has(link) || ASSET_EXT.test(new URL(link).pathname)) continue;
          queued.add(link);
          queue.push(link);
        }
        const actions = [];
        for (const a of scan.actions) {
          if (a.skip) note(pageUrl, ctx.viewport, a.selector, a.label, a.skip);
          else actions.push(a);
        }
        if (actions.length > o.maxClicks) {
          limits.clicks = true;
          for (const a of actions.slice(o.maxClicks)) note(pageUrl, ctx.viewport, a.selector, a.label, `over the ${o.maxClicks}-click cap`);
        }
        for (const a of actions.slice(0, o.maxClicks)) {
          if (out()) break;
          await runAction(pageUrl, vp, a);
        }
        for (const key of ['Enter', 'Escape']) {
          if (out()) break;
          await pressKey(pageUrl, vp, key);
        }
      }
      if (cut) limits.time = true;
      coverage.push({ viewport: vpName(vp), pages, actions: actionsRun - actionsBefore, complete: !cut });
    }
  } finally {
    await browser.close();
  }
  return buildReport({ start, origin, seed: o.seed, limits: { maxPages: o.maxPages, maxClicks: o.maxClicks, maxTime: o.maxTime, hit: limits }, pagesVisited, actionsRun, coverage, raw, notes });
}

/** Merges identical findings across viewports and sorts everything into a fixed order. */
export function buildReport({ start, origin, seed, limits, pagesVisited, actionsRun, coverage = [], raw, notes }) {
  const pageIdx = (p) => { const i = pagesVisited.indexOf(p); return i < 0 ? 1e6 : i; };
  const vpIdx = (v) => VIEWPORTS.findIndex((x) => vpName(x) === v);
  const kindIdx = (k) => CHECKS.findIndex((c) => c.kind === k);
  const merged = new Map();
  for (const r of raw) {
    const key = [r.kind, r.page, r.selector, r.message, r.steps.join('|')].join('\u0000');
    if (!merged.has(key)) merged.set(key, { ...r, viewports: [] });
    const m = merged.get(key);
    if (!m.viewports.includes(r.viewport)) m.viewports.push(r.viewport);
  }
  const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  const findings = [...merged.values()].map((m) => {
    m.viewports.sort((a, b) => vpIdx(a) - vpIdx(b));
    return {
      kind: m.kind,
      title: CHECK[m.kind].title,
      severity: CHECK[m.kind].severity,
      page: shortUrl(m.page, origin),
      viewports: m.viewports,
      selector: m.selector,
      message: m.message,
      steps: [`Open ${m.page} in a fresh browser profile at ${m.viewports.join(' or ')}.`, ...m.steps],
    };
  }).sort((a, b) => kindIdx(a.kind) - kindIdx(b.kind) || pageIdx(origin + a.page) - pageIdx(origin + b.page)
    || cmp(a.selector, b.selector) || cmp(a.message, b.message) || cmp(a.steps.join(), b.steps.join()));
  const noteMap = new Map();
  for (const n of notes) {
    const key = [n.page, n.selector, n.reason].join('\u0000');
    if (!noteMap.has(key)) noteMap.set(key, { ...n, page: n.page ? shortUrl(n.page, origin) : '', viewports: [] });
    if (n.viewport && !noteMap.get(key).viewports.includes(n.viewport)) noteMap.get(key).viewports.push(n.viewport);
  }
  const skipped = [...noteMap.values()].map(({ viewport, ...n }) => n)
    .sort((a, b) => pageIdx(origin + a.page) - pageIdx(origin + b.page) || cmp(a.selector, b.selector) || cmp(a.reason, b.reason));
  const summary = CHECKS.map((c) => ({ kind: c.kind, title: c.title, severity: c.severity, count: findings.filter((f) => f.kind === c.kind).length }));
  const failing = findings.some((f) => f.kind === 'exception' || f.kind === 'request');
  return {
    target: start,
    seed,
    viewports: VIEWPORTS.map(vpName),
    limits,
    pages: pagesVisited.map((p) => shortUrl(p, origin)),
    actionsRun,
    coverage,
    summary,
    findings,
    skipped,
    exitCode: failing ? 1 : 0,
  };
}

export function toMarkdown(rep) {
  const esc = (s) => String(s).replace(/\|/g, '\\|');
  const L = [];
  L.push('# QA clicker report', '');
  L.push(`Target: ${rep.target}  `);
  L.push(`Viewports: ${rep.viewports.join(', ')} · Pages: ${rep.pages.length} · Actions run: ${rep.actionsRun} · Seed: ${rep.seed}  `);
  const hit = Object.entries(rep.limits.hit).filter(([, v]) => v).map(([k]) => k);
  L.push(`Caps: ${rep.limits.maxPages} pages, ${rep.limits.maxClicks} clicks per page, ${rep.limits.maxTime}s${hit.length ? ` (reached: ${hit.join(', ')})` : ''}  `);
  L.push(`Result: ${rep.exitCode ? 'FAIL (uncaught exceptions or failed requests)' : 'PASS (no uncaught exceptions or failed requests)'}`, '');
  if (rep.coverage.some((c) => !c.complete)) {
    L.push('| Viewport | Pages | Actions | Status |', '| --- | ---: | ---: | --- |');
    for (const c of rep.coverage) {
      const status = c.complete ? 'complete' : c.pages ? 'stopped at its share of the time cap' : 'not run: no time left';
      L.push(`| ${c.viewport} | ${c.pages} | ${c.actions} | ${status} |`);
    }
    L.push('');
  }
  L.push('| Check | Severity | Findings |', '| --- | --- | ---: |');
  for (const s of rep.summary) L.push(`| ${s.title} | ${s.severity} | ${s.count} |`);
  L.push('', '## Findings', '');
  if (!rep.findings.length) L.push('None.', '');
  rep.findings.forEach((f, i) => {
    L.push(`### ${i + 1}. ${f.title} (${f.severity})`, '');
    L.push(`${esc(f.message)}`, '');
    L.push(`- Page: \`${f.page}\``);
    L.push(`- Viewport: ${f.viewports.join(', ')}`);
    L.push(`- Element: ${f.selector ? `\`${f.selector}\`` : '(page)'}`);
    L.push('- Steps to reproduce:');
    f.steps.forEach((s, j) => L.push(`  ${j + 1}. ${s}`));
    L.push('');
  });
  L.push('## Pages visited', '');
  for (const p of rep.pages) L.push(`- \`${p}\``);
  L.push('');
  if (rep.skipped.length) {
    L.push('## Not clicked or blocked', '', '| Page | Element | Viewport | Why |', '| --- | --- | --- | --- |');
    for (const n of rep.skipped) {
      const el = n.selector ? `\`${esc(n.selector)}\`${n.label ? ` "${esc(n.label)}"` : ''}` : '';
      L.push(`| ${n.page ? `\`${n.page}\`` : ''} | ${el} | ${n.viewports.join(', ')} | ${esc(n.reason)} |`);
    }
    L.push('');
  }
  return L.join('\n');
}

function parseArgs(argv) {
  const opts = {};
  let url = null;
  let out = 'qa-report.md';
  const num = (v, flag) => {
    const n = Number(v);
    if (!Number.isFinite(n) || n <= 0) throw new Error(`${flag} needs a positive number`);
    return n;
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--max-pages') opts.maxPages = num(argv[++i], a);
    else if (a === '--max-clicks') opts.maxClicks = num(argv[++i], a);
    else if (a === '--max-time') opts.maxTime = num(argv[++i], a);
    else if (a === '--seed') opts.seed = num(argv[++i], a);
    else if (a === '--out') out = argv[++i];
    else if (a.startsWith('--')) throw new Error(`Unknown option ${a}`);
    else if (!url) url = a;
    else throw new Error(`Unexpected argument ${a}`);
  }
  if (!url) throw new Error('usage: node qa/clicker.mjs <url> [--max-pages N] [--max-clicks N] [--max-time S] [--seed N] [--out report.md]');
  const u = new URL(url);
  if (!/^https?:$/.test(u.protocol)) throw new Error('The URL must be http or https');
  return { url: u.href, opts, out };
}

async function main() {
  let args;
  try { args = parseArgs(process.argv.slice(2)); } catch (e) { console.error(e.message); process.exit(2); }
  const procs = [];
  killOnExit(procs);
  const rep = await runClicker(args.url, { ...args.opts, procs });
  const jsonOut = args.out.replace(/\.md$/i, '') + '.json';
  writeFileSync(resolve(args.out), toMarkdown(rep) + '\n');
  writeFileSync(resolve(jsonOut), JSON.stringify(rep, null, 2) + '\n');
  const total = rep.findings.length;
  console.log(`${total} finding${total === 1 ? '' : 's'} on ${rep.pages.length} page(s), ${rep.actionsRun} actions. Report: ${args.out}, ${jsonOut}`);
  process.exit(rep.exitCode);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => { console.error(e.stack || e.message); process.exit(2); });
}
