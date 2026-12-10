import { load, save } from './storage.js';

export const DEFAULT_SETTINGS = {
  sound: true, names: false, words: 'steady', layout: 'full', view: 'UFR', mirror: 'auto', drillSet: 'faces', theme: 'soft',
};
export const THEMES = ['classic', 'soft', 'frost', 'daylight', 'arcade', 'studio'];
const VIEWS = ['UFR', 'UFL', 'UBR', 'UBL', 'DFR', 'DFL', 'DBR', 'DBL'];
const SETTING_VALUES = {
  sound: [true, false], names: [true, false], words: ['steady', 'flux'], layout: ['full', 'focus'],
  view: VIEWS, mirror: ['auto', 'off', ...VIEWS], drillSet: ['faces', 'all'],
  theme: THEMES,
};
function parseSettings(raw) {
  return Object.fromEntries(Object.entries(DEFAULT_SETTINGS).map(([key, fallback]) =>
    [key, isObject(raw) && SETTING_VALUES[key].includes(raw[key]) ? raw[key] : fallback]));
}
const HISTORY_LIMIT = 2000;

const makeId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const cleanName = (name) => String(name || '').trim().replace(/\s+/g, ' ').slice(0, 20) || 'player';
const newProfile = (name) => ({ id: makeId(), name: cleanName(name), created: Date.now(), onboarded: false, settings: { ...DEFAULT_SETTINGS }, records: [] });

// Storage is outside input: parse it here, once, so the rest of the game can trust a profile's shape.
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const MODES = ['sprint', 'zen', 'drill'];
const numbersOf = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => typeof v === 'number' && Number.isFinite(v)));

// Required fields match the records emitted by each mode; ratios are in [0, 1].
const RECORD_FIELDS = {
  sprint: ['time', 'wpm', 'acc', 'finesse', 'faults', 'turns'],
  zen: ['time', 'wpm', 'acc', 'finesse', 'turns', 'solves'],
  drill: ['time', 'wpm', 'acc', 'done', 'rate', 'streak', 'misses'],
};
const COUNTS = ['faults', 'turns', 'solves', 'done', 'streak', 'misses'];
const MAX_TIME = 86400;
const MAX_WPM = 400;
const MAX_DRILL_RATE = 600;
function parseRecord(r) {
  if (!isObject(r) || !MODES.includes(r.mode)) return null;
  for (const key of RECORD_FIELDS[r.mode]) {
    const v = r[key];
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) return null;
    if (['acc', 'finesse'].includes(key) && v > 1) return null;
    if (COUNTS.includes(key) && !Number.isSafeInteger(v)) return null;
  }
  if (r.time <= 0 || r.time > MAX_TIME || r.wpm > MAX_WPM) return null;
  if (r.mode === 'sprint' && (r.time < 1 || r.turns < 1 || r.faults > r.turns || r.turns / r.time > 10)) return null;
  if (r.mode === 'zen' && (r.time < 0.5 || (r.solves > 0 && (r.turns < r.solves || r.time / r.solves < 1)) || (r.turns > 0 && r.turns / r.time > 10))) return null;
  if (r.mode === 'drill' && (r.time < 0.5 || r.done < 1 || r.streak > r.done || r.rate > MAX_DRILL_RATE)) return null;
  const rec = { ...numbersOf(r), mode: r.mode };
  if (isObject(r.segments)) rec.segments = Object.fromEntries(Object.entries(numbersOf(r.segments)).filter(([key, v]) => ['cross', 'f2l', 'oll', 'pll'].includes(key) && v >= 0 && v <= r.time));
  return rec;
}

function parseProfile(id, p) {
  if (!isObject(p)) return null;
  return {
    id,
    name: cleanName(typeof p.name === 'string' ? p.name : ''),
    created: typeof p.created === 'number' ? p.created : 0,
    onboarded: p.onboarded === true || p.played === true,
    settings: parseSettings(p.settings),
    records: Array.isArray(p.records) ? p.records.map(parseRecord).filter(Boolean) : [],
  };
}

const FORBIDDEN_IDS = new Set(['__proto__', 'constructor', 'prototype']);

