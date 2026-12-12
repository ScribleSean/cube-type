import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { game } from './helpers/game.js';
import { createRecorder } from '../src/recorder.js';
import { createOverlays } from '../src/ui/overlays.js';
import { decode, encode, timeline } from '../src/replay.js';
import { sampleTrace, SAMPLE_STAGE_ENDS } from './support/sample-solve.js';

// The game talks to window.cubeReplay; here that is the real recorder with storage kept in a variable.
function recorded() {
  const g = game();
  const store = { value: null, writes: 0 };
  const recorder = createRecorder({ load: () => store.value, save: (p) => { store.value = p; store.writes++; } });
  g.run('window').cubeReplay = { begin: (s) => recorder.begin(s), word: (w) => recorder.word(w), move: (m, s) => recorder.move(m, s), finish: () => recorder.finish() };
  // One word on the stubbed board: "mid" turns the M slice. A cube that is slice turns from solved never
  // enters the last-layer word stream, which this stub does not draw.
  const board = g.run('board');
  board.words = { M: 'mid' };
  board.matches = (text) => ('mid'.startsWith(text) ? ['M'] : []);
  return { g, recorder, store };
}

test('a sprint records its scramble and every turn with its word and its time since the first key', () => {
  const { g, recorder, store } = recorded();
  g.api.load("M' M'");
  assert.equal(recorder.recording, true);
  g.advance(5000);     // Time before the first key does not count.
  g.api.type('mi');
  g.advance(430);
  g.api.type('d');
  assert.equal(g.results, 0);
  g.advance(1004);
  g.api.type('mid');
  g.advance(450);
  assert.equal(g.results, 1, 'the sprint ended on the results screen');

  const trace = recorder.last();
  assert.deepEqual(trace, { scramble: ["M'", "M'"], moves: ['M', 'M'], times: [430, 1430], words: ['mid', 'mid'] });
  assert.equal(timeline(trace).solved, true);
  assert.equal(store.writes, 1);
  assert.equal(typeof store.value, 'string', 'storage holds the link payload, nothing else');
  assert.deepEqual(decode(store.value).trace, trace);
  assert.equal(recorder.recording, false);
});

test('rotations and repeated turns are recorded as turns without a word', () => {
  const { g, recorder } = recorded();
  g.api.load("M' M' y'");
  g.api.rotate('y');
  g.api.type('mid');
  g.key('Enter'); // Enter repeats the last turn.
  g.advance(450);
  assert.equal(g.results, 1);
  const trace = recorder.last();
  assert.deepEqual(trace.words, ['', 'mid', '']);
  assert.equal(trace.moves[0], 'y');
  assert.equal(trace.moves.length, 3);
  assert.equal(timeline(trace).solved, true);
});

test('zen and drill record nothing', () => {
  for (const mode of ['zen', 'drill']) {
    const { g, recorder, store } = recorded();
    g.run(`mode = '${mode}'; newGame()`);
    assert.equal(recorder.recording, false, mode);
    g.run("setPosition(['M'], false)");
    assert.equal(recorder.recording, false, mode);
    g.api.rotate(mode === 'drill' ? g.api.check().drill.current : 'y');
    g.advance(500);
    g.key('Escape');
    assert.equal(recorder.last(), null, mode);
    assert.equal(store.writes, 0, mode);
  }
  // Going back to sprint records again, from the new cube.
  const { g, recorder } = recorded();
  g.run("mode = 'zen'; newGame(); mode = 'sprint'; newGame()");
  assert.equal(recorder.recording, true);
});

test('a new cube starts a new recording and an unfinished sprint is not kept', () => {
  const { g, recorder, store } = recorded();
  g.api.load("M' M'");
  g.api.type('mid');
  g.key('Tab'); // new scramble
  assert.equal(recorder.recording, true);
  assert.equal(recorder.last(), null);
  assert.equal(store.writes, 0);
  g.api.load("M'");
  g.api.type('mid');
  assert.deepEqual(recorder.last(), { scramble: ["M'"], moves: ['M'], times: [0], words: ['mid'] });
});

test('the game runs unchanged when there is no replay to talk to', () => {
  const g = game();
  assert.equal(g.run('window').cubeReplay, undefined);
  g.api.load("M'");
  g.run("board.words = { M: 'mid' }; board.matches = (text) => ('mid'.startsWith(text) ? ['M'] : [])");
  g.api.type('mid');
  g.advance(450);
  assert.equal(g.results, 1);
});

