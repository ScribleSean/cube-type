// The replay theatre in a real browser (a Chrome for Testing headless shell, via CR_CHROME).
// Without one these tests say SKIPPED; they never pass silently.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chromePath } from './helpers/chrome.js';
import { serveRoot, launchBrowser, sleep } from './support/cdp.js';
import { sampleTrace } from './support/sample-solve.js';
import * as Cube from '../src/cube.js';
import { encode, decode, toHash, timeline, inverse } from '../src/replay.js';

function browserOrSkip(t) {
  try { return chromePath(); } catch (err) {
    if (!/Set CR_CHROME/.test(err.message)) throw err;
    console.log(`SKIPPED: ${t.name} (${err.message})`);
    t.skip(err.message);
    return null;
  }
}

const profile = (settings = {}) => `localStorage.setItem('cubetype:profiles', JSON.stringify({ version: 1, active: 'p', profiles: { p: { name: 'sample', created: 1, onboarded: true, settings: ${JSON.stringify({ sound: false, ...settings })}, records: [] } } }))`;
const storage = `JSON.stringify(Object.fromEntries(Object.keys(localStorage).sort().map((k) => [k, localStorage.getItem(k)])))`;
const theatre = `document.getElementById('theatre')`;
const theatreOpen = `!!${theatre} && !${theatre}.hidden`;
const view = `(() => { const t = ${theatre}, q = (s) => t.querySelector(s); return {
  open: !t.hidden, failed: t.classList.contains('th-failed'), playing: t.classList.contains('th-playing'), ended: t.classList.contains('th-ended'),
  beat: t.classList.contains('th-beat'), time: q('.th-time').textContent, meta: q('.th-meta').textContent,
  verdict: q('.th-verdict').textContent.trim(), ok: q('.th-verdict').classList.contains('th-ok'),
  ticks: t.querySelectorAll('.th-tick').length, lit: t.querySelectorAll('.th-tick.on').length,
  bands: [...t.querySelectorAll('.th-band')].map((b) => b.title), stageInside: t.contains(document.getElementById('stage')),
  speed: q('[data-speed][aria-pressed="true"]')?.dataset.speed, now: q('.th-now')?.textContent || '', past: t.querySelectorAll('.th-past .th-chip').length,
  why: q('.th-error-why').textContent,
}; })()`;
const trackBox = `(() => { const r = ${theatre}.querySelector('.th-track').getBoundingClientRect(); return { x: r.left, w: r.width, y: r.top + r.height / 2 }; })()`;
const outside = (requests, base) => requests.filter((u) => !u.startsWith(base + '/') && !/^(data|blob|about):/.test(u));
const FONT_HOSTS = /^https:\/\/fonts\.(googleapis|gstatic)\.com\//; // The page's existing font stylesheet; not part of this feature.

// Types a whole sprint the way a player would: board words while the board is up, then the word stream.
async function playSprint(browser, solution) {
  const { frame } = await browser.evalJs('cubeType.check()');
  for (const move of solution) {
    const before = await browser.evalJs('cubeType.check()');
    if (before.stream) break; // The last layer is typed from the stream below.
    const word = before.words[Cube.toPlayer(move, frame)];
    assert.ok(word, `no board word for ${move}`);
    await browser.evalJs(`cubeType.type(${JSON.stringify(word)})`);
    if ((await browser.evalJs('cubeType.check().turns')) === before.turns) await browser.evalJs(`cubeType.type(' ')`); // a longer word shares the prefix
    assert.equal(await browser.evalJs('cubeType.check().turns'), before.turns + 1, `"${word}" did not turn ${move}`);
    await sleep(70);
  }
  for (let guard = 0; guard < 200; guard++) {
    if (await browser.evalJs(`!document.getElementById('results').hidden`)) return;
    const word = await browser.evalJs(`(() => { const cur = [...document.querySelectorAll('#line .sw')].find((n) => !n.classList.contains('done')); return cur ? cur.querySelector('.word').textContent : null; })()`);
    if (word) await browser.evalJs(`cubeType.type(${JSON.stringify(word === '⏎' ? ' ' : word + ' ')})`); // space moves on to the next word
    await sleep(60);
  }
  throw new Error('the scripted sprint never reached the results screen');
}

