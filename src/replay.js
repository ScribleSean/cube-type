// Replay traces: a compact link payload that is parsed strictly, and a timeline the cube model checks.
// Pure: no DOM, runs under Node. Details: docs/replay.md.
import * as Cube from './cube.js';
import { WORDS } from './words.js';

export const VERSION = 1;
export const LIMITS = { moves: 500, scramble: 40, ms: 30 * 60 * 1000, text: 4200 };
export const STAGES = ['cross', 'f2l', 'oll', 'pll', 'done'];
const TICK_MS = 10;
const MAX_TICKS = LIMITS.ms / TICK_MS;
const HASH_KEY = '#replay=';

// Every token the cube model accepts, one byte each.
export const MOVES = [...'URFDLBurfdlbMESxyz'].flatMap((b) => ['', "'", '2', "2'"].map((s) => b + s));
const CODE = new Map(MOVES.map((m, i) => [m, i]));

// A link carries word numbers, never text, so it can only ever show words from the game's own list.
export const DICTIONARY = [...new Set(Object.values(WORDS).flat(2))].sort();
const WORD_NUMBER = new Map(DICTIONARY.map((w, i) => [w, i + 1]));
// Changes when the word list does: an older link then drops its words instead of showing the wrong ones.
export const DICTIONARY_HASH = (() => {
  let h = 0x811c9dc5;
  for (const ch of DICTIONARY.join(' ')) h = Math.imul(h ^ ch.charCodeAt(0), 0x01000193) >>> 0;
  return (h >>> 16) ^ (h & 0xffff);
})();

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const B64_VALUE = new Map([...B64].map((c, i) => [c, i]));

export function toBase64Url(bytes) {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    out += B64[n >> 18] + B64[(n >> 12) & 63];
    if (i + 1 < bytes.length) out += B64[(n >> 6) & 63];
    if (i + 2 < bytes.length) out += B64[n & 63];
  }
  return out;
}

// Strict: the URL alphabet only, no padding, and no stray bits after the last byte. Returns null when bad.
export function fromBase64Url(text) {
  if (text.length % 4 === 1) return null;
  const bytes = [];
  for (let i = 0; i < text.length; i += 4) {
    const chunk = text.slice(i, i + 4);
    let n = 0;
    for (let k = 0; k < 4; k++) {
      const v = k < chunk.length ? B64_VALUE.get(chunk[k]) : 0;
      if (v === undefined) return null;
      n = (n << 6) | v;
    }
    if (chunk.length === 2 && (n & 0xffff)) return null;
    if (chunk.length === 3 && (n & 0xff)) return null;
    bytes.push(n >> 16);
    if (chunk.length > 2) bytes.push((n >> 8) & 255);
    if (chunk.length > 3) bytes.push(n & 255);
  }
  return bytes;
}

function pushVarint(bytes, n) {
  while (n > 127) { bytes.push((n & 127) | 128); n >>>= 7; }
  bytes.push(n);
}

const isMove = (m) => typeof m === 'string' && CODE.has(m);

// Why a trace cannot be shared, in plain words, or null when it can.
export function check(trace) {
  if (!trace || typeof trace !== 'object') return 'There is no replay here.';
  const { scramble, moves, times, words } = trace;
  if (!Array.isArray(scramble) || !Array.isArray(moves) || !Array.isArray(times)) return 'This replay is missing its moves.';
  if (scramble.length > LIMITS.scramble) return `The scramble is longer than ${LIMITS.scramble} moves.`;
  if (!moves.length) return 'This replay has no moves.';
  if (moves.length > LIMITS.moves) return `This replay has more than ${LIMITS.moves} moves.`;
  if (!scramble.every(isMove) || !moves.every(isMove)) return 'This replay has a turn the cube does not know.';
  if (times.length !== moves.length) return 'This replay is missing some of its times.';
  let last = 0;
  for (const t of times) {
    if (!Number.isInteger(t) || t < 0) return 'This replay has a time that is not a whole number.';
    if (t < last) return 'The times in this replay go backwards.';
    if (t > LIMITS.ms) return 'This replay is longer than 30 minutes.';
    last = t;
  }
  if (words !== undefined && (!Array.isArray(words) || words.length !== moves.length || words.some((w) => typeof w !== 'string'))) {
    return 'The words in this replay do not match its moves.';
  }
  return null;
}

