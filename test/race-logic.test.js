import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const LOGIC_SRC = readFileSync(new URL('../race/logic.js', import.meta.url), 'utf8');

function loadLogic() {
  const ctx = { URLSearchParams };
  ctx.window = ctx;
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(LOGIC_SRC, ctx, { filename: 'race/logic.js' });
  return ctx.Logic;
}

const L = loadLogic();
const plain = (v) => structuredClone(v);

test('scramble is deterministic, normalizes rooms, and produces valid moves', () => {
  const s1 = L.scramble('abcd', 0);
  const s2 = L.scramble('  AB-CD  ', 0);
  assert.equal(s1, s2);
  assert.equal(s1.split(' ').length, 20);
  assert.equal(L.validScramble(s1), true);

  assert.notEqual(L.scramble('ABCD', 0), L.scramble('ABCD', 1));
  assert.notEqual(L.scramble('ABCD', 0), L.scramble('ABCE', 0));

  const short = L.scramble('WXYZ', 3, 12);
  assert.equal(short.split(' ').length, 12);
  assert.equal(L.validScramble(short), true);
});

test('validScramble rejects malformed moves, repeated faces, and three on one axis', () => {
  assert.equal(L.validScramble("R U' F2 D L' B2"), true);
  assert.equal(L.validScramble("R L U' D F B"), true);
  assert.equal(L.validScramble("R R' U"), false);
  assert.equal(L.validScramble("R L R"), false);
  assert.equal(L.validScramble("U D' U2"), false);
  assert.equal(L.validScramble("F B' F"), false);
  assert.equal(L.validScramble("X U R"), false);
  assert.equal(L.validScramble("R3 U"), false);
  assert.equal(L.validScramble(""), false);
});

test('invert reverses move order and flips quarter-turn directions', () => {
  assert.equal(L.invert("R U' F2 D"), "D' F2 U R'");
  assert.equal(L.invert("B2"), "B2");
  const scr = L.scramble('TEST1', 7);
  const inv = L.invert(scr);
  assert.equal(L.validScramble(inv), true);
  assert.equal(L.isSolved(L.apply(L.apply(L.solved(), scr), inv)), true);
});

test('cube model: solved, apply, net, and isSolved obey group laws', () => {
  const s0 = L.solved();
  assert.equal(s0.length, 54);
  assert.equal(L.isSolved(s0), true);

  const n0 = plain(L.net(s0));
  for (const f of ['U', 'D', 'R', 'L', 'F', 'B']) {
    assert.deepEqual(n0[f], [[f, f, f], [f, f, f], [f, f, f]]);
  }

  // Every face turn has order 4, half turn has order 2, and move + inverse cancels.
  for (const f of ['U', 'D', 'R', 'L', 'F', 'B']) {
    assert.equal(L.isSolved(L.apply(s0, f)), false);
    assert.equal(L.isSolved(L.apply(s0, `${f} ${f} ${f} ${f}`)), true);
    assert.equal(L.isSolved(L.apply(s0, `${f}2 ${f}2`)), true);
    assert.equal(L.isSolved(L.apply(s0, `${f} ${f}'`)), true);
  }

  // Sexy move (R U R' U') has order 6.
  const sexy = "R U R' U'";
  let st = s0;
  for (let i = 1; i <= 5; i++) {
    st = L.apply(st, sexy);
    assert.equal(L.isSolved(st), false);
  }
  st = L.apply(st, sexy);
  assert.equal(L.isSolved(st), true);

  // R move lifts the right column of F onto the right column of U.
  const afterR = plain(L.net(L.apply(s0, 'R')));
  assert.deepEqual([afterR.U[0][2], afterR.U[1][2], afterR.U[2][2]], ['F', 'F', 'F']);
  assert.deepEqual([afterR.F[0][2], afterR.F[1][2], afterR.F[2][2]], ['D', 'D', 'D']);
  assert.deepEqual([afterR.B[0][0], afterR.B[1][0], afterR.B[2][0]], ['U', 'U', 'U']);
});

test('fmt formats null, DNF, hundredth truncation, and minute times', () => {
  assert.equal(L.fmt(null), '–');
  assert.equal(L.fmt(undefined), '–');
  assert.equal(L.fmt(Infinity), 'DNF');
  assert.equal(L.fmt(0), '0.00');
  assert.equal(L.fmt(9), '0.00');
  assert.equal(L.fmt(10), '0.01');
  assert.equal(L.fmt(999), '0.99');
  assert.equal(L.fmt(12349), '12.34');
  assert.equal(L.fmt(59999), '59.99');
  assert.equal(L.fmt(60000), '1:00.00');
  assert.equal(L.fmt(65439), '1:05.43');
  assert.equal(L.fmt(125009), '2:05.00');
});