test('play a sprint, watch its replay from the results screen, scrub to the end and see it verified', async (t) => {
  const bin = browserOrSkip(t);
  if (!bin) return;
  const { server, base } = await serveRoot();
  const browser = await launchBrowser(bin);
  try {
    await browser.setViewport(1280, 800);
    await browser.goto(`${base}/favicon.svg`);
    await browser.evalJs(profile());
    await browser.goto(`${base}/`);
    await browser.waitFor('window.cubeType && window.cubeReplay');

    // Two cross turns, a pair, then whatever the last-layer planner asks for: all four stages.
    const opening = Cube.split("B' L U R U' R'");
    const lastLayer = Cube.split("R U R' U R U2 R' R U R' U' R' F R2 U' R' U' R U R' F'");
    const scramble = [...opening, ...lastLayer].reverse().map(inverse);
    await browser.evalJs(`cubeType.load(${JSON.stringify(scramble.join(' '))})`);
    await playSprint(browser, opening);
    await browser.waitFor(`!document.getElementById('results').hidden`);

    const results = await browser.evalJs(`({
      buttons: document.querySelectorAll('#results [data-act="replay"]').length,
      label: document.querySelector('#results [data-act="replay"]').textContent,
      time: document.querySelector('#results .stat .v').textContent,
      turns: cubeType.check().turns,
      records: JSON.parse(localStorage.getItem('cubetype:profiles')).profiles.p.records.length,
      stored: JSON.parse(localStorage.getItem('cubetype:replay')),
    })`);
    assert.equal(results.buttons, 1, 'the results screen gets one watch replay button');
    assert.equal(results.label, 'watch replay');
    assert.equal(results.records, 1);
    const stored = decode(results.stored);
    assert.equal(stored.ok, true, 'the stored trace is a valid link payload');
    assert.deepEqual(stored.trace.scramble, scramble);
    assert.equal(stored.trace.moves.length, results.turns);
    assert.ok(stored.trace.words.filter(Boolean).length >= results.turns - 6, 'the typed words were recorded');
    const tl = timeline(stored.trace);
    assert.equal(tl.solved, true);

    await browser.evalJs(`document.querySelector('#results [data-act="replay"]').click()`);
    await browser.waitFor(theatreOpen);
    let v = await browser.evalJs(view);
    assert.equal(v.stageInside, true, 'the replay runs on the real scene');
    assert.equal(v.ticks, results.turns, 'one tick per move');
    assert.deepEqual(v.bands, ['cross', 'f2l', 'oll', 'pll']);
    assert.equal(v.ok, false, 'not verified before the end');
    assert.equal(v.verdict, '');
    assert.equal(v.speed, '1');
    assert.equal(await browser.evalJs(`document.activeElement === ${theatre}`), true);

    // It plays by itself, and a stage change is a held beat.
    await browser.waitFor(`${theatre}.classList.contains('th-playing') && ${theatre}.querySelectorAll('.th-tick.on').length >= 1`);
    await browser.waitFor(`${theatre}.classList.contains('th-beat')`, 15000);
    const card = await browser.evalJs(`${theatre}.querySelector('.th-card-big').textContent + ' / ' + ${theatre}.querySelector('.th-card-small').textContent`);
    assert.match(card, /^(f2l|oll|pll) \/ (cross|f2l|oll) in \d+\.\d\d$/);
    const held = await browser.evalJs(`${theatre}.querySelector('.th-time').textContent`);
    await sleep(120);
    assert.equal(await browser.evalJs(`${theatre}.querySelector('.th-time').textContent`), held, 'the clock holds during the beat');

    // Space pauses, the arrows step, Home goes back to the scramble.
    await browser.key(' ', { code: 'Space' });
    await browser.waitFor(`!${theatre}.classList.contains('th-playing')`);
    await browser.key('Home');
    await browser.waitFor(`${theatre}.querySelectorAll('.th-tick.on').length === 0`);
    v = await browser.evalJs(view);
    assert.equal(v.lit, 0);
    assert.equal(v.time, '0.00');
    assert.ok((await browser.evalJs('cubeType.check().mismatches')) > 0, 'the cube on screen is back at the scramble');
    await browser.key('ArrowRight');
    await browser.key('ArrowRight');
    await browser.key('ArrowLeft');
    await browser.waitFor(`/move 1 of/.test(${theatre}.querySelector('.th-meta').textContent)`);
    v = await browser.evalJs(view);
    assert.equal(v.lit, 1);
    assert.match(v.meta, /move 1 of/);
    assert.equal(v.time, (stored.trace.times[0] / 1000).toFixed(2));
    assert.equal(v.past, 1, 'the typed word is on a chip');
    assert.equal(await browser.evalJs(`${theatre}.querySelector('.th-past .th-word').textContent`), stored.trace.words[0]);
    assert.equal(await browser.evalJs('cubeType.check().turns'), results.turns, 'keys in the theatre do not reach the game');
    await browser.key('ArrowRight', { shift: true });
    await browser.waitFor(`/move 2 of/.test(${theatre}.querySelector('.th-meta').textContent)`).catch(() => {});
    assert.equal((await browser.evalJs(view)).lit, 2, 'shift + arrow jumps to the next stage');
    await browser.evalJs(`${theatre}.querySelector('[data-speed="0.5"]').click()`);
    assert.equal((await browser.evalJs(view)).speed, '0.5');
    // Space on a focused button presses that button; it is not the play shortcut there.
    await browser.evalJs(`${theatre}.querySelector('[data-speed="2"]').focus()`);
    await browser.key(' ', { code: 'Space' });
    await browser.waitFor(`${theatre}.querySelector('[data-speed="2"]').getAttribute('aria-pressed') === 'true'`, 2000)
      .catch(() => assert.fail('space on the focused 2x button did not press it'));
    await sleep(150);
    assert.equal((await browser.evalJs(view)).playing, false, 'space on a button also started playback');
    await browser.evalJs(`${theatre}.focus()`);
    await browser.key(' ', { code: 'Space' });
    await browser.waitFor(`${theatre}.classList.contains('th-playing')`, 2000).catch(() => assert.fail('space away from a button did not play'));
    await browser.key(' ', { code: 'Space' });
    await browser.waitFor(`!${theatre}.classList.contains('th-playing')`);
    await browser.evalJs(`${theatre}.querySelector('[data-speed="0.5"]').click()`);

    // Drag the timeline to its end.
    const box = await browser.evalJs(trackBox);
    await browser.drag(box.x + box.w * 0.2, box.x + box.w + 20, box.y);
    await browser.waitFor(`${theatre}.classList.contains('th-ended')`);
    v = await browser.evalJs(view);
    assert.equal(v.ok, true);
    assert.equal(v.verdict, 'verified solved in your browser');
    assert.equal(v.lit, v.ticks);
    assert.equal(v.time, (tl.time / 1000).toFixed(2));
    assert.ok(Math.abs(Number(v.time) - Number(results.time)) <= 0.011, `replay ${v.time} vs results ${results.time}`);
    assert.equal(await browser.evalJs('cubeType.check().mismatches'), 0, 'the cube on screen is the solved cube');
    // Dragging back un-verifies it: the mark belongs to the end.
    await browser.drag(box.x + box.w - 2, box.x + box.w * 0.5, box.y);
    await browser.waitFor(`!${theatre}.classList.contains('th-ended')`);
    v = await browser.evalJs(view);
    assert.equal(v.ok, false);
    assert.ok(v.lit > 0 && v.lit < v.ticks);

    // Copy the link (the click is the only thing that writes the clipboard).
    const wantLink = `${base}/${toHash(results.stored)}`;
    assert.ok(wantLink.length < 2000);
    await browser.allowClipboard(base);
    await browser.evalJs(`${theatre}.querySelector('[data-th="copy"]').click()`);
    await browser.waitFor(`${theatre}.querySelector('.th-saying .th-said')?.textContent === 'link copied'`);
    const copied = await browser.evalJs(`navigator.clipboard.readText().catch(() => null)`);
    if (copied === null) console.log('note: this browser would not read the clipboard back; the link text is checked through the fallback below');
    else assert.equal(copied, wantLink);
    // Where the clipboard is refused, the link is shown, selected, to copy by hand.
    await browser.evalJs(`navigator.clipboard.writeText = () => Promise.reject(new Error('refused'))`);
    await browser.evalJs(`${theatre}.querySelector('[data-th="copy"]').click()`);
    await browser.waitFor(`!${theatre}.querySelector('.th-link').hidden`);
    assert.equal(await browser.evalJs(`${theatre}.querySelector('.th-link').value`), wantLink);
    assert.equal(await browser.evalJs(`getSelection().toString() || ${theatre}.querySelector('.th-link').value.slice(${theatre}.querySelector('.th-link').selectionStart, ${theatre}.querySelector('.th-link').selectionEnd)`), wantLink);

    // Esc closes it and gives the cube back; the results screen is still there and nothing new was saved.
    await browser.key('Escape');
    await browser.waitFor(`${theatre}.hidden`);
    const after = await browser.evalJs(`({
      stageHome: document.getElementById('arena').contains(document.getElementById('stage')),
      results: !document.getElementById('results').hidden,
      records: JSON.parse(localStorage.getItem('cubetype:profiles')).profiles.p.records.length,
      mismatches: cubeType.check().mismatches, mirror: !document.getElementById('mirror').hidden,
      keys: Object.keys(localStorage).sort(),
    })`);
    assert.deepEqual(after, { stageHome: true, results: true, records: 1, mismatches: 0, mirror: true, keys: ['cubetype:profiles', 'cubetype:replay'] });
    assert.deepEqual(outside(browser.requests, base).filter((u) => !FONT_HOSTS.test(u)), []);
    assert.deepEqual(browser.errors, []);
  } finally {
    await browser.close();
    server.close();
  }
});