// The link payload: "v1." then base64url of
//   scramble length, scramble moves, move count, word-list hash (2 bytes),
//   then for each move: its code, the time since the move before in 10 ms steps, and its word number (0 = none).
// Numbers are varints, at most three bytes. Returns null for a trace that fails check().
export function encode(trace) {
  if (check(trace)) return null;
  const bytes = [];
  pushVarint(bytes, trace.scramble.length);
  for (const m of trace.scramble) bytes.push(CODE.get(m));
  pushVarint(bytes, trace.moves.length);
  bytes.push(DICTIONARY_HASH >> 8, DICTIONARY_HASH & 255);
  let last = 0;
  trace.moves.forEach((m, i) => {
    const tick = Math.round(trace.times[i] / TICK_MS);
    bytes.push(CODE.get(m));
    pushVarint(bytes, tick - last);
    pushVarint(bytes, WORD_NUMBER.get(trace.words?.[i]) ?? 0);
    last = tick;
  });
  return `v${VERSION}.${toBase64Url(bytes)}`;
}

const fail = (error) => ({ ok: false, error });
const DAMAGED = 'This replay link is damaged. Ask for it to be sent again.';

function parse(text) {
  if (typeof text !== 'string') return fail('This is not a replay link.');
  if (text.startsWith(HASH_KEY)) text = text.slice(HASH_KEY.length);
  if (text.length > LIMITS.text) return fail('This replay link is too long to be real.');
  const m = /^v(\d{1,4})\.([\s\S]*)$/.exec(text);
  if (!m) return fail('This is not a replay link.');
  if (Number(m[1]) !== VERSION) return fail('This replay link was made by a different version of cube·type and cannot be played here.');
  const bytes = fromBase64Url(m[2]);
  if (!bytes) return fail(DAMAGED);

  let at = 0, broken = false;
  const byte = () => { if (at >= bytes.length) { broken = true; return 0; } return bytes[at++]; };
  // Each number has one spelling: no padded zero bytes, never more than three bytes.
  const varint = () => {
    let n = 0;
    for (let shift = 0; shift < 21; shift += 7) {
      const b = byte();
      n |= (b & 127) << shift;
      if (b < 128) { if (shift && !b) broken = true; return n; }
    }
    broken = true;
    return 0;
  };

  const scrambleLength = varint();
  if (broken) return fail(DAMAGED);
  if (scrambleLength > LIMITS.scramble) return fail(`This replay link has a scramble longer than ${LIMITS.scramble} moves.`);
  const scramble = [];
  for (let i = 0; i < scrambleLength; i++) scramble.push(MOVES[byte()]);
  const count = varint();
  if (broken) return fail(DAMAGED);
  if (count < 1) return fail('This replay link has no moves in it.');
  if (count > LIMITS.moves) return fail(`This replay link has more than ${LIMITS.moves} moves.`);
  const knownWords = ((byte() << 8) | byte()) === DICTIONARY_HASH;

  const moves = [], times = [], words = [];
  let tick = 0;
  for (let i = 0; i < count; i++) {
    moves.push(MOVES[byte()]);
    tick += varint();
    const word = varint();
    if (broken) return fail(DAMAGED);
    if (tick > MAX_TICKS) return fail('This replay link is longer than 30 minutes.');
    if (knownWords && word > DICTIONARY.length) return fail('This replay link names a word the game does not have.');
    times.push(tick * TICK_MS);
    words.push(knownWords && word ? DICTIONARY[word - 1] : '');
  }
  if (broken) return fail(DAMAGED);
  if (at !== bytes.length) return fail('This replay link has extra data after its last move.');
  if (scramble.includes(undefined) || moves.includes(undefined)) return fail('This replay link has a turn the cube does not know.');
  return { ok: true, trace: { scramble, moves, times, words }, knownWords };
}