test('inspectionPenalty enforces WCA 15s and 17s thresholds', () => {
  assert.equal(L.inspectionPenalty(0), 0);
  assert.equal(L.inspectionPenalty(15000), 0);
  assert.equal(L.inspectionPenalty(15001), 2000);
  assert.equal(L.inspectionPenalty(17000), 2000);
  assert.equal(L.inspectionPenalty(17001), Infinity);
});

test('normRoom and newRoom normalize and generate valid room codes', () => {
  assert.equal(L.normRoom('  ab-12!  '), 'AB12');
  assert.equal(L.normRoom('abcdefghijklmnop'), 'ABCDEFGHIJKL');
  assert.equal(L.normRoom(''), '');

  let i = 0;
  const seq = [0, 0.25, 0.5, 0.75, 0.99];
  const code = L.newRoom(() => seq[i++]);
  assert.equal(code.length, 5);
  assert.match(code, /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{5}$/);
  assert.equal(L.newRoom(() => 0), 'AAAAA');
});

test('encode and decode round-trip room, name, times, and optional id', () => {
  const hash = L.encode('ab-12', 'Alice', { 2: 14567.8, 0: 9876, 5: Infinity }, 'abc12345');
  assert.ok(hash.startsWith('#'));
  const decoded = plain(L.decode('https://cube.arackal.org/race/' + hash));
  assert.deepEqual(decoded, {
    room: 'AB12',
    name: 'Alice',
    times: { 0: 9876, 2: 14567, 5: Infinity },
    id: 'abc12345',
  });

  // Missing room -> null
  assert.equal(L.decode('#n=Bob&t=0:1000'), null);
  assert.equal(L.decode(''), null);

  // Sanitization: control chars, empty name fallback, invalid times/indices/id dropped
  const dirty = plain(L.decode('#r=room9&n=%00%07%20&i=bad-id!&t=0:0,1:3600000,2:abc,10000:5000,-1:5000,3:4200,4:dnf'));
  assert.deepEqual(dirty, {
    room: 'ROOM9',
    name: 'Friend',
    times: { 3: 4200, 4: Infinity },
  });
});

test('cleanTimes, effective, effectiveTimes, and cleanPen filter untrusted data', () => {
  assert.deepEqual(plain(L.cleanTimes(null)), {});
  assert.deepEqual(plain(L.cleanTimes([1000])), {});
  assert.deepEqual(
    plain(L.cleanTimes({
      0: 1234,
      1: 'dnf',
      2: Infinity,
      3: 0,
      4: -5,
      5: 36e5,
      6: NaN,
      7: '1234',
      10000: 1500,
      foo: 1500,
    })),
    { 0: 1234, 1: Infinity, 2: Infinity }
  );

  assert.equal(L.effective(10000, 0), 10000);
  assert.equal(L.effective(10000, undefined), 10000);
  assert.equal(L.effective(10000, 2), 12000);
  assert.equal(L.effective(10000, 'dnf'), Infinity);

  const times = { 0: 10000, 1: 11000, 2: 12000 };
  const pen = plain(L.cleanPen({ 0: 2, 1: 'dnf', 2: 4, 9: 2, bad: 'dnf' }, times));
  assert.deepEqual(pen, { 0: 2, 1: 'dnf' });
  assert.deepEqual(plain(L.cleanPen(null, times)), {});
  assert.deepEqual(plain(L.cleanPen([], times)), {});

  assert.deepEqual(plain(L.effectiveTimes(times, pen)), { 0: 12000, 1: Infinity, 2: 12000 });
  assert.deepEqual(plain(L.effectiveTimes(times)), { 0: 10000, 1: 11000, 2: 12000 });
});