test('the recorder refuses what a link cannot hold and reads storage strictly', () => {
  let saved = 0;
  const long = createRecorder({ save: () => saved++ });
  long.begin(['R']);
  for (let i = 0; i < 501; i++) long.move('U', i / 10);
  assert.equal(long.finish(), null, 'a 501-move sprint cannot be shared');
  assert.equal(saved, 0);
  assert.equal(long.last(), null);

  const empty = createRecorder();
  assert.equal(empty.finish(), null);
  empty.begin(['R']);
  assert.equal(empty.finish(), null, 'no moves, no replay');
  empty.word('rush');
  empty.move('R', 1);
  assert.equal(empty.last(), null, 'nothing is recorded outside a sprint');

  const good = encode(sampleTrace());
  for (const [stored, ok] of [[good, true], [null, false], ['', false], [42, false], [{ moves: [] }, false], ['v1.!!!', false], [good.slice(0, -2), false]]) {
    const r = createRecorder({ load: () => stored });
    assert.equal(!!r.last(), ok, JSON.stringify(stored).slice(0, 30));
    assert.equal(r.lastPayload(), ok ? good : null);
  }
  const hostile = createRecorder({ load: () => { throw new Error('storage is blocked'); } });
  assert.throws(() => hostile.last(), /blocked/, 'storage errors are for src/storage.js to catch');

  const r = createRecorder();
  r.begin(['R']);
  r.word(7);
  r.move("R'", -0.5);
  assert.deepEqual(r.finish(), { scramble: ['R'], moves: ["R'"], times: [0], words: [''] });
});

test('the made-up sample solve is a valid, solved, four-stage replay', () => {
  const trace = sampleTrace();
  assert.ok(encode(trace));
  const tl = timeline(trace);
  assert.equal(tl.solved, true);
  assert.equal(tl.start, 'cross');
  assert.deepEqual(['cross', 'f2l', 'oll', 'pll'].map((s) => trace.times.indexOf(tl.splits[s]) + 1), SAMPLE_STAGE_ENDS);
  assert.deepEqual(sampleTrace(), trace, 'the same every time');
});

test('the results screen offers "watch replay" only for a sprint that has one', () => {
  // The button is added to the sheet's row of buttons, after whatever else is there.
  const added = [];
  const node = () => ({ hidden: true, innerHTML: '', classList: { toggle() {}, add() {}, remove() {} }, addEventListener() {}, querySelectorAll: () => [],
    querySelector(sel) {
      if (sel === '.again') return /class="again"/.test(this.innerHTML) ? { insertAdjacentHTML: (where, html) => added.push([where, html]) } : null;
      return { clientWidth: 0, clientHeight: 0, getContext: () => new Proxy({}, { get: () => () => {} }) };
    } });
  globalThis.window ??= { devicePixelRatio: 1 };
  globalThis.document ??= { documentElement: {} };
  globalThis.getComputedStyle ??= () => ({ getPropertyValue: () => '' });
  const body = node();
  const overlays = createOverlays({ results: node(), resultsBody: body, statsEl: node(), statsBody: node(), statsButton: node(), getProfile: () => ({ records: [] }), getAccent: () => '#fff', onAgain() {} });
  const run = { mode: 'sprint', time: 12, wpm: 60, acc: 1, finesse: 1, faults: 0, turns: 40, segments: {}, samples: [] };
  overlays.showResults({ ...run, replay: true });
  assert.deepEqual(added, [['beforeend', '<button data-act="replay">watch replay</button>']], 'one button, beside go again');
  overlays.showResults(run);
  overlays.showResults({ ...run, replay: false });
  overlays.showResults({ ...run, mode: 'zen', solves: 2 });
  overlays.showResults({ ...run, mode: 'drill', done: 3, rate: 30, streak: 3, misses: 0 });
  assert.equal(added.length, 1, 'no button without a replay');
  assert.doesNotMatch(body.innerHTML, /data-act="replay"/);
});

test('the hooks into shared files stay small and the theatre adds no dependency or outside request', () => {
  const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
  const hooks = read('src/game.js').split('\n').filter((l) => /cubeReplay|replay-wire/.test(l));
  assert.equal(hooks.length, 7, hooks.join('\n'));
  assert.ok(hooks.filter((l) => l.includes('cubeReplay')).every((l) => l.includes('window.cubeReplay?.')), 'every call is optional');
  assert.equal(read('index.html').split('theatre.css').length - 1, 1);
  assert.deepEqual(Object.keys(JSON.parse(read('package.json'))).filter((k) => /dependencies/i.test(k)), []);
  for (const f of ['src/replay.js', 'src/recorder.js', 'src/replay-wire.js', 'src/ui/theatre.js', 'theatre.css']) {
    const src = read(f);
    assert.doesNotMatch(src, /https?:\/\/|fetch\(|XMLHttpRequest|sendBeacon|WebSocket|EventSource|@import|url\(/, `${f} reaches for the network`);
    assert.doesNotMatch(src, /localStorage|sessionStorage|indexedDB|document\.cookie/, `${f} touches storage directly`);
  }
  // Pure modules: no DOM.
  for (const f of ['src/replay.js', 'src/recorder.js']) assert.doesNotMatch(read(f), /\b(document|window|navigator|location)\b/, f);
  // The clipboard is only written inside the copy button's click handler.
  const theatre = read('src/ui/theatre.js');
  assert.equal(theatre.split('clipboard').length - 1, 1);
  assert.match(theatre, /async function copyLink\(\) \{[\s\S]*?clipboard\.writeText/);
  assert.match(theatre, /if \(act === 'copy'\) return copyLink\(\);/);
});