// Reads a payload ("v1.…", with or without "#replay=" in front). The input is untrusted:
// the answer is { ok: true, trace } or { ok: false, error }, and it never throws.
export function decode(text) {
  try { return parse(text); } catch { return fail(DAMAGED); }
}

// The payload in a URL fragment, or null when the fragment is not a replay link.
export const fromHash = (hash) => (typeof hash === 'string' && hash.startsWith(HASH_KEY) ? hash.slice(HASH_KEY.length) : null);
export const toHash = (payload) => HASH_KEY + payload;

const copy = (st) => st.map((k) => ({ p: k.p.slice(), n: k.n.slice(), c: k.c }));

// Plays a trace on the cube model. Stages come from the model, not from anything the trace claims:
//   states[i]  the cube after move i
//   phases[i]  what is left to do after move i (cross, f2l, oll, pll, done); it can step back when a stage breaks
//   stages[i]  the furthest stage reached by move i, which only moves forward (what the game's stage bar shows)
//   splits     when each stage was finished, in ms
//   solved     whether the cube ends solved
export function timeline(trace) {
  const out = { start: 'cross', states: [], phases: [], stages: [], splits: {}, time: 0, count: 0, solved: false };
  if (check(trace)) return out;
  const cube = Cube.applyAll(Cube.solved(), trace.scramble);
  out.start = Cube.phase(cube);
  let reached = STAGES.indexOf(out.start);
  trace.moves.forEach((move, i) => {
    Cube.apply(cube, move);
    const phase = Cube.phase(cube), now = STAGES.indexOf(phase);
    if (now > reached) {
      for (let s = 0; s < now; s++) out.splits[STAGES[s]] ??= trace.times[i];
      reached = now;
    }
    out.states.push(copy(cube));
    out.phases.push(phase);
    out.stages.push(STAGES[reached]);
  });
  out.count = trace.moves.length;
  out.time = trace.times[out.count - 1];
  out.solved = Cube.isSolved(cube);
  return out;
}

// The stage each move was made in, as bands along the time axis: [{ stage, from, to, first, last }].
export function bands(trace, tl = timeline(trace)) {
  const out = [];
  for (let i = 0; i < tl.count; i++) {
    const stage = i ? tl.stages[i - 1] : tl.start;
    const band = out[out.length - 1];
    if (band && band.stage === stage) { band.to = trace.times[i]; band.last = i; }
    else out.push({ stage, from: i ? trace.times[i - 1] : 0, to: trace.times[i], first: i, last: i });
  }
  return out;
}

// How many moves have happened by time t (ms).
export function indexAt(times, t) {
  let lo = 0, hi = times.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (times[mid] <= t) lo = mid + 1; else hi = mid; }
  return lo;
}

// Typing pace over a rolling three seconds, sampled along the replay. With words it is words per minute
// (five letters to a word, as the game counts); without them it is turns per second.
export function pace(trace, samples = 96) {
  const WINDOW = 3000;
  const { times, words = [] } = trace;
  const end = times[times.length - 1] || 0;
  const typed = words.filter(Boolean).length * 2 >= times.length;
  const weight = (i) => (typed ? (words[i] ? words[i].length : 1) : 1);
  const values = [];
  for (let s = 0; s <= samples; s++) {
    const t = (end * s) / samples;
    let sum = 0;
    for (let i = indexAt(times, t - WINDOW); i < times.length && times[i] <= t; i++) sum += weight(i);
    values.push(typed ? (sum / 5) * (60000 / WINDOW) : sum / (WINDOW / 1000));
  }
  return { unit: typed ? 'wpm' : 'turns / s', values, peak: Math.max(...values, 0) };
}

export const inverse = (move) => (move.includes('2') ? move : move.endsWith("'") ? move.slice(0, -1) : move + "'");