test('avgOf computes WCA trimmed averages with hundredth truncation and DNF handling', () => {
  assert.equal(L.avgOf([]), null);
  assert.equal(L.avgOf([10000, 11000]), null);

  // ao5 drops fastest and slowest, truncates singles to hundredths, rounds average to nearest hundredth.
  // Singles truncated: 10000, 10010, 10020, 10030, 20000 -> middle 3: 10010, 10020, 10030 -> 10020
  assert.equal(L.avgOf([10009, 10019, 10029, 10039, 20009]), 10020);
  // Rounding test: middle 3 are 10000, 10000, 10020 -> mean 10006.66... -> rounds to 10010
  assert.equal(L.avgOf([9000, 10000, 10000, 10020, 15000]), 10010);

  // Single DNF is dropped as the worst
  assert.equal(L.avgOf([10000, 11000, 12000, 13000, Infinity]), 12000);
  // Two DNFs make the average DNF
  assert.equal(L.avgOf([10000, 11000, 12000, Infinity, Infinity]), Infinity);
});

test('solveOrder and stats compute best single and rolling averages in solve order', () => {
  const eff = { 0: 15000, 1: 12000, 2: 11000, 3: 10000, 4: 9000, 5: 20000 };
  // Indexes omitted from order come first sorted ascending; duplicates keep latest position; unknown ignored.
  assert.deepEqual(plain(L.solveOrder(eff, [3, 99, 2, 3, 5])), [0, 1, 4, 2, 3, 5]);

  const stEmpty = plain(L.stats({}, [5, 12]));
  assert.deepEqual(stEmpty, {
    count: 0,
    best: null,
    ao: { 5: { current: null, best: null }, 12: { current: null, best: null } },
  });

  const stAllDnf = plain(L.stats({ 0: Infinity, 1: Infinity }, [5]));
  assert.equal(stAllDnf.best, Infinity);

  const st = plain(L.stats(eff, [5], [0, 1, 2, 3, 4, 5]));
  assert.equal(st.count, 6);
  assert.equal(st.best, 9000);
  // First window [15, 12, 11, 10, 9] -> middle [10, 11, 12] = 11000
  // Second window [12, 11, 10, 9, 20] -> middle [10, 11, 12] = 11000
  assert.deepEqual(st.ao[5], { current: 11000, best: 11000 });

  // Order changes current vs best ao5
  const stReordered = plain(L.stats(eff, [5], [5, 0, 1, 2, 3, 4]));
  // Window 1: [20, 15, 12, 11, 10] -> middle [11, 12, 15] = 12670
  // Window 2: [15, 12, 11, 10, 9] -> middle [10, 11, 12] = 11000
  assert.deepEqual(stReordered.ao[5], { current: 11000, best: 11000 });
  const stWorseCurrent = plain(L.stats({ 0: 9000, 1: 9000, 2: 9000, 3: 9000, 4: 9000, 5: 30000 }, [5], [0, 1, 2, 3, 4, 5]));
  assert.deepEqual(stWorseCurrent.ao[5], { current: 9000, best: 9000 });
  const stWorseCurrent2 = plain(L.stats({ 0: 9000, 1: 10000, 2: 10000, 3: 10000, 4: 11000, 5: 25000 }, [5], [0, 1, 2, 3, 4, 5]));
  assert.equal(stWorseCurrent2.ao[5].best, 10000);
  assert.equal(stWorseCurrent2.ao[5].current, 10330);
});

test('board ranks shared-scramble means and leaves disjoint players unranked; boardNote formats rows', () => {
  const rows = plain(L.board([
    { name: 'Slow', times: { 0: 15000, 1: 17000 } },
    { name: 'Fast', times: { 0: 10000, 1: 12000, 2: 9000 } },
    { name: 'Dnf', times: { 0: 8000, 1: Infinity } },
    { name: 'Offtrack', times: { 9: 5000 } },
  ]));

  assert.deepEqual(rows, [
    { name: 'Fast', mean: 11000, done: 3, shared: 2 },
    { name: 'Slow', mean: 16000, done: 2, shared: 2 },
    { name: 'Dnf', mean: Infinity, done: 2, shared: 2 },
    { name: 'Offtrack', mean: null, done: 1, shared: 0 },
  ]);

  assert.deepEqual(plain(L.boardNote(rows[0])), ['mean of 2 ·', '3 done']);
  assert.deepEqual(plain(L.boardNote(rows[3])), ['1 done']);
});

