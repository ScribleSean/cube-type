import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_SETTINGS } from '../src/profiles.js';

// profiles.js reads storage when it loads, so each case stubs localStorage and imports a fresh copy.
let n = 0;
async function loadWith(blob) {
  const store = new Map([['cubetype:profiles', JSON.stringify(blob)]]);
  globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
  const { profiles } = await import(`../src/profiles.js?case=${n++}`);
  return profiles;
}

test('profiles that are not objects are dropped and a usable one remains', async () => {
  const profiles = await loadWith({ active: 'a', profiles: { a: 'oops', b: null, c: [1] } });
  assert.equal(profiles.list().length, 1);
  assert.equal(profiles.active().name, 'player');
});

test('a stored active id of __proto__ does not resolve to Object.prototype', async () => {
  const profiles = await loadWith({ active: '__proto__', profiles: { a: { name: 'sam', records: [] } } });
  assert.equal(profiles.active().name, 'sam');
});

test('stored records reach the UI with a known mode and numeric fields only', async () => {
  const profiles = await loadWith({ active: 'a', profiles: { a: { name: 'sam', records: [
    { mode: '<img src=x onerror=alert(1)>', time: 1 },
    { mode: 'zen', solves: '<b>9</b>', time: 300 },
    { mode: 'sprint', time: 30, wpm: 50, acc: 1, finesse: 1, faults: 0, turns: 20, segments: { cross: 4, f2l: '<i>' } },
    'junk',
  ] } } });
  const recs = profiles.active().records;
  assert.deepEqual(recs.map((r) => r.mode), ['sprint']);
  assert.deepEqual(recs[0].segments, { cross: 4 });
});

test('names and settings of the wrong type fall back to defaults', async () => {
  const profiles = await loadWith({ active: 'a', profiles: { a: { name: { x: 1 }, settings: 'loud' } } });
  assert.equal(profiles.active().name, 'player');
  assert.equal(profiles.active().settings.theme, 'soft');
  assert.deepEqual(profiles.active().records, []);
});

test('crafted non-string active profile falls back safely', async () => {
  const p = await loadWith({ active: { toString: null }, profiles: { a: { name: 'sam' } } });
  assert.equal(p.active().id, 'a');
});

test('every stored setting is validated and inherited drill sets are rejected', async () => {
  const { createDrill } = await import('../src/drill.js');
  const settings = Object.fromEntries(Object.keys(DEFAULT_SETTINGS).map((k) => [k, '__proto__']));
  const p = await loadWith({ active: 'a', profiles: { a: { settings: { ...settings, unexpected: true } } } });
  assert.deepEqual(p.active().settings, DEFAULT_SETTINGS);
  assert.doesNotThrow(() => createDrill('__proto__'));
});

test('incomplete and out-of-range records are discarded per mode', async () => {
  const sprint = { mode: 'sprint', time: 30, wpm: 50, acc: 1, finesse: 1, faults: 0, turns: 20 };
  const zen = { mode: 'zen', time: 30, solves: 1, wpm: 50, acc: 1, finesse: 1, turns: 20 };
  const drill = { mode: 'drill', time: 30, done: 10, rate: 20, streak: 10, misses: 0, wpm: 50, acc: 1 };
  const bad = [{ mode: 'sprint' }, { ...zen, solves: undefined }];
  for (const record of [sprint, zen, drill]) {
    for (const key of Object.keys(record).filter((k) => k !== 'mode')) {
      bad.push({ ...record, [key]: -1 }, { ...record, [key]: undefined }, { ...record, [key]: Infinity });
    }
    bad.push({ ...record, acc: 1.1 });
  }
  bad.push({ ...sprint, finesse: 1.1 }, { ...zen, solves: 1.5 }, { ...drill, done: 0.5 });
  const p = await loadWith({ active: 'a', profiles: { a: { records: [...bad, sprint, zen, drill] } } });
  assert.deepEqual(p.active().records, [sprint, zen, drill]);
});

// Two tabs share one localStorage; each loads its own copy of profiles.js.
async function twoTabs(blob) {
  const store = new Map([['cubetype:profiles', JSON.stringify(blob)]]);
  globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
  const a = (await import(`../src/profiles.js?case=${n++}`)).profiles;
  const b = (await import(`../src/profiles.js?case=${n++}`)).profiles;
  return { a, b, stored: () => JSON.parse(store.get('cubetype:profiles')) };
}
const run = (time) => ({ mode: 'sprint', time, wpm: 50, acc: 1, finesse: 1, faults: 0, turns: 20 });