function parseBlob(raw) {
  const parsed = Object.create(null);
  if (isObject(raw) && isObject(raw.profiles)) {
    for (const [id, p] of Object.entries(raw.profiles)) {
      if (!id || FORBIDDEN_IDS.has(id)) continue;
      const profile = parseProfile(id, p);
      if (profile) parsed[id] = profile;
    }
  }
  if (!Object.keys(parsed).length) return null;
  const active = isObject(raw) ? raw.active : undefined;
  return { active: typeof active === 'string' && Object.hasOwn(parsed, active) ? active : Object.keys(parsed)[0], profiles: parsed };
}

// Parsed profiles from storage, or null when nothing usable is stored.
function readStored() {
  return parseBlob(load('profiles', null));
}

const isBlankDefault = (d) => {
  const list = Object.values(d.profiles);
  if (list.length !== 1) return false;
  const only = list[0];
  return !only.onboarded && only.records.length === 0 && only.name === 'player';
};
const recordSlot = (r) => (typeof r.at === 'number' && Number.isFinite(r.at) ? `at:${r.at}:${r.mode}` : `val:${r.mode}:${r.time}:${r.turns ?? r.done ?? ''}`);
function isBetterRecord(candidate, current) {
  if (candidate.mode !== current.mode) return false;
  if (candidate.mode === 'sprint') return candidate.time < current.time;
  if (candidate.mode === 'zen') return candidate.solves > current.solves || (candidate.solves === current.solves && candidate.time < current.time);
  if (candidate.mode === 'drill') return candidate.rate > current.rate || (candidate.rate === current.rate && candidate.done > current.done);
  return false;
}
function bestByMode(records) {
  const best = {};
  for (const r of records) {
    if (!best[r.mode] || isBetterRecord(r, best[r.mode])) best[r.mode] = r;
  }
  return best;
}
function incomingDelta(existing, incoming) {
  const existingSlots = new Set(existing.map(recordSlot));
  const seen = new Set();
  const added = [];
  for (const r of incoming) {
    const k = recordSlot(r);
    if (existingSlots.has(k) || seen.has(k)) continue;
    seen.add(k);
    added.push(r);
  }
  const best = bestByMode(existing);
  const beatsBest = added.some((r) => best[r.mode] && isBetterRecord(r, best[r.mode]));
  return { added, beatsBest };
}
function mergeRecords(existing, incoming) {
  const bySlot = new Map();
  for (const r of existing) bySlot.set(recordSlot(r), r);
  for (const r of incoming) {
    const k = recordSlot(r);
    // Existing runs are never overwritten by an import.
    if (!bySlot.has(k)) bySlot.set(k, r);
  }
  const merged = [...bySlot.values()].sort((a, b) => (a.at || 0) - (b.at || 0));
  if (merged.length > HISTORY_LIMIT) {
    // Preserve each mode's personal best record when trimming oldest entries.
    const keep = new Set(Object.values(bestByMode(merged)));
    let drop = merged.length - HISTORY_LIMIT;
    const trimmed = [];
    for (const r of merged) {
      if (drop > 0 && !keep.has(r)) { drop--; continue; }
      trimmed.push(r);
    }
    return trimmed;
  }
  return merged;
}

let data = readStored();
if (!data) {
  const first = newProfile('player');
  data = { active: first.id, profiles: { [first.id]: first } };
}
// After a failed save (storage full or blocked) memory is newer than storage, so don't re-read it.
let saved = true;
const persist = () => { saved = save('profiles', data); };
persist();

// Another tab may have saved since this one loaded. Every change starts from what is
// stored now, so two open tabs add to each other's runs instead of overwriting them.
// The tab keeps its own active profile unless the other tab deleted it.
function change(fn) {
  const stored = saved ? readStored() : null;
  if (stored) data = { active: Object.hasOwn(stored.profiles, data.active) ? data.active : stored.active, profiles: stored.profiles };
  const result = fn();
  persist();
  return result;
}

const listeners = [];
globalThis.addEventListener?.('storage', (e) => {
  if (e.key !== null && e.key !== 'cubetype:profiles') return;
  if (!saved) return; // Memory holds runs storage never got.
  const stored = readStored();
  if (!stored) return;
  data = { active: Object.hasOwn(stored.profiles, data.active) ? data.active : stored.active, profiles: stored.profiles };
  for (const fn of listeners) fn();
});