test('Timer state machine covers hold-to-start, inspection penalties, cancel, escape, and display', () => {
  let s = L.Timer.init();
  assert.equal(s.phase, 'idle');
  assert.equal(L.Timer.canCancel(s), false);
  assert.equal(L.Timer.keepAwake(s), false);
  assert.equal(L.Timer.display(s, 0), null);

  // Hold >= holdMs -> ready -> up -> running -> down -> result
  s = L.Timer.reduce(s, 'down', 1000, 300);
  assert.equal(s.phase, 'holding');
  assert.equal(L.Timer.keepAwake(s), true);
  assert.equal(L.Timer.canCancel(s), false);
  s = L.Timer.reduce(s, 'hold', 1300, 300);
  assert.equal(s.phase, 'ready');
  s = L.Timer.reduce(s, 'up', 1350, 300);
  assert.equal(s.phase, 'running');
  assert.equal(L.Timer.display(s, 3600), '2.25');
  // cancel and escape do nothing while running
  assert.equal(L.Timer.reduce(s, 'cancel', 3700).phase, 'running');
  assert.equal(L.Timer.reduce(s, 'escape', 3700).phase, 'running');

  s = L.Timer.reduce(s, 'down', 13700, 300);
  assert.equal(s.phase, 'idle');
  assert.deepEqual(plain(s.result), { ms: 12350, pen: 0 });

  // Implicit hold via elapsed time on up without explicit hold event
  s = L.Timer.reduce(L.Timer.init(), 'down', 100, 300);
  s = L.Timer.reduce(s, 'up', 450, 300);
  assert.equal(s.phase, 'running');
  // Clamp minimum to 1ms and maximum to MAX_MS - 2001
  const minStop = L.Timer.reduce(s, 'down', 450, 300);
  assert.equal(minStop.result.ms, 1);
  const maxStop = L.Timer.reduce(s, 'down', 450 + 5000000, 300);
  assert.equal(maxStop.result.ms, 36e5 - 2001);

  // Short tap enters inspection; display counts down, then +2, then DNF
  s = L.Timer.reduce(L.Timer.init(), 'down', 1000, 300);
  s = L.Timer.reduce(s, 'up', 1100, 300);
  assert.equal(s.phase, 'inspect');
  assert.equal(L.Timer.canCancel(s), true);
  assert.equal(L.Timer.display(s, 1100), '15');
  assert.equal(L.Timer.display(s, 15100), '1');
  assert.equal(L.Timer.display(s, 16100), '0');
  assert.equal(L.Timer.display(s, 16101), '+2');
  assert.equal(L.Timer.display(s, 18100), '+2');
  assert.equal(L.Timer.display(s, 18101), 'DNF');

  // Short tap during inspection returns to inspect without resetting inspectStart
  let s2 = L.Timer.reduce(s, 'down', 5000, 300);
  assert.equal(s2.phase, 'inspect-holding');
  assert.equal(L.Timer.canCancel(s2), false);
  s2 = L.Timer.reduce(s2, 'up', 5100, 300);
  assert.equal(s2.phase, 'inspect');
  assert.equal(s2.inspectStart, 1100);

  // Cancel during inspect-holding or ready returns to inspect; escape resets to idle
  let s3 = L.Timer.reduce(s, 'down', 5000, 300);
  s3 = L.Timer.reduce(s3, 'hold', 5300, 300);
  s3 = L.Timer.reduce(s3, 'cancel', 5350, 300);
  assert.equal(s3.phase, 'inspect');
  assert.equal(L.Timer.reduce(s3, 'escape', 5400, 300).phase, 'idle');

  // Cancel during non-inspection holding returns to idle
  let s4 = L.Timer.reduce(L.Timer.init(), 'down', 100, 300);
  s4 = L.Timer.reduce(s4, 'cancel', 200, 300);
  assert.equal(s4.phase, 'idle');

  // Start after 15.5s inspection -> +2 penalty on result
  let sPlus2 = L.Timer.reduce(s, 'down', 16200, 300);
  sPlus2 = L.Timer.reduce(sPlus2, 'hold', 16500, 300);
  sPlus2 = L.Timer.reduce(sPlus2, 'up', 16600, 300); // 15500ms after inspectStart=1100
  sPlus2 = L.Timer.reduce(sPlus2, 'down', 26600, 300);
  assert.deepEqual(plain(sPlus2.result), { ms: 10000, pen: 2 });

  // Start after 17.5s inspection -> DNF penalty on result
  let sDnf = L.Timer.reduce(s, 'down', 18200, 300);
  sDnf = L.Timer.reduce(sDnf, 'hold', 18500, 300);
  sDnf = L.Timer.reduce(sDnf, 'up', 18600, 300); // 17500ms after inspectStart=1100
  sDnf = L.Timer.reduce(sDnf, 'down', 28600, 300);
  assert.deepEqual(plain(sDnf.result), { ms: 10000, pen: 'dnf' });
});