test('a #replay= link opens the theatre in a fresh profile, saves nothing and asks for nothing outside its origin', async (t) => {
  const bin = browserOrSkip(t);
  if (!bin) return;
  const { server, base } = await serveRoot();
  const trace = sampleTrace();
  const link = `${base}/${toHash(encode(trace))}`;

  // First what a plain first visit leaves behind, in its own fresh profile.
  let plain = await launchBrowser(bin);
  let firstVisit;
  try {
    await plain.goto(`${base}/`);
    await plain.waitFor('window.cubeType && window.cubeReplay');
    firstVisit = JSON.parse(await plain.evalJs(storage));
  } finally { await plain.close(); }

  const browser = await launchBrowser(bin);
  try {
    await browser.setViewport(1280, 800);
    await browser.goto(link);
    await browser.waitFor(theatreOpen);
    await sleep(500); // let the page's own late requests (icons) finish before the count starts
    const requestsAtOpen = browser.requests.length;
    let v = await browser.evalJs(view);
    assert.equal(v.failed, false);
    assert.equal(v.ticks, trace.moves.length);
    assert.deepEqual(v.bands, ['cross', 'f2l', 'oll', 'pll']);
    assert.equal(await browser.evalJs('location.hash'), toHash(encode(trace)), 'the link stays in the address bar while it plays');

    // Watch the whole thing, fast, with every stage beat.
    await browser.evalJs(`${theatre}.querySelector('[data-speed="4"]').click()`);
    let beats = 0, wasBeat = false;
    for (let i = 0; i < 600 && !(v = await browser.evalJs(view)).ended; i++) {
      if (v.beat && !wasBeat) beats++;
      wasBeat = v.beat;
      await sleep(30);
    }
    assert.equal(v.ended, true, 'the replay played to its end');
    assert.equal(beats, 3, 'one beat for each new stage: f2l, oll, pll');
    assert.equal(v.verdict, 'verified solved in your browser');
    assert.equal(v.time, (timeline(trace).time / 1000).toFixed(2));
    await sleep(300);

    // No request outside the page's own origin during the replay; in fact none at all.
    const during = browser.requests.slice(requestsAtOpen);
    assert.deepEqual(outside(during, base), [], 'a request left the origin during the replay');
    assert.deepEqual(during, [], 'the replay made a request');
    // Over the whole page load, the only outside requests are the font stylesheet index.html has always had.
    assert.deepEqual(outside(browser.requests, base).filter((u) => !FONT_HOSTS.test(u)), []);

    await browser.key('Escape');
    await browser.waitFor(`${theatre}.hidden`);
    assert.equal(await browser.evalJs('location.hash'), '', 'closing takes the replay out of the address bar');
    const saved = JSON.parse(await browser.evalJs(storage));
    assert.deepEqual(Object.keys(saved), Object.keys(firstVisit), 'the same keys as a plain first visit');
    assert.equal(saved['cubetype:replay'], undefined, 'watching a link does not become your last replay');
    const state = JSON.parse(saved['cubetype:profiles']);
    for (const p of Object.values(state.profiles)) assert.deepEqual(p.records, [], 'no stats, no history');
    // Everything but the random profile id and the creation time.
    const strip = (s) => JSON.stringify(Object.values(JSON.parse(s['cubetype:profiles']).profiles).map((p) => ({ ...p, id: 0, created: 0 })));
    assert.equal(strip(saved), strip(firstVisit), 'the profile is exactly what a plain first visit creates');
    // The game underneath is a normal new game, with its cube back.
    const game = await browser.evalJs(`({ home: document.getElementById('arena').contains(document.getElementById('stage')), mismatches: cubeType.check().mismatches, turns: cubeType.check().turns })`);
    assert.deepEqual(game, { home: true, mismatches: 0, turns: 0 });

    // The same in a profile with history: byte for byte unchanged.
    await browser.evalJs(`localStorage.setItem('cubetype:profiles', JSON.stringify({ version: 1, active: 'p', profiles: { p: { name: 'sample', created: 1, onboarded: true, settings: { sound: false },
      records: [{ mode: 'sprint', time: 31.5, wpm: 52, acc: 0.97, finesse: 0.9, faults: 2, turns: 61, at: 1000 }] } } }))`);
    await browser.goto(`${base}/`);
    await browser.waitFor('window.cubeType && window.cubeReplay');
    const before = await browser.evalJs(storage);
    await browser.evalJs(`location.hash = ${JSON.stringify(toHash(encode(trace)))}`); // a link pasted into an open tab
    await browser.waitFor(theatreOpen);
    await browser.key('End');
    await browser.waitFor(`${theatre}.classList.contains('th-ended')`);
    assert.equal((await browser.evalJs(view)).ok, true);
    await browser.evalJs(`${theatre}.querySelector('[data-th="close"]').click()`);
    await browser.waitFor(`${theatre}.hidden`);
    assert.equal(await browser.evalJs(storage), before, 'stats and history are unchanged');
    assert.deepEqual(browser.errors, []);
  } finally {
    await browser.close();
    server.close();
  }
});

