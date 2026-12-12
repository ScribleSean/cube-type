import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  PROFILES,
  VirtualClock,
  FakeTransport,
  createRng,
  createSimClient,
  flushMicrotasks,
  runMatch,
} from './helpers/race-sim.js';

const SEEDS_PER_PROFILE = Number(process.env.RACE_SIM_SEEDS) || 200;

function formatFailure(res) {
  const steps = res.trace
    .slice(-25)
    .map((e, i) => `  ${i + 1}. [t=${e.t}] ${e.kind}${e.round ? ` r=${e.round}` : ''}${e.ms ? ` ms=${e.ms} pen=${e.pen}` : ''}${e.tMsg ? ` msg=${e.tMsg}` : ''}${e.from ? ` from=${e.from}` : ''}${e.phase ? ` (${e.phase})` : ''}`)
    .join('\n');
  return [
    `Profile: ${res.profile}, Seed: ${res.seed}`,
    `Violated invariant: ${res.invariant}`,
    `Detail: ${res.detail}`,
    `Last steps (of ${res.trace.length}):`,
    steps,
  ].join('\n');
}

// Optional single-seed replay via environment variables:
// RACE_SIM_PROFILE=lossy RACE_SIM_SEED=42 node --test test/race-sim.test.js
if (process.env.RACE_SIM_PROFILE && process.env.RACE_SIM_SEED) {
  const profile = process.env.RACE_SIM_PROFILE;
  const seed = Number(process.env.RACE_SIM_SEED);
  test(`replay ${profile} seed ${seed}`, async () => {
    const res = await runMatch(profile, seed);
    assert.ok(res.ok, res.ok ? '' : formatFailure(res));
  });
} else {
  // Pinned regression tests for bugs uncovered by the simulation harness.
  const PINNED_REGRESSIONS = [
    {
      name: 'mobile-3G-like seed 1: reordered solve/state after one-sided drop does not lose solve or roll back round',
      profile: 'mobile-3G-like',
      seed: 1,
    },
    {
      name: 'lossy seed 1: dropped initial state frame recovers via heartbeat retransmission',
      profile: 'lossy',
      seed: 1,
    },
    {
      name: 'lossy seed 22: dropped hello on reconnect while guest already has state recovers cleanly',
      profile: 'lossy',
      seed: 22,
    },
    {
      name: 'flapping seed 1: silent drop + one-sided drop mid-solve preserves guest solve',
      profile: 'flapping',
      seed: 1,
    },
    {
      name: 'reload-mid-round seed 1: interleaved host/guest reloads with unavailable-id converge to match end',
      profile: 'reload-mid-round',
      seed: 1,
    },
  ];

  for (const reg of PINNED_REGRESSIONS) {
    test(`regression: ${reg.name}`, async () => {
      const res = await runMatch(reg.profile, reg.seed);
      assert.ok(res.ok, res.ok ? '' : formatFailure(res));
    });
  }

  test('regression: out-of-order stale state frame cannot roll back guest round or score', async () => {
    const clock = new VirtualClock();
    const rng = createRng(7);
    const transport = new FakeTransport({ clock, rng, config: { latencyMs: 10 } });

    const host = createSimClient({ transport, clock, role: 'host', rngSeed: 101 });
    host.$('name').value = 'Host';
    host.$('host').click();
    await flushMicrotasks();
    clock.advance(50);

    const code = host.state().code;
    const guest = createSimClient({
      transport,
      clock,
      role: 'guest',
      hash: `#${code}`,
      local: { 'sb:name': JSON.stringify('Guest') },
      rngSeed: 102,
    });
    await flushMicrotasks();
    clock.advance(200);
    assert.equal(guest.view(), 'race');

    // Capture a round-1 initial state snapshot from host storage.
    const staleMatch = host.getHostMatch(code);

    // Complete round 1 and advance to round 2.
    host.doSolve(4000);
    guest.doSolve(5000);
    clock.advance(200);
    clock.advance(600);
    host.$('next').click();
    guest.$('next').click();
    clock.advance(200);
    assert.equal(host.state().round, 2);
    assert.equal(guest.state().round, 2);
    assert.deepEqual(guest.getDomScores(), { me: 0, op: 1 });

    // Inject the stale round-1 state frame directly onto the active host->guest connection.
    const hostConn = [...host.createdPeers[0]._conns].find((c) => c.open);
    hostConn.send({ t: 'state', m: staleMatch, live: 'ready' });
    clock.advance(100);

    // Guest must remain on round 2 with score 0-1 (no rollback).
    assert.equal(guest.state().round, 2);
    assert.deepEqual(guest.getDomScores(), { me: 0, op: 1 });

    host.teardown();
    guest.teardown();
  });

  test('two guests racing to join simultaneously: exactly one wins, loser gets full, no swap or duplication', async () => {
    const clock = new VirtualClock();
    const rng = createRng(99);
    const transport = new FakeTransport({
      clock,
      rng,
      config: { latencyMs: 30, jitterMs: 20, duplicateRate: 0.2, reorderRate: 0.2 },
    });

    const host = createSimClient({ transport, clock, role: 'host', rngSeed: 201 });
    host.$('name').value = 'Host\u0007\u202e';
    host.$('host').click();
    await flushMicrotasks();
    clock.advance(50);

    const code = host.state().code;
    const hostUid = host.getUid();

    const g1 = createSimClient({
      transport,
      clock,
      role: 'guest',
      hash: `#${code}`,
      local: { 'sb:name': JSON.stringify('GuestOne') },
      rngSeed: 202,
    });
    const g2 = createSimClient({
      transport,
      clock,
      role: 'guest',
      hash: `#${code}`,
      local: { 'sb:name': JSON.stringify('GuestTwo') },
      rngSeed: 203,
    });
    await flushMicrotasks();
    clock.advance(2500);

    const m = host.getHostMatch(code);
    assert.equal(m.players[0], hostUid);
    assert.notEqual(m.players[1], null);
    assert.notEqual(m.players[0], m.players[1]);

    const winner = m.players[1] === g1.getUid() ? g1 : g2;
    const loser = winner === g1 ? g2 : g1;
    assert.equal(winner.view(), 'race');
    assert.equal(loser.view(), 'start');
    assert.equal(loser.$('conn').textContent, 'This race already has two players.');
    assert.equal(m.names[hostUid], 'Host');

    host.teardown();
    g1.teardown();
    g2.teardown();
  });

  for (const profileName of Object.keys(PROFILES)) {
    test(`race simulation profile "${profileName}" holds all invariants over ${SEEDS_PER_PROFILE} seeds`, async () => {
      for (let seed = 1; seed <= SEEDS_PER_PROFILE; seed++) {
        const res = await runMatch(profileName, seed);
        if (!res.ok) {
          assert.fail(formatFailure(res));
        }
      }
    });
  }
}
