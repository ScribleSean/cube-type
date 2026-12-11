import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as Cube from '../src/cube.js';
import {
  encode, decode, check, timeline, bands, pace, indexAt, inverse, fromHash, toHash,
  toBase64Url, fromBase64Url, MOVES, DICTIONARY, DICTIONARY_HASH, LIMITS,
} from '../src/replay.js';

// Seeded, so a failure repeats.
function rng(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const pickFrom = (rnd, list) => list[Math.floor(rnd() * list.length)];
const undo = (moves) => [...moves].reverse().map(inverse);

// A made-up solve: a random scramble, undone move by move, at a human typing pace.
function randomSolve(rnd, extra = 0) {
  const scramble = Cube.scramble(8 + Math.floor(rnd() * 25), rnd);
  const moves = undo(scramble);
  // Padding that cancels out keeps the cube solved at the end while making the solve longer.
  for (let i = 0; i < extra; i++) { const m = pickFrom(rnd, MOVES); moves.unshift(m, inverse(m)); }
  let t = 0;
  const times = moves.map(() => (t += Math.round(40 + rnd() * 900)));
  const words = moves.map(() => (rnd() < 0.85 ? pickFrom(rnd, DICTIONARY) : ''));
  return { scramble, moves, times, words };
}
// What a link holds: times in 10 ms steps.
const rounded = (trace) => ({ ...trace, times: trace.times.map((t) => Math.round(t / 10) * 10) });

// Two cross moves, then one pair, then sune, then a T perm: every stage happens.
const KNOWN_SOLUTION = Cube.split("B' L U R U' R' R U R' U R U2 R' R U R' U' R' F R2 U' R' U' R U R' F'");
function knownSolve() {
  const moves = KNOWN_SOLUTION;
  return { scramble: undo(moves), moves, times: moves.map((_, i) => 400 + i * 310), words: moves.map(() => '') };
}

const raw = (bytes) => 'v1.' + toBase64Url(bytes);
const bytesOf = (payload) => fromBase64Url(payload.slice(3));
const hashBytes = [DICTIONARY_HASH >> 8, DICTIONARY_HASH & 255];

test('encode then decode gives the same solve back, for 50 seeded random solves', () => {
  const rnd = rng(20261211);
  for (let i = 0; i < 50; i++) {
    const trace = randomSolve(rnd, Math.floor(rnd() * 40));
    const payload = encode(trace);
    assert.match(payload, /^v1\.[A-Za-z0-9_-]+$/, 'the payload is URL-safe');
    const res = decode(payload);
    assert.equal(res.ok, true, res.error);
    assert.deepEqual(res.trace, rounded(trace));
    assert.equal(encode(res.trace), payload, 'a payload has one spelling');
    assert.deepEqual(decode(toHash(payload)).trace, res.trace, 'the full #replay= form reads the same');
    assert.equal(timeline(res.trace).solved, true);
  }
});

test('a 150-move solve fits in 2,000 characters, even at its slowest and wordiest', () => {
  const rnd = rng(150);
  const longest = [...DICTIONARY].sort((a, b) => b.length - a.length)[0];
  const scramble = Cube.scramble(20, rnd);
  const typical = randomSolve(rnd, 65);
  const moves = typical.moves.slice(0, 150);
  assert.equal(moves.length, 150);
  const paced = { scramble, moves, times: typical.times.slice(0, 150), words: typical.words.slice(0, 150) };
  // Worst case: every gap needs three bytes and every word number needs two.
  const worst = { scramble: Cube.scramble(40, rnd), moves, times: moves.map((_, i) => (i + 1) * 11990), words: moves.map(() => DICTIONARY[DICTIONARY.length - 1]) };
  assert.ok(DICTIONARY.includes(longest));
  for (const [name, trace] of [['typical', paced], ['worst', worst]]) {
    const link = `https://cube.arackal.org/${toHash(encode(trace))}`;
    assert.ok(link.length <= 2000, `${name} link is ${link.length} characters`);
    assert.equal(decode(encode(trace)).ok, true);
  }
});

test('decode rejects each kind of malformed payload and says why', () => {
  const good = bytesOf(encode(knownSolve()));
  const tooMany = { scramble: [], moves: Array(501).fill('U'), times: Array(501).fill(0) };
  const cases = {
    'not a string': [undefined, null, 42, {}, [], () => {}],
    'no version': ['', 'hello', '#replay=', 'v1', 'v.AAAA', 'replay=v1.AAAA', 'vv1.AAAA'],
    'unknown version': ['v0.' + toBase64Url(good), 'v2.' + toBase64Url(good), 'v10.' + toBase64Url(good), 'v9999.A'],
    'bad base64': ['v1.AAAA=', 'v1.AA+A', 'v1.AA/A', 'v1.AA A', 'v1.A', 'v1.AAAAA', 'v1.AB', 'v1.AAB', 'v1.日本語', 'v1.' + toBase64Url(good) + '\n'],
    'empty': ['v1.'],
    'more than 500 moves': [raw([0, 0xf5, 0x03, ...hashBytes, ...Array(501).fill([4, 0, 0]).flat()])],
    'no moves': [raw([0, 0, ...hashBytes])],
    'a scramble longer than 40 moves': [raw([41, ...Array(41).fill(0), 1, ...hashBytes, 0, 0, 0])],
    'a token that is not a move': [raw([1, 72, 1, ...hashBytes, 0, 0, 0]), raw([0, 1, ...hashBytes, 200, 0, 0]), raw([0, 1, ...hashBytes, 255, 0, 0])],
    'longer than 30 minutes': [raw([0, 2, ...hashBytes, 0, 0xff, 0xff, 0x07, 0, 0, 0xff, 0xff, 0x07, 0]), raw([0, 1, ...hashBytes, 0, 0xa1, 0xfe, 0x0a, 0])],
    'a word number past the list': [raw([0, 1, ...hashBytes, 0, 0, 0xff, 0x7f])],
    'trailing bytes': [raw([...good, 0]), raw([...good, 4, 0, 0])],
    'truncated': [raw(good.slice(0, -1)), raw(good.slice(0, 5)), raw([0]), raw([0, 1]), raw([0, 1, hashBytes[0]])],
    'a number spelt with padding': [raw([0x80, 0x00, 1, ...hashBytes, 0, 0, 0]), raw([0, 1, ...hashBytes, 0, 0x81, 0x00, 0])],
    'a number longer than three bytes': [raw([0, 1, ...hashBytes, 0, 0x80, 0x80, 0x80, 0x01, 0])],
    'too long to be real': ['v1.' + 'A'.repeat(LIMITS.text)],
  };
  for (const [kind, inputs] of Object.entries(cases)) {
    for (const input of inputs) {
      const res = decode(input);
      assert.equal(res.ok, false, `${kind}: ${String(input).slice(0, 40)} was accepted`);
      assert.ok(typeof res.error === 'string' && res.error.length > 10 && !/undefined|NaN|\[object/.test(res.error), `${kind}: error reads "${res.error}"`);
      assert.equal(res.trace, undefined);
    }
  }
  assert.match(decode('v2.AAAA').error, /different version/);
  assert.match(decode(raw([...good, 0])).error, /extra data/);
  assert.match(decode(raw([0, 1, ...hashBytes, 0, 0xa1, 0xfe, 0x0a, 0])).error, /30 minutes/);
  assert.equal(encode(tooMany), null);
  // The largest things that are still allowed.
  assert.equal(decode(raw([0, 1, ...hashBytes, 0, 0xa0, 0xfe, 0x0a, 0])).trace.times[0], LIMITS.ms);
  assert.equal(decode(raw([40, ...Array(40).fill(0), 1, ...hashBytes, 0, 0, 0])).ok, true);
  assert.equal(decode(raw([0, 0xf4, 0x03, ...hashBytes, ...Array(500).fill([4, 0, 0]).flat()])).trace.moves.length, 500);
});

// The link stores each time as a gap from the move before, which cannot be negative, so a link has no way
// to say "backwards". The same rule is enforced where a trace enters: check() and encode().
test('a trace whose times go backwards, or that breaks any other limit, is refused before it becomes a link', () => {
  const base = knownSolve();
  const bad = {
    'backwards': { ...base, times: base.times.map((t, i) => (i === 5 ? 0 : t)) },
    'past 30 minutes': { ...base, times: base.times.map((t, i) => (i === base.times.length - 1 ? LIMITS.ms + 10 : t)) },
    'a fractional time': { ...base, times: base.times.map((t) => t + 0.5) },
    'a negative time': { ...base, times: [-10, ...base.times.slice(1)] },
    'a bad move': { ...base, moves: ['R3', ...base.moves.slice(1)] },
    'a bad scramble move': { ...base, scramble: ['Q'] },
    'a long scramble': { ...base, scramble: Array(41).fill('U') },
    'no moves': { ...base, moves: [], times: [], words: [] },
    'times missing': { ...base, times: base.times.slice(1) },
    'words missing': { ...base, words: ['up'] },
    'words that are not text': { ...base, words: base.moves.map(() => 7) },
    'not an object': null,
  };
  for (const [name, trace] of Object.entries(bad)) {
    assert.equal(typeof check(trace), 'string', name);
    assert.equal(encode(trace), null, name);
    assert.deepEqual(timeline(trace).states, [], name);
  }
  assert.match(check(bad.backwards), /backwards/);
  assert.equal(check(base), null);
});

test('2,000 seeded random and mutated payloads never throw, and whatever is accepted is a well-formed link', () => {
  const rnd = rng(0xc0be);
  const int = (n) => Math.floor(rnd() * n);
  const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  const NOISE = ALPHABET + '=+/. #%&\n\u0000é🙂';
  const valid = Array.from({ length: 12 }, () => encode(randomSolve(rnd, int(30))));
  const mutations = [
    (p) => p.slice(0, 3 + int(p.length - 3)),                                             // cut short
    (p) => { const i = 3 + int(p.length - 3); return p.slice(0, i) + pickFrom(rnd, [...ALPHABET]) + p.slice(i + 1); }, // one character changed
    (p) => { const i = 3 + int(p.length - 3); return p.slice(0, i) + p.slice(i + 1); },      // one character dropped
    (p) => { const i = 3 + int(p.length - 3); return p.slice(0, i) + pickFrom(rnd, [...NOISE]) + p.slice(i); },        // one character added
    (p) => p + pickFrom(rnd, [...NOISE]),                                                  // something on the end
    (p) => { const b = bytesOf(p); b[int(b.length)] = int(256); return raw(b); },         // one byte changed
    (p) => { const b = bytesOf(p); b[int(b.length)] ^= 1 << int(8); return raw(b); },     // one bit flipped
    (p) => { const b = bytesOf(p); b.splice(int(b.length), 1 + int(3)); return raw(b); }, // bytes removed
    (p) => { const b = bytesOf(p); b.splice(int(b.length), 0, int(256), int(256)); return raw(b); }, // bytes added
    (p) => { const b = bytesOf(p); return raw([...b, ...b.slice(0, 1 + int(6))]); },      // bytes repeated on the end
    (p) => p.replace('v1', pickFrom(rnd, ['v0', 'v2', 'v11', 'V1', 'v-1', 'v1.v1', ''])), // version changed
    (p) => { const b = bytesOf(p); b[0] = 41 + int(80); return raw(b); },                 // scramble length inflated
  ];
  const inputs = [];
  while (inputs.length < 2000) {
    const kind = inputs.length % 4;
    if (kind === 0) inputs.push(Array.from({ length: int(120) }, () => pickFrom(rnd, [...NOISE])).join(''));
    else if (kind === 1) inputs.push(raw(Array.from({ length: int(200) }, () => int(256))));
    else inputs.push(pickFrom(rnd, mutations)(pickFrom(rnd, valid)));
  }

  let accepted = 0, rejected = 0;
  for (const input of inputs) {
    let res;
    assert.doesNotThrow(() => { res = decode(input); }, `decode threw on ${JSON.stringify(input).slice(0, 80)}`);
    assert.equal(typeof res.ok, 'boolean');
    if (!res.ok) { rejected++; assert.equal(typeof res.error, 'string'); continue; }
    accepted++;
    // Accepted means well formed: inside every limit, and spelt the only way such a solve can be spelt.
    assert.equal(check(res.trace), null, `accepted a trace that breaks a limit: ${input.slice(0, 60)}`);
    if (res.knownWords) assert.equal(encode(res.trace), input, 'accepted a second spelling of a payload');
    else assert.deepEqual(decode(encode(res.trace)).trace, res.trace);
    assert.doesNotThrow(() => timeline(res.trace));
  }
  assert.equal(accepted + rejected, 2000);
  // Random text and random bytes are never a replay; most single mutations break one too.
  assert.ok(rejected >= 1500, `only ${rejected} of 2000 were rejected`);
  assert.ok(accepted >= 20, `only ${accepted} mutated payloads stayed valid, so the mutations are not reaching the parser's depth`);
});

test('a link made with a different word list still plays, without its words', () => {
  const trace = { ...knownSolve(), words: KNOWN_SOLUTION.map(() => 'rush') };
  const b = bytesOf(encode(trace));
  const at = 1 + trace.scramble.length + 1; // after the scramble and the one-byte move count
  b[at] ^= 0xff;
  const res = decode(raw(b));
  assert.equal(res.ok, true);
  assert.equal(res.knownWords, false);
  assert.deepEqual(res.trace.words, KNOWN_SOLUTION.map(() => ''));
  assert.deepEqual(res.trace.moves, trace.moves);
});

test('a link can only name words from the game, and a word that is not in the list is dropped', () => {
  const trace = { ...knownSolve(), words: KNOWN_SOLUTION.map((_, i) => (i === 0 ? '<img src=x onerror=alert(1)>' : i === 1 ? 'rush' : '')) };
  const back = decode(encode(trace)).trace;
  assert.equal(back.words[0], '');
  assert.equal(back.words[1], 'rush');
  assert.ok(back.words.every((w) => w === '' || DICTIONARY.includes(w)));
  assert.ok(DICTIONARY.length > 300 && DICTIONARY.every((w) => /^[a-z]+$/.test(w)));
});

test('timeline of a known solve ends solved and finds all four stages from the model', () => {
  const trace = knownSolve();
  const tl = timeline(trace);
  assert.equal(tl.solved, true);
  assert.equal(tl.count, KNOWN_SOLUTION.length);
  assert.equal(tl.states.length, KNOWN_SOLUTION.length);
  assert.equal(tl.start, 'cross');
  assert.deepEqual([...new Set([tl.start, ...tl.stages])], ['cross', 'f2l', 'oll', 'pll', 'done']);
  assert.ok(Cube.isSolved(tl.states[tl.count - 1]));
  assert.ok(!Cube.isSolved(tl.states[tl.count - 2]));
  // The stage only moves forward, like the game's stage bar, while the raw phase may step back inside an algorithm.
  const order = tl.stages.map((s) => ['cross', 'f2l', 'oll', 'pll', 'done'].indexOf(s));
  assert.deepEqual(order, [...order].sort((a, b) => a - b));
  assert.ok(tl.phases.some((p, i) => p !== tl.stages[i]));
  // Splits are when the model saw each stage finish: after move 2 (cross), 6 (pair), 13 (sune), 27 (T perm).
  assert.deepEqual(tl.splits, { cross: trace.times[1], f2l: trace.times[5], oll: trace.times[12], pll: trace.times[26] });
  assert.equal(tl.time, trace.times[26]);
  // The trace cannot talk its way into a stage: there is nothing in it to read stages from.
  assert.deepEqual(Object.keys(trace).sort(), ['moves', 'scramble', 'times', 'words']);

  const b = bands(trace, tl);
  assert.deepEqual(b.map((x) => x.stage), ['cross', 'f2l', 'oll', 'pll']);
  assert.deepEqual(b.map((x) => [x.first, x.last]), [[0, 1], [2, 5], [6, 12], [13, 26]]);
  assert.equal(b[0].from, 0);
  assert.equal(b[3].to, tl.time);
});

test('a trace with one move altered is reported unsolved', () => {
  const trace = knownSolve();
  for (const i of [0, 3, 9, 18, trace.moves.length - 1]) {
    const altered = { ...trace, moves: trace.moves.map((m, k) => (k === i ? (m === 'U' ? "U'" : 'U') : m)) };
    assert.equal(timeline(altered).solved, false, `move ${i} altered`);
    const viaLink = decode(encode(altered));
    assert.equal(viaLink.ok, true, 'an unsolved replay is still a readable link');
    assert.equal(timeline(viaLink.trace).solved, false);
  }
  assert.equal(timeline({ ...trace, moves: trace.moves.slice(0, -1), times: trace.times.slice(0, -1), words: trace.words.slice(0, -1) }).solved, false);
  assert.equal(timeline({ ...trace, scramble: [...trace.scramble.slice(1)] }).solved, false);
});

test('indexAt, inverse, pace and the hash helpers', () => {
  const times = [100, 100, 250, 900];
  assert.deepEqual([-5, 0, 99, 100, 249, 250, 899, 900, 5000].map((t) => indexAt(times, t)), [0, 0, 0, 2, 2, 3, 3, 4, 4]);
  assert.equal(indexAt([], 10), 0);
  for (const m of MOVES) {
    const cube = Cube.applyAll(Cube.solved(), ['R', 'U', 'F', m, inverse(m), "F'", "U'", "R'"]);
    assert.ok(Cube.isSolved(cube), `${m} then ${inverse(m)}`);
  }
  assert.equal(MOVES.length, 72);
  assert.doesNotThrow(() => MOVES.forEach((m) => Cube.moveSpec(m)));

  const typed = pace({ times: [1000, 2000, 3000, 4000], words: ['rush', 'up', 'rush', 'up'] }, 4);
  assert.equal(typed.unit, 'wpm');
  assert.equal(typed.values.length, 5);
  assert.equal(typed.values[0], 0);
  assert.equal(typed.values[4], ((2 + 4 + 2) / 5) * 20); // the words finished in the last three seconds
  assert.equal(typed.peak, Math.max(...typed.values));
  const bare = pace({ times: [1000, 2000, 3000, 4000], words: ['', '', '', ''] }, 4);
  assert.equal(bare.unit, 'turns / s');
  assert.equal(bare.values[4], 1);
  assert.doesNotThrow(() => pace({ times: [0], words: [''] }));

  assert.equal(fromHash('#replay=v1.AAAA'), 'v1.AAAA');
  assert.equal(fromHash('#migrate=abc'), null);
  assert.equal(fromHash('#ABCD5'), null);
  assert.equal(fromHash(undefined), null);
  assert.equal(toHash('v1.AAAA'), '#replay=v1.AAAA');
});
