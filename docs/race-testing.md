# 1v1 Race Network Simulation Testing

The 1v1 race (`race/race-core.js` + `race/race.js`) runs host and guest logic directly in Node over a deterministic fake PeerJS transport (`test/helpers/race-sim.js`). Both clients share a single virtual clock and a seeded Mulberry32 PRNG, with zero real timers, sleeps, or network I/O.

## Running the simulation

Run just the simulation suite (200 seeds per profile across 5 profiles, 1,000 full first-to-3 matches):

```bash
node --test test/race-sim.test.js
```

Run the full repository test suite (which includes `test/race-sim.test.js`):

```bash
npm test
```

Adjust the number of seeds per profile with `RACE_SIM_SEEDS`:

```bash
RACE_SIM_SEEDS=500 node --test test/race-sim.test.js
```

## Named profiles

Profiles live in `PROFILES` in `test/helpers/race-sim.js`:

| Profile | What it exercises |
| --- | --- |
| `clean` | Low latency (10 ms +/- 5 ms), no faults. Baseline sanity across 200 matches. |
| `mobile-3G-like` | High latency and jitter (180 ms +/- 120 ms), occasional duplication, reordering, one-sided disconnects, and racing guests. |
| `lossy` | 25% packet loss, 20% duplication, 25% reordering, plus occasional disconnects and racing guests. |
| `flapping` | Frequent one-sided disconnects (55%) and silent blackhole drops (35%) with automatic reconnects, plus racing guests. |
| `reload-mid-round` | Frequent guest and host page reloads mid-round (35% each) with `unavailable-id` broker hold-off and racing guests. |

## Invariants checked

`checkInvariants()` in `test/helpers/race-sim.js` verifies after every step and after messages settle:

1. **Score agreement**: Once messages settle, host and guest DOM scores, round number, and view (`race` / `over`) match the host model.
2. **No double-counted rounds**: Each round contributes at most one win, scores never regress or jump by more than 1, and summary tables have no duplicate round rows.
3. **No lost or altered solves**: Every solve recorded by either player appears intact (`ms` and `pen`) on the host once settled, even under loss, duplication, reordering, disconnects, or reloads.
4. **Match ends at 3**: `champion()` is null below 3 wins, never exceeds 3, and both sides enter the `over` view exactly when someone reaches 3.
5. **No player swap or duplication**: `players[0]` stays the host, `players[1]` stays the joined guest, `players[0] !== players[1]`, and a racing second guest is rejected as full.
6. **Sanitized names**: Host and guest names in match state and rendered DOM never contain control/BiDi characters or exceed 20 characters.

## Adding a profile

Add a new entry to `PROFILES` in `test/helpers/race-sim.js`. `test/race-sim.test.js` automatically runs every key in `PROFILES` for `SEEDS_PER_PROFILE` seeds:

```js
'high-jitter': {
  latencyMs: 250,
  jitterMs: 200,
  lossRate: 0.05,
  duplicateRate: 0.1,
  duplicateDelayMs: 120,
  reorderRate: 0.3,
  reorderDelayMs: 300,
  disconnectChance: 0.2,
  silentDropChance: 0.1,
  guestReloadChance: 0.1,
  hostReloadChance: 0.1,
  racingGuestChance: 0.15,
  unavailableIdHoldMs: 1000,
},
```

All fault keys default to `0` if omitted (except `duplicateDelayMs`, `reorderDelayMs`, `connectDelayMs`, and `peerOpenDelayMs`, which inherit from `DEFAULT_FAULT_CONFIG`).

## Replaying a failing seed

When a seed fails, the test output prints the profile name, seed number, violated invariant, detail, and the last 25 trace events. Replay that exact match on its own with:

```bash
RACE_SIM_PROFILE=lossy RACE_SIM_SEED=22 node --test test/race-sim.test.js
```

Because both the transport fault injection and player actions use the seeded PRNG on the virtual clock, replaying the same `(profile, seed)` reproduces the exact event sequence deterministically. Once fixed, add the `(profile, seed)` pair to `PINNED_REGRESSIONS` in `test/race-sim.test.js`.
