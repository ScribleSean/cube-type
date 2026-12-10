import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const LOGIC_SRC = readFileSync(new URL('../race/logic.js', import.meta.url), 'utf8');
const CORE_SRC = readFileSync(new URL('../race/race-core.js', import.meta.url), 'utf8');

function loadModules() {
  const ctx = { URLSearchParams };
  ctx.window = ctx;
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(LOGIC_SRC, ctx, { filename: 'race/logic.js' });
  vm.runInContext(CORE_SRC, ctx, { filename: 'race/race-core.js' });
  return { L: ctx.Logic, R: ctx.Race };
}

const { L, R } = loadModules();
const plain = (v) => structuredClone(v);

const HOST = 'host0001';
const GUEST = 'gest0002';
const THIRD = 'thrd0003';

test('create initializes a match and cleans the host name', () => {
  const m = plain(R.create(HOST, '  Alice   Smith   with   a   very   long   name  '));
  assert.deepEqual(m, {
    game: 1,
    round: 1,
    players: [HOST, null],
    names: { [HOST]: 'Alice Smith with a v' },
    solves: {},
    ready: {},
    rematch: {},
  });
  assert.equal(R.opponent(m, HOST), null);
});

test('join accepts a guest, allows rejoin, and rejects host, third player, and bad uids', () => {
  const m0 = R.create(HOST, 'Host');
  assert.equal(R.join(m0, HOST, 'Same'), null);
  assert.equal(R.join(m0, 'short', 'Bad'), null);
  assert.equal(R.join(m0, 'UPPER123', 'Bad'), null);
  assert.equal(R.join(m0, 'bad_uid!', 'Bad'), null);
  assert.equal(R.join(m0, null, 'Bad'), null);

  const m1 = R.join(m0, GUEST, '  Bob  ');
  assert.ok(m1);
  assert.deepEqual(plain(m1.players), [HOST, GUEST]);
  assert.equal(m1.names[GUEST], 'Bob');
  assert.equal(R.opponent(m1, HOST), GUEST);
  assert.equal(R.opponent(m1, GUEST), HOST);

  // Rejoin by same guest updates name and succeeds
  const mRejoin = R.join(m1, GUEST, 'Bobby');
  assert.ok(mRejoin);
  assert.equal(mRejoin.names[GUEST], 'Bobby');

  // Third player rejected
  assert.equal(R.join(m1, THIRD, 'Charlie'), null);
});

test('rename updates known players and ignores outsiders', () => {
  const m = R.join(R.create(HOST, 'A'), GUEST, 'B');
  const m2 = R.rename(m, GUEST, '  Beatrice  ');
  assert.equal(m2.names[GUEST], 'Beatrice');
  assert.equal(R.rename(m2, THIRD, 'Intruder'), m2);
});

test('outcome handles incomplete rounds, hundredths ties, two DNFs, and +2 penalties', () => {
  const solo = R.create(HOST, 'A');
  assert.deepEqual(plain(R.outcome(solo, 1)), { done: false, winner: null, times: { [HOST]: null } });

  const base = R.join(solo, GUEST, 'B');
  const oneDone = R.solve(base, HOST, 1, 10000, 0);
  assert.deepEqual(plain(R.outcome(oneDone, 1)), {
    done: false,
    winner: null,
    times: { [HOST]: 10000, [GUEST]: null },
  });

  // Equal to the hundredth -> tie (10001 and 10009 both floor to 1000 hundredths)
  const tieCs = R.solve(R.solve(base, HOST, 1, 10001, 0), GUEST, 1, 10009, 0);
  assert.deepEqual(plain(R.outcome(tieCs, 1)), {
    done: true,
    winner: 'tie',
    times: { [HOST]: 10001, [GUEST]: 10009 },
  });

  // Two DNFs tie; finite beats DNF
  const bothDnf = R.solve(R.solve(base, HOST, 1, 10000, 'dnf'), GUEST, 1, 15000, 'dnf');
  assert.equal(R.outcome(bothDnf, 1).winner, 'tie');
  const oneDnf = R.solve(R.solve(base, HOST, 1, 10000, 'dnf'), GUEST, 1, 25000, 0);
  assert.equal(R.outcome(oneDnf, 1).winner, GUEST);

  // +2 penalty shifts effective time by 2000ms
  const plus2Loss = R.solve(R.solve(base, HOST, 1, 10000, 2), GUEST, 1, 11500, 0);
  assert.deepEqual(plain(R.outcome(plus2Loss, 1)), {
    done: true,
    winner: GUEST,
    times: { [HOST]: 12000, [GUEST]: 11500 },
  });
  const plus2Tie = R.solve(R.solve(base, HOST, 1, 10000, 2), GUEST, 1, 12008, 0);
  assert.equal(R.outcome(plus2Tie, 1).winner, 'tie');
});