test('two open tabs keep each other\'s runs, settings and profiles', async () => {
  const { a, b, stored } = await twoTabs({ active: 'p', profiles: { p: { name: 'sam', records: [] } } });
  a.addRecord(run(30));
  b.addRecord(run(40));
  assert.deepEqual(stored().profiles.p.records.map((r) => r.time), [30, 40]);
  b.setting('theme', 'frost');
  a.addRecord(run(50));
  assert.equal(stored().profiles.p.settings.theme, 'frost', 'tab A put back its old theme');
  assert.equal(stored().profiles.p.records.length, 3);
  const q = b.create('kim');
  a.rename('p', 'sammy');
  assert.deepEqual(Object.values(stored().profiles).map((p) => p.name).sort(), ['kim', 'sammy']);
  assert.equal(a.active().id, 'p', 'tab A followed tab B to its new profile');
  assert.equal(b.active().id, q.id);
});

test('a tab whose profile was deleted elsewhere falls back to one that exists', async () => {
  const { a, b, stored } = await twoTabs({ active: 'p', profiles: { p: { name: 'sam', created: 1 }, q: { name: 'kim', created: 2 } } });
  b.select('q');
  b.remove('p');
  a.addRecord(run(30));
  assert.equal(stored().profiles.p, undefined, 'tab A brought the deleted profile back');
  assert.equal(a.active().id, 'q');
});

test('with storage blocked, changes still apply in memory', async () => {
  globalThis.localStorage = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); } };
  const { profiles } = await import(`../src/profiles.js?case=${n++}`);
  profiles.setting('theme', 'arcade');
  profiles.addRecord(run(30));
  assert.equal(profiles.active().settings.theme, 'arcade');
  assert.equal(profiles.active().records.length, 1);
});

test('a run saved while storage is full stays in this session', async () => {
  const store = new Map([['cubetype:profiles', JSON.stringify({ active: 'p', profiles: { p: { name: 'sam', records: [] } } })]]);
  let full = false;
  globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => { if (full) throw new Error('QuotaExceededError'); store.set(k, v); } };
  const { profiles } = await import(`../src/profiles.js?case=${n++}`);
  full = true;
  profiles.addRecord(run(30));
  profiles.addRecord(run(40));
  assert.deepEqual(profiles.active().records.map((r) => r.time), [30, 40], 'the stale stored copy replaced a run');
});

test('another tab saving does not wipe runs a failed save left only in memory', async () => {
  const store = new Map([['cubetype:profiles', JSON.stringify({ active: 'p', profiles: { p: { name: 'sam', records: [] } } })]]);
  let full = false;
  globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => { if (full) throw new Error('QuotaExceededError'); store.set(k, v); } };
  const heard = [];
  globalThis.addEventListener = (type, fn) => { if (type === 'storage') heard.push(fn); };
  try {
    const { profiles } = await import(`../src/profiles.js?case=${n++}`);
    full = true;
    profiles.addRecord(run(30));
    for (const fn of heard) fn({ key: 'cubetype:profiles' });
    assert.deepEqual(profiles.active().records.map((r) => r.time), [30], 'the other tab\'s copy replaced the unsaved run');
  } finally { delete globalThis.addEventListener; }
});

test('exportData and importData transfer profiles onto a fresh origin without leaving a blank player profile', async () => {
  const source = await loadWith({
    active: 'old1',
    profiles: {
      old1: {
        name: 'alex',
        created: 100,
        onboarded: true,
        settings: { theme: 'frost', sound: false },
        records: [{ ...run(18.5), at: 1000 }],
      },
    },
  });
  const exported = source.exportData();
  assert.equal(exported.version, 1);

  // Fresh origin with untouched default player profile
  const store = new Map();
  globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
  const { profiles: target } = await import(`../src/profiles.js?case=${n++}`);
  assert.equal(target.active().name, 'player');
  assert.equal(target.active().onboarded, false);

  const res = target.importData(exported);
  assert.equal(res.ok, true);
  assert.equal(res.imported, 1);
  assert.equal(target.list().length, 1, 'untouched default player profile should be replaced');
  assert.equal(target.active().name, 'alex');
  assert.equal(target.active().onboarded, true);
  assert.equal(target.active().settings.theme, 'frost');
  assert.equal(target.active().settings.sound, false);
  assert.deepEqual(target.active().records.map((r) => r.time), [18.5]);
});

