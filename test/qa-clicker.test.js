import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import http from 'node:http';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromePath, killOnExit } from './helpers/chrome.js';
import { CHECKS, runClicker, toMarkdown } from '../qa/clicker.mjs';

const SITE = fileURLToPath(new URL('./fixtures/qa-site/', import.meta.url));
const TYPES = { '.html': 'text/html; charset=utf-8', '.svg': 'image/svg+xml' };
const procs = [];
killOnExit(procs);

function browserOrSkip(t) {
  try { return chromePath(); } catch (err) {
    if (/Set CR_CHROME/.test(err.message)) { t.skip(err.message); return null; }
    throw err;
  }
}

async function serveFixture() {
  const hits = [];
  const server = http.createServer((req, res) => {
    const { pathname } = new URL(req.url, 'http://127.0.0.1');
    hits.push(pathname);
    if (pathname === '/api/boom') { res.writeHead(500); return res.end('boom'); }
    if (pathname === '/net-error') return req.socket.destroy();
    const full = join(SITE, pathname === '/' ? 'clean.html' : pathname);
    if (!full.startsWith(SITE) || !existsSync(full)) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'content-type': TYPES[extname(full)] || 'application/octet-stream' });
    return res.end(readFileSync(full));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { server, hits, base: `http://127.0.0.1:${server.address().port}` };
}

const find = (rep, kind, pred = () => true) => rep.findings.filter((f) => f.kind === kind && pred(f));

test('QA clicker reports one deliberate bug of each kind, follows only same-origin links, and is deterministic', async (t) => {
  const bin = browserOrSkip(t);
  if (!bin) return;
  const { server, hits, base } = await serveFixture();
  try {
    const rep = await runClicker(`${base}/buggy.html`, { bin, procs });
    const md = toMarkdown(rep);
    const onBuggy = (selector) => (f) => f.page === '/buggy.html' && (selector === undefined || f.selector === selector);

    assert.ok(find(rep, 'exception', (f) => onBuggy('#break')(f) && /fixture uncaught exception/.test(f.message)).length, md);
    const ex = find(rep, 'exception', onBuggy('#break'))[0];
    assert.deepEqual(ex.viewports, ['390x844', '1280x800']);
    assert.match(ex.steps.at(-1), /Click button "Break"/);
    assert.ok(find(rep, 'request', (f) => /^404 GET \/missing\.png$/.test(f.message)).length, md);
    assert.ok(find(rep, 'request', (f) => /^500 GET \/api\/boom$/.test(f.message)).length, md);
    assert.ok(find(rep, 'request', (f) => /^net::\S+ GET \/net-error$/.test(f.message)).length, md);
    assert.ok(find(rep, 'console-error', (f) => /fixture console error/.test(f.message)).length, md);
    assert.ok(find(rep, 'console-warning', (f) => /fixture console warning/.test(f.message)).length, md);
    assert.ok(find(rep, 'anchor', onBuggy('#broken-anchor')).length, md);
    assert.ok(find(rep, 'overflow', onBuggy()).length, md);
    assert.ok(find(rep, 'wide', onBuggy('#too-wide')).length, md);
    assert.ok(find(rep, 'name', onBuggy('#noname')).length, md);
    assert.ok(find(rep, 'alt', onBuggy('#no-alt')).length, md);
    assert.ok(find(rep, 'noop', onBuggy('#dead')).length, md);
    // Every check found something, and nothing was blamed on the clean page.
    for (const c of CHECKS) assert.ok(rep.summary.find((s) => s.kind === c.kind).count > 0, `no ${c.kind} finding\n${md}`);
    assert.deepEqual(rep.findings.filter((f) => f.page === '/clean.html'), [], md);
    // Buttons with an effect are not reported as doing nothing.
    assert.equal(find(rep, 'noop', (f) => f.selector === '#noname' || f.selector === '#break').length, 0, md);

    assert.deepEqual(rep.pages, ['/buggy.html', '/clean.html']);
    assert.ok(rep.skipped.some((n) => n.selector === '#elsewhere' && /another origin/.test(n.reason)), md);
    assert.equal(rep.exitCode, 1);
    assert.match(md, /^# QA clicker report/);
    assert.match(md, /\| Uncaught exception \| high \| \d+ \|/);

    // Same input, same report.
    const again = await runClicker(`${base}/buggy.html`, { bin, procs });
    assert.deepEqual(again, rep);
    assert.ok(hits.length > 0);
  } finally {
    server.close();
  }
});

test('QA clicker splits the time cap so the desktop pass still runs when the mobile pass is cut short', async (t) => {
  const bin = browserOrSkip(t);
  if (!bin) return;
  const { server, base } = await serveFixture();
  try {
    // About 1 s per action: 4 s is too little for the clean page's 12 actions at both sizes.
    const rep = await runClicker(`${base}/clean.html`, { bin, procs, maxTime: 4 });
    const md = toMarkdown(rep);
    assert.deepEqual(rep.coverage.map((c) => c.viewport), ['390x844', '1280x800'], md);
    for (const c of rep.coverage) {
      assert.ok(c.pages >= 1 && c.actions >= 1, `${c.viewport} got no time: ${JSON.stringify(rep.coverage)}`);
      assert.equal(c.complete, false, `${c.viewport} should have been cut short`);
    }
    assert.equal(rep.limits.hit.time, true);
    assert.match(md, /\| 1280x800 \| \d+ \| \d+ \| stopped at its share of the time cap \|/);
  } finally {
    server.close();
  }
});

test('QA clicker finds nothing on a clean page', async (t) => {
  const bin = browserOrSkip(t);
  if (!bin) return;
  const { server, base } = await serveFixture();
  try {
    const rep = await runClicker(`${base}/clean.html`, { bin, procs });
    assert.deepEqual(rep.findings, [], toMarkdown(rep));
    assert.deepEqual(rep.pages, ['/clean.html']);
    assert.ok(rep.actionsRun >= 8, `expected clicks and fills at both viewports, got ${rep.actionsRun}`);
    assert.equal(rep.exitCode, 0);
  } finally {
    server.close();
  }
});