test('solve is immutable once recorded and rejects invalid states or inputs', () => {
  const solo = R.create(HOST, 'A');
  assert.equal(R.solve(solo, HOST, 1, 10000, 0), solo);

  const m0 = R.join(solo, GUEST, 'B');
  // Wrong round, bad uid, bad ms, bad pen
  assert.equal(R.solve(m0, HOST, 2, 10000, 0), m0);
  assert.equal(R.solve(m0, THIRD, 1, 10000, 0), m0);
  assert.equal(R.solve(m0, HOST, 1, 0, 0), m0);
  assert.equal(R.solve(m0, HOST, 1, -100, 0), m0);
  assert.equal(R.solve(m0, HOST, 1, 12.5, 0), m0);
  assert.equal(R.solve(m0, HOST, 1, 36e5, 0), m0);
  assert.equal(R.solve(m0, HOST, 1, 10000, 1), m0);

  const m1 = R.solve(m0, HOST, 1, 10000, 0);
  // Cannot overwrite already-recorded solve
  assert.equal(R.solve(m1, HOST, 1, 5000, 0), m1);
});

test('ready advances round only when both are ready; ties do not count toward first to 3; rematch resets', () => {
  let m = R.join(R.create(HOST, 'Host'), GUEST, 'Guest');

  // Cannot ready before round is done
  assert.equal(R.ready(m, HOST, 1), m);

  // Round 1: tie -> score stays 0-0
  m = R.solve(m, HOST, 1, 10000, 0);
  m = R.solve(m, GUEST, 1, 10005, 0);
  assert.deepEqual(plain(R.score(m)), { [HOST]: 0, [GUEST]: 0 });
  assert.equal(R.champion(m), null);

  // Wrong round or unknown uid ignored
  assert.equal(R.ready(m, HOST, 2), m);
  assert.equal(R.ready(m, THIRD, 1), m);

  m = R.ready(m, HOST, 1);
  assert.equal(m.round, 1);
  assert.equal(m.ready[HOST], 2);

  m = R.ready(m, GUEST, 1);
  assert.equal(m.round, 2);
  assert.deepEqual(plain(m.ready), {});

  // Play rounds 2..5: Host wins R2, Guest wins R3, Host wins R4, Host wins R5 -> 3-1 champion
  const playRound = (hostMs, guestMs) => {
    const r = m.round;
    m = R.solve(m, HOST, r, hostMs, 0);
    m = R.solve(m, GUEST, r, guestMs, 0);
  };
  const nextRound = () => {
    const r = m.round;
    m = R.ready(m, HOST, r);
    m = R.ready(m, GUEST, r);
  };

  playRound(9000, 11000); // Host 1-0
  assert.deepEqual(plain(R.score(m)), { [HOST]: 1, [GUEST]: 0 });
  nextRound();

  playRound(12000, 9500); // 1-1
  assert.deepEqual(plain(R.score(m)), { [HOST]: 1, [GUEST]: 1 });
  nextRound();

  playRound(8500, 9000); // Host 2-1
  assert.equal(R.champion(m), null);
  assert.equal(R.rematch(m, HOST), m); // no rematch before champion
  nextRound();

  playRound(8000, 9000); // Host 3-1 -> champion!
  assert.equal(m.round, 5);
  assert.deepEqual(plain(R.score(m)), { [HOST]: 3, [GUEST]: 1 });
  assert.equal(R.champion(m), HOST);

  // Solve and ready rejected after champion
  assert.equal(R.ready(m, HOST, 5), m);
  assert.equal(R.solve(m, HOST, 5, 5000, 0), m);

  // Rematch requires both players
  assert.equal(R.rematch(m, THIRD), m);
  m = R.rematch(m, HOST);
  assert.equal(m.game, 1);
  assert.equal(m.rematch[HOST], true);

  m = R.rematch(m, GUEST);
  assert.equal(m.game, 2);
  assert.equal(m.round, 1);
  assert.deepEqual(plain(m.solves), {});
  assert.deepEqual(plain(m.ready), {});
  assert.deepEqual(plain(m.rematch), {});
  assert.deepEqual(plain(m.players), [HOST, GUEST]);
  assert.deepEqual(plain(m.names), { [HOST]: 'Host', [GUEST]: 'Guest' });
});