test('a corrupted or unsolved replay link says so plainly', async (t) => {
  const bin = browserOrSkip(t);
  if (!bin) return;
  const { server, base } = await serveRoot();
  const browser = await launchBrowser(bin);
  try {
    await browser.setViewport(390, 844);
    await browser.goto(`${base}/favicon.svg`);
    await browser.evalJs(profile());
    await browser.goto(`${base}/`); // The game tidies a saved profile when it loads; compare from after that.
    await browser.waitFor('window.cubeType && window.cubeReplay');
    const before = await browser.evalJs(storage);
    const good = encode(sampleTrace());
    const cases = [good.slice(0, -9), good.replace('v1.', 'v7.'), good + '$', 'v1.', 'nonsense', '<img src=x onerror=alert(1)>'];
    for (const payload of cases) {
      await browser.goto('about:blank');
      await browser.goto(`${base}/#replay=${payload}`);
      await browser.waitFor(theatreOpen);
      const v = await browser.evalJs(view);
      const want = decode(await browser.evalJs('location.hash')).error;
      assert.equal(v.failed, true, payload);
      assert.equal(v.why, want, 'the reason shown is the parser\'s own');
      assert.ok(want.length > 10);
      assert.equal(v.stageInside, false, 'a bad link never borrows the cube');
      const shown = await browser.evalJs(`(() => { const r = ${theatre}.querySelector('.th-error-why').getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.left >= 0 && r.right <= innerWidth && ${theatre}.querySelectorAll('img').length === 0; })()`);
      assert.equal(shown, true, 'the error is on screen and nothing from the link became markup');
      await browser.key('Escape');
      await browser.waitFor(`${theatre}.hidden`);
      assert.equal(await browser.evalJs(storage), before);
      assert.equal(await browser.evalJs('cubeType.check().turns'), 0);
    }

    // One move altered: it plays, and it is not called solved.
    const trace = sampleTrace();
    const altered = { ...trace, moves: trace.moves.map((m, i) => (i === 20 ? inverse(m) : m)) };
    await browser.goto('about:blank');
    await browser.goto(`${base}/${toHash(encode(altered))}`);
    await browser.waitFor(theatreOpen);
    let v = await browser.evalJs(view);
    assert.equal(v.failed, false);
    assert.equal(v.verdict, 'this replay does not end solved');
    await browser.key('End');
    await browser.waitFor(`${theatre}.classList.contains('th-ended')`);
    v = await browser.evalJs(view);
    assert.equal(v.ok, false);
    assert.equal(v.verdict, 'this replay does not end solved');
    assert.deepEqual(browser.errors, []);
  } finally {
    await browser.close();
    server.close();
  }
});