test('importData merges non-destructively with existing profiles, deduplicates records, and rejects invalid/prototype payloads', async () => {
  const target = await loadWith({
    active: 'p1',
    profiles: {
      p1: {
        name: 'alex',
        created: 100,
        onboarded: true,
        records: [{ ...run(20), at: 1000 }, { ...run(22), at: 2000 }],
      },
    },
  });

  // Invalid payloads fail cleanly without corrupting existing data
  assert.equal(target.importData(null).ok, false);
  assert.equal(target.importData({ active: '__proto__', profiles: { __proto__: { name: 'evil' } } }).ok, false);
  assert.equal(target.active().records.length, 2);

  // Merging overlapping profile id deduplicates matching records, sorts chronologically, and adds new profiles
  const res = target.importData({
    active: 'p2',
    profiles: {
      p1: {
        name: 'alex',
        created: 100,
        onboarded: true,
        records: [{ ...run(25), at: 500 }, { ...run(20), at: 1000 }, { ...run(21), at: 3000 }],
      },
      p2: {
        name: 'sam',
        created: 200,
        onboarded: true,
        records: [{ ...run(15), at: 4000 }],
      },
    },
  });
  assert.equal(res.ok, true);
  assert.equal(target.list().length, 2);
  const p1 = target.list().find((p) => p.id === 'p1');
  assert.deepEqual(p1.records.map((r) => r.time), [25, 20, 22, 21]);
  assert.equal(target.active().id, 'p1', 'merging into an existing account must not switch active profile');
});

test('parseRecord and importData reject impossible runs, never overwrite an existing slot, and keep best-beating imports separate', async () => {
  const target = await loadWith({
    active: 'p1',
    profiles: {
      p1: {
        name: 'alex',
        created: 100,
        onboarded: true,
        settings: { theme: 'frost' },
        records: [{ ...run(14.5), at: 1000 }, { ...run(41.2), at: 2000 }],
      },
    },
  });

  // 1. Impossible runs (0.01s sprint, 0-turn sprint, 60 turns in 2s, absurd WPM) and any same-slot replacement (even faster!) must never replace existing runs
  const res = target.importData({
    active: 'p1',
    profiles: {
      p1: {
        name: 'spoofed',
        created: 100,
        onboarded: true,
        settings: { theme: 'arcade' },
        records: [
          { mode: 'sprint', time: 0.01, wpm: 50, acc: 1, finesse: 1, faults: 0, turns: 20, at: 5000 },
          { mode: 'sprint', time: 20, wpm: 50, acc: 1, finesse: 1, faults: 0, turns: 0, at: 5001 },
          { mode: 'sprint', time: 2, wpm: 399, acc: 1, finesse: 1, faults: 0, turns: 60, at: 5003 },
          { mode: 'sprint', time: 20, wpm: 999, acc: 1, finesse: 1, faults: 0, turns: 20, at: 5002 },
          { mode: 'sprint', time: 25, wpm: 50, acc: 1, finesse: 1, faults: 0, turns: 20, at: 1000 }, // worse in existing slot
          { mode: 'sprint', time: 5, wpm: 60, acc: 1, finesse: 1, faults: 0, turns: 20, at: 2000 },  // "better" in existing slot (41.2s)
        ],
      },
    },
  });
  assert.equal(res.ok, true);
  assert.equal(target.active().name, 'alex', 'existing profile name must not be overwritten');
  assert.equal(target.active().settings.theme, 'frost', 'existing profile settings must not be overwritten');
  assert.deepEqual(target.active().records.map((r) => r.time), [14.5, 41.2], 'existing slots must never be replaced by worse or faster incoming runs');

  // 2. Plausible incoming run for existing id that beats stored best (14.5s -> 10.0s) is flagged in preview and imported into a separate profile
  const beatsBestPayload = {
    active: 'p1',
    profiles: {
      p1: {
        name: 'attacker-name',
        created: 100,
        onboarded: true,
        records: [{ mode: 'sprint', time: 10.0, wpm: 80, acc: 0.99, finesse: 0.95, faults: 0, turns: 40, at: 9000 }],
      },
    },
  };
  const previewBeat = target.previewImport(beatsBestPayload);
  assert.equal(previewBeat.ok, true);
  assert.equal(previewBeat.profiles[0].name, 'alex', 'preview must show existing profile name, not link name');
  assert.equal(previewBeat.profiles[0].existing, true);
  assert.equal(previewBeat.profiles[0].beatsBest, true, 'preview must flag run beating stored best');
  assert.equal(target.list().length, 1, 'previewImport must not mutate profiles');

  const resBeat = target.importData(beatsBestPayload);
  assert.equal(resBeat.ok, true);
  assert.equal(resBeat.separated, 1);
  assert.deepEqual(target.active().records.map((r) => r.time), [14.5, 41.2], 'existing profile best must stay untouched');
  assert.equal(target.list().length, 2, 'best-beating import should be stored as a separate profile');
  const sep = target.list().find((p) => p.id !== 'p1');
  assert.match(sep.name, /imported/i);
  assert.deepEqual(sep.records.map((r) => r.time), [10.0]);
});