test('scrambleFor generates distinct valid scrambles per round and rematch game', () => {
  const g1r1 = R.scrambleFor(L, 'ABCDE', 1, 1);
  const g1r2 = R.scrambleFor(L, 'ABCDE', 1, 2);
  const g2r1 = R.scrambleFor(L, 'ABCDE', 2, 1);
  assert.equal(L.validScramble(g1r1), true);
  assert.equal(L.validScramble(g1r2), true);
  assert.equal(L.validScramble(g2r1), true);
  assert.equal(g1r1, L.scramble('ABCDEG1', 0));
  assert.notEqual(g1r1, g1r2);
  assert.notEqual(g1r1, g2r1);
});

test('clean rejects malformed payloads and strips future rounds, bad solves, and invalid flags', () => {
  assert.equal(R.clean(null), null);
  assert.equal(R.clean('bad'), null);
  assert.equal(R.clean({ game: 0, round: 1, players: [HOST, null] }), null);
  assert.equal(R.clean({ game: 10000, round: 1, players: [HOST, null] }), null);
  assert.equal(R.clean({ game: 1, round: 0, players: [HOST, null] }), null);
  assert.equal(R.clean({ game: 1, round: 1000, players: [HOST, null] }), null);
  assert.equal(R.clean({ game: 1, round: 1, players: [HOST] }), null);
  assert.equal(R.clean({ game: 1, round: 1, players: ['bad', null] }), null);
  assert.equal(R.clean({ game: 1, round: 1, players: [HOST, 'BAD!'] }), null);

  const cleaned = plain(R.clean({
    game: 2,
    round: 2,
    players: [HOST, GUEST],
    names: { [HOST]: '  Alpha  ', [GUEST]: 'Beta', [THIRD]: 'Ignored' },
    solves: {
      1: {
        [HOST]: { ms: 10000, pen: 0 },
        [GUEST]: { ms: 11000, pen: 2 },
        [THIRD]: { ms: 5000, pen: 0 },
      },
      2: {
        [HOST]: { ms: -5, pen: 0 },
        [GUEST]: { ms: 9000, pen: 'bad' },
      },
      3: {
        [HOST]: { ms: 8000, pen: 0 }, // future round -> dropped
      },
      0: {
        [HOST]: { ms: 8000, pen: 0 }, // invalid round -> dropped
      },
    },
    ready: { [HOST]: 3, [GUEST]: 2, [THIRD]: 3 },
    rematch: { [HOST]: true, [GUEST]: 'yes', [THIRD]: true },
  }));

  assert.deepEqual(cleaned, {
    game: 2,
    round: 2,
    players: [HOST, GUEST],
    names: { [HOST]: 'Alpha', [GUEST]: 'Beta' },
    solves: {
      1: {
        [HOST]: { ms: 10000, pen: 0 },
        [GUEST]: { ms: 11000, pen: 2 },
      },
    },
    ready: { [HOST]: 3 },
    rematch: { [HOST]: true },
  });
});

test('cleanName and clean reject non-string objects, strip control/BiDi chars, and reject duplicate players', () => {
  const hostile = { toString: null, valueOf: null };
  assert.equal(R.cleanName(hostile), '');
  assert.equal(R.cleanName(12345), '');
  assert.equal(R.cleanName('A\u0000\u0007B\u202eC\u2066D'), 'ABCD');
  assert.equal(R.clean({ game: 1, round: 1, players: [HOST, HOST], names: {} }), null);
  const cleaned = plain(R.clean({ game: 1, round: 1, players: [HOST, GUEST], names: { [HOST]: hostile, [GUEST]: 'ok' } }));
  assert.deepEqual(cleaned.names, { [HOST]: '', [GUEST]: 'ok' });
});