test('reduced motion: no beats and nothing moves until asked, and the cube still plays at the chosen speed', async (t) => {
  const bin = browserOrSkip(t);
  if (!bin) return;
  const { server, base } = await serveRoot();
  const browser = await launchBrowser(bin);
  try {
    await browser.setViewport(1280, 800);
    await browser.reducedMotion(true);
    const trace = sampleTrace();
    await browser.goto(`${base}/${toHash(encode(trace))}`);
    await browser.waitFor(theatreOpen);
    assert.equal(await browser.evalJs(`matchMedia('(prefers-reduced-motion: reduce)').matches`), true);
    await sleep(900);
    let v = await browser.evalJs(view);
    assert.equal(v.playing, false, 'it waits for play');
    assert.equal(v.lit, 0);
    const moving = await browser.evalJs(`(() => { const t = ${theatre}; return [t.querySelector('.th-top'), t.querySelector('.th-card'), t.querySelector('.th-card-big')].map((n) => parseFloat(getComputedStyle(n).animationDuration) + parseFloat(getComputedStyle(n).transitionDuration)); })()`);
    assert.ok(moving.every((s) => s < 0.001), `animations still run: ${moving}`);

    await browser.evalJs(`${theatre}.querySelector('[data-speed="4"]').click()`);
    const started = Date.now();
    await browser.key(' ', { code: 'Space' });
    let sawBeat = false, stages = new Set();
    for (let i = 0; i < 900 && !(v = await browser.evalJs(view)).ended; i++) {
      sawBeat ||= v.beat;
      stages.add(v.meta.split(' ')[0]);
      await sleep(25);
    }
    const took = Date.now() - started;
    assert.equal(v.ended, true);
    assert.equal(sawBeat, false, 'no stage beat with reduced motion');
    assert.ok(['cross', 'f2l', 'oll', 'pll'].every((s) => stages.has(s)), `the stage label still changes: ${[...stages]}`);
    assert.equal(v.verdict, 'verified solved in your browser');
    // At 4x with nothing held, the replay takes a quarter of its length (give or take the polling).
    const want = timeline(trace).time / 4;
    assert.ok(took > want * 0.85 && took < want * 1.3 + 500, `took ${took} ms for a ${want} ms replay at 4x`);
    assert.deepEqual(browser.errors, []);
  } finally {
    await browser.close();
    server.close();
  }
});

