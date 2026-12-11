// What a result card says, worked out from a finished run or race. No DOM here, so it runs under Node.
// A card carries only what the results screen already shows. The link it is shared with is the plain
// site address: no room code, no name, no result in the URL.
export const SITE = 'cube.arackal.org';
export const SITE_URL = `https://${SITE}/`;
export const RACE_URL = `${SITE_URL}race/`;

const DASH = '–';
const okTime = (s) => typeof s === 'number' && Number.isFinite(s) && s > 0;
const count = (n) => (Number.isFinite(n) && n >= 0 ? String(Math.round(n)) : DASH);
const percent = (x) => (Number.isFinite(x) ? Math.round(x * 100) + '%' : DASH);

// Hundredths of a second as the race timer writes them: a minute or more reads as m:ss.cc.
function clock(cs) {
  const m = Math.floor(cs / 6000), s = ((cs % 6000) / 100).toFixed(2);
  return m ? `${m}:${s.padStart(5, '0')}` : s;
}
// Solo times are seconds to two places, exactly as the results sheet shows them (75.23, not 1:15.23).
export const formatSeconds = (s) => (okTime(s) ? s.toFixed(2) : 'DNF');
// Race times are cut to hundredths, not rounded, as the race timer shows them.
export function formatMs(ms) {
  if (ms == null) return DASH;
  return okTime(ms) ? clock(Math.floor(ms / 10)) : 'DNF';
}

/** A solo run (the object the results screen gets) as a card: one big number and up to three small ones. */
export function soloCard(run, { best = false } = {}) {
  const mode = ['sprint', 'zen', 'drill'].includes(run?.mode) ? run.mode : 'sprint';
  const wpm = { label: 'wpm', value: count(run?.wpm) }, acc = { label: 'acc', value: percent(run?.acc) };
  let hero, stats;
  if (mode === 'drill') {
    hero = { label: 'moves / min', value: count(run.rate) };
    stats = [{ label: 'moves', value: count(run.done) }, wpm, acc];
  } else if (mode === 'zen') {
    hero = { label: 'time', value: formatSeconds(run.time) };
    stats = [{ label: 'solves', value: count(run.solves) }, wpm, acc];
  } else {
    hero = { label: 'time', value: formatSeconds(run?.time) };
    stats = [wpm, { label: 'moves', value: count(run?.turns) }, acc];
  }
  const said = stats.filter((s) => s.value !== DASH).map((s) => `${s.value} ${s.label}`).join(', ');
  return {
    kind: 'solo', mode, best: !!best, hero, stats, site: SITE, url: SITE_URL,
    alt: `cube·type ${mode} result${best ? ', new best' : ''}: ${hero.label} ${hero.value}${said ? ', ' + said : ''}.`,
    file: `cube-type-${mode}`,
  };
}

const cleanName = (n, fallback) => (typeof n === 'string' && n.trim() ? n.trim() : fallback);

/**
 * A finished 1v1 as a card. `result` is what the race page hands over:
 * { names: [mine, theirs], rounds: [{ times: [ms | Infinity | null, ...], plus: [bool, bool] }] }.
 * Infinity is a DNF. A round counts once both times are in; equal hundredths tie, as in the race rules.
 */
export function raceCard(result) {
  const names = [cleanName(result?.names?.[0], 'Player 1'), cleanName(result?.names?.[1], 'Player 2')];
  const wins = [0, 0], best = [null, null], seen = [false, false];
  let ties = 0, played = 0;
  for (const round of Array.isArray(result?.rounds) ? result.rounds : []) {
    const t = Array.isArray(round?.times) ? round.times : [];
    [0, 1].forEach((i) => {
      if (t[i] == null) return;
      seen[i] = true;
      if (okTime(t[i]) && (!best[i] || t[i] < best[i].ms)) best[i] = { ms: t[i], plus: !!round.plus?.[i] };
    });
    if (t[0] == null || t[1] == null) continue;
    played++;
    const [a, b] = t.map((ms) => (okTime(ms) ? Math.floor(ms / 10) : Infinity));
    if (a === b) ties++; else wins[a < b ? 0 : 1]++;
  }
  const winner = wins[0] === wins[1] ? null : wins[0] > wins[1] ? 0 : 1;
  const players = names.map((name, i) => ({
    name, score: String(wins[i]), winner: winner === i,
    best: best[i] ? formatMs(best[i].ms) + (best[i].plus ? '+' : '') : seen[i] ? 'DNF' : DASH,
  }));
  const scoreLine = `${wins[0]}${DASH}${wins[1]}`;
  const rounds = `${played} ${played === 1 ? 'round' : 'rounds'}${ties ? ` · ${ties} ${ties === 1 ? 'tie' : 'ties'}` : ''}`;
  const verdict = winner === null ? `${names[0]} and ${names[1]} tied ${scoreLine}` : `${names[winner]} beat ${names[1 - winner]} ${wins[winner]}${DASH}${wins[1 - winner]}`;
  return {
    kind: 'race', players, winner, tie: winner === null, scoreLine, rounds, site: SITE, url: RACE_URL,
    alt: `cube·type 1v1 race result: ${verdict} over ${rounds}. Best times: ${players.map((p) => `${p.name} ${p.best}`).join(', ')}.`,
    file: 'cube-type-race',
  };
}

const graphemes = (s) => {
  if (typeof Intl !== 'undefined' && Intl.Segmenter) return Array.from(new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(s), (x) => x.segment);
  return Array.from(s);
};

/**
 * Fits one line of text into `maxWidth`. Shrinks from `max` toward `min` first; if it is still too wide at
 * `min`, cuts whole characters from the end and adds an ellipsis. `measure(text, size)` returns a width.
 * Returns { text, size, width, cut }.
 */
export function fitText(measure, text, maxWidth, { max, min = max, step = 2 } = {}) {
  const s = String(text ?? '');
  for (let size = max; size >= min; size -= step) {
    const width = measure(s, size);
    if (width <= maxWidth) return { text: s, size, width, cut: false };
  }
  const parts = graphemes(s);
  let lo = 0, hi = parts.length - 1; // the most characters that fit beside the ellipsis
  const cutTo = (n) => parts.slice(0, n).join('').trimEnd() + '…';
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (measure(cutTo(mid), min) <= maxWidth) lo = mid; else hi = mid - 1;
  }
  const out = cutTo(lo);
  return { text: out, size: min, width: measure(out, min), cut: true };
}