export const profiles = {
  list: () => Object.values(data.profiles).sort((a, b) => a.created - b.created),
  active: () => data.profiles[data.active],
  // Runs after another tab saves; the in-memory profiles are already fresh.
  onExternalChange(fn) { listeners.push(fn); },
  select(id) { change(() => { if (data.profiles[id]) data.active = id; }); },
  create(name) { return change(() => { const p = newProfile(name); data.profiles[p.id] = p; data.active = p.id; return p; }); },
  rename(id, name) { change(() => { if (data.profiles[id]) data.profiles[id].name = cleanName(name); }); },
  remove(id) {
    return change(() => {
      if (Object.keys(data.profiles).length <= 1 || !data.profiles[id]) return false;
      delete data.profiles[id];
      if (data.active === id) data.active = profiles.list()[0].id;
      return true;
    });
  },
  setting(key, value) { change(() => { profiles.active().settings[key] = value; }); },
  markOnboarded(done = true) { change(() => { profiles.active().onboarded = done; }); },
  addRecord(record) {
    change(() => {
      const recs = profiles.active().records;
      recs.push({ ...record, at: Date.now() });
      if (recs.length > HISTORY_LIMIT) recs.splice(0, recs.length - HISTORY_LIMIT);
    });
  },
  exportData() {
    const out = {};
    for (const [id, p] of Object.entries(data.profiles)) {
      out[id] = {
        id: p.id, name: p.name, created: p.created, onboarded: p.onboarded,
        settings: { ...p.settings },
        records: p.records.map((r) => (r.segments ? { ...r, segments: { ...r.segments } } : { ...r })),
      };
    }
    return { version: 1, active: data.active, profiles: out };
  },
  previewImport(raw) {
    const incoming = parseBlob(raw);
    if (!incoming) return { ok: false, profiles: [], totalRecords: 0 };
    const blank = isBlankDefault(data);
    const list = Object.values(incoming.profiles).map((p) => {
      if (!blank && Object.hasOwn(data.profiles, p.id)) {
        const cur = data.profiles[p.id];
        const { added, beatsBest } = incomingDelta(cur.records, p.records);
        return {
          id: p.id,
          name: cur.name,
          existing: true,
          adds: added.length,
          beatsBest,
          solves: p.records.filter((r) => r.mode === 'sprint').length,
          total: p.records.length,
        };
      }
      return {
        id: p.id,
        name: p.name,
        existing: false,
        adds: p.records.length,
        beatsBest: false,
        solves: p.records.filter((r) => r.mode === 'sprint').length,
        total: p.records.length,
      };
    });
    const totalRecords = list.reduce((sum, p) => sum + p.total, 0);
    return { ok: true, profiles: list, totalRecords };
  },
  importData(raw) {
    const incoming = parseBlob(raw);
    if (!incoming) return { ok: false, imported: 0, records: 0, separated: 0 };
    return change(() => {
      const entries = Object.entries(incoming.profiles);
      const records = entries.reduce((sum, [, p]) => sum + p.records.length, 0);
      let separated = 0;
      if (isBlankDefault(data)) {
        data = incoming;
      } else {
        for (const [id, p] of entries) {
          if (Object.hasOwn(data.profiles, id)) {
            const cur = data.profiles[id];
            const { added, beatsBest } = incomingDelta(cur.records, p.records);
            if (beatsBest) {
              let sepId = makeId();
              while (Object.hasOwn(data.profiles, sepId)) sepId = makeId();
              const base = cur.name.slice(0, 9).trim() || 'player';
              data.profiles[sepId] = { ...p, id: sepId, name: cleanName(`${base} (imported)`), created: Date.now() };
              separated++;
            } else {
              cur.onboarded = cur.onboarded || p.onboarded;
              cur.records = mergeRecords(cur.records, added);
            }
          } else {
            data.profiles[id] = p;
          }
        }
      }
      return { ok: true, imported: entries.length, records, separated };
    });
  },
};