test('the theatre fits phone widths from 320 px, in every theme', async (t) => {
  const bin = browserOrSkip(t);
  if (!bin) return;
  const { server, base } = await serveRoot();
  const browser = await launchBrowser(bin);
  const hash = toHash(encode(sampleTrace()));
  const layout = `(() => {
    const t = ${theatre}, W = innerWidth, H = innerHeight, bad = [];
    for (const n of t.querySelectorAll('button, .th-time, .th-meta, .th-verdict, .th-line, .th-now .th-chip, .th-logo, .th-card-big')) {
      const r = n.getBoundingClientRect();
      if (!r.width && !r.height) continue;
      if (r.left < -0.5 || r.right > W + 0.5 || r.top < -0.5 || r.bottom > H + 0.5) bad.push(n.className + ' ' + (n.dataset.th || n.dataset.speed || '') + ' ' + Math.round(r.left) + '..' + Math.round(r.right));
    }
    const stage = document.getElementById('stage').getBoundingClientRect(), code = t.querySelector('.th-code').getBoundingClientRect(), verdict = t.querySelector('.th-verdict').getBoundingClientRect();
    const overlap = verdict.width > 0 && !(verdict.right <= code.left || verdict.left >= code.right || verdict.bottom <= code.top || verdict.top >= code.bottom);
    const bar = getComputedStyle(t.querySelector('.th-top')).backgroundColor, page = getComputedStyle(t).backgroundColor;
    return { bad, scroll: document.documentElement.scrollWidth > W || t.scrollWidth > W, stage: [Math.round(stage.width), Math.round(stage.height)], overlap, bars: bar !== page,
      tapTargets: [...t.querySelectorAll('.th-ctl button')].map((b) => Math.round(b.getBoundingClientRect().height)) };
  })()`;
  try {
    for (const [width, height] of [[320, 568], [360, 640], [390, 844], [844, 390], [1280, 800]]) {
      for (const themeName of width === 320 ? ['classic', 'soft', 'frost', 'daylight', 'arcade', 'studio'] : ['soft']) {
        await browser.setViewport(width, height);
        await browser.goto(`${base}/favicon.svg`);
        await browser.evalJs(profile({ theme: themeName }));
        await browser.goto(`${base}/${hash}`);
        await browser.waitFor(theatreOpen);
        assert.equal(await browser.evalJs('document.documentElement.dataset.theme'), themeName);
        await browser.waitFor(`${theatre}.getAnimations({ subtree: true }).every((a) => a.playState !== 'running')`); // the bars slide in
        for (const where of ['Home', 'End']) {
          await browser.key(where);
          await browser.waitFor(`${theatre}.classList.contains('th-ended') === ${where === 'End'} && !${theatre}.classList.contains('th-playing')`);
          const l = await browser.evalJs(layout);
          const at = `${width}x${height} ${themeName} ${where}`;
          assert.deepEqual(l.bad, [], `${at}: off screen`);
          assert.equal(l.scroll, false, `${at}: sideways scroll`);
          assert.equal(l.overlap, false, `${at}: the verified mark sits on the clock`);
          assert.equal(l.bars, true, `${at}: the letterbox bars are the page colour`);
          assert.ok(l.stage[0] >= 300 && l.stage[1] >= 130, `${at}: the cube has ${l.stage} px`);
          if (width <= 390) assert.ok(l.tapTargets.every((h) => h >= 40), `${at}: tap targets ${l.tapTargets}`);
        }
        assert.equal((await browser.evalJs(view)).verdict, 'verified solved in your browser');
        await browser.goto('about:blank');
      }
    }
    assert.deepEqual(browser.errors, []);
  } finally {
    await browser.close();
    server.close();
  }
});
