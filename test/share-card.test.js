import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { soloCard, raceCard, fitText, formatSeconds, formatMs, SITE, SITE_URL, RACE_URL } from '../src/share/model.js';
import { SIZES, DEFAULT_THEME, drawCard, renderCard, safeBox, cardColors, contrast, legible } from '../src/share/card.js';
import { createShare, shareHtml, loadedFonts } from '../src/share/panel.js';
import { THEMES } from '../src/profiles.js';

// All results here are made up.
const SPRINT = { mode: 'sprint', time: 24.314, wpm: 61.6, acc: 0.981, turns: 58, finesse: 0.9, faults: 2 };
const RACE = { names: ['Mira', 'Tobias'], rounds: [{ times: [14210, 15480] }, { times: [16020, 13950] }, { times: [13370, 14890] }, { times: [15110, 15640] }] };
const LONG = 'WWWWWWWWWWWWWWWWWWWW'; // 20 wide letters: the longest name the race allows

// A canvas context that measures every character as 0.62 of the font size (wider than the real fonts'
// digits and average letters) and records what is drawn.
function fakeContext() {
  const calls = [];
  return {
    font: '', fillStyle: '', strokeStyle: '', textAlign: '', textBaseline: '', lineJoin: '', lineWidth: 0, calls,
    measureText(t) { return { width: [...String(t)].length * Number(/(\d+(?:\.\d+)?)px/.exec(this.font)[1]) * 0.62 }; },
    fillText(text, x, y) { calls.push({ op: 'text', text, x, y, font: this.font, color: this.fillStyle }); },
    fillRect(x, y, w, h) { calls.push({ op: 'rect', x, y, w, h, color: this.fillStyle }); },
    beginPath() {}, moveTo() {}, lineTo() {}, closePath() {}, stroke() {},
    fill() { calls.push({ op: 'fill', color: this.fillStyle }); },
  };
}
const draw = (model, key) => { const ctx = fakeContext(); return { ctx, placed: drawCard(ctx, model, SIZES[key]) }; };
const texts = (placed) => placed.map((p) => p.text);

test('times read as the results screens show them', () => {
  assert.equal(formatSeconds(24.314), '24.31');
  assert.equal(formatSeconds(12.826), (12.826).toFixed(2), 'solo times are written as the results sheet writes them');
  assert.equal(formatSeconds(243.5), '243.50', 'a solo time over a minute stays in seconds, as on the sheet');
  assert.equal(formatSeconds(59.999), '60.00');
  for (const bad of [0, -1, NaN, Infinity, null, undefined, '12']) assert.equal(formatSeconds(bad), 'DNF');
  assert.equal(formatMs(11009), '11.00', 'race times are cut to hundredths, like the race timer');
  assert.equal(formatMs(61230), '1:01.23');
  assert.equal(formatMs(Infinity), 'DNF');
  assert.equal(formatMs(null), '–');
});

test('a sprint card carries the time, wpm, moves, mode and the site address', () => {
  const card = soloCard(SPRINT, { best: true });
  assert.deepEqual(card.hero, { label: 'time', value: '24.31' });
  assert.deepEqual(card.stats, [{ label: 'wpm', value: '62' }, { label: 'moves', value: '58' }, { label: 'acc', value: '98%' }]);
  assert.equal(card.mode, 'sprint');
  assert.equal(card.best, true);
  assert.equal(card.site, 'cube.arackal.org');
  assert.equal(card.alt, 'cube·type sprint result, new best: time 24.31, 62 wpm, 58 moves, 98% acc.');
  assert.equal(card.file, 'cube-type-sprint');
});

test('zen and drill cards show their own numbers; missing numbers become a dash, a missing time a DNF', () => {
  const zen = soloCard({ mode: 'zen', time: 243.5, solves: 7, wpm: 48, acc: 0.96 });
  assert.equal(zen.hero.value, '243.50');
  assert.deepEqual(zen.stats.map((s) => `${s.label} ${s.value}`), ['solves 7', 'wpm 48', 'acc 96%']);
  const drill = soloCard({ mode: 'drill', rate: 71.4, done: 120, wpm: 55, acc: 0.99 });
  assert.deepEqual(drill.hero, { label: 'moves / min', value: '71' });
  assert.deepEqual(drill.stats.map((s) => `${s.label} ${s.value}`), ['moves 120', 'wpm 55', 'acc 99%']);
  const empty = soloCard({ mode: 'nonsense' });
  assert.equal(empty.mode, 'sprint');
  assert.equal(empty.hero.value, 'DNF');
  assert.deepEqual(empty.stats.map((s) => s.value), ['–', '–', '–']);
  assert.equal(empty.alt, 'cube·type sprint result: time DNF.');
  assert.equal(soloCard(null).hero.value, 'DNF');
});

test('a race card carries both names, the score line and best times', () => {
  const card = raceCard(RACE);
  assert.deepEqual(card.players, [
    { name: 'Mira', score: '3', winner: true, best: '13.37' },
    { name: 'Tobias', score: '1', winner: false, best: '13.95' },
  ]);
  assert.equal(card.scoreLine, '3–1');
  assert.equal(card.rounds, '4 rounds');
  assert.equal(card.tie, false);
  assert.equal(card.alt, 'cube·type 1v1 race result: Mira beat Tobias 3–1 over 4 rounds. Best times: Mira 13.37, Tobias 13.95.');
});

test('race card: a DNF loses the round, two DNFs or equal hundredths tie, and an all-DNF best reads DNF', () => {
  const card = raceCard({ names: ['Mira', 'Tobias'], rounds: [
    { times: [Infinity, 15480] }, { times: [Infinity, Infinity] }, { times: [14901, 14909] }, { times: [Infinity, 16210] }, { times: [Infinity, 15030] }] });
  assert.equal(card.scoreLine, '0–3');
  assert.equal(card.rounds, '5 rounds · 2 ties');
  assert.equal(card.winner, 1);
  assert.equal(card.players[0].best, '14.90');
  const allDnf = raceCard({ names: ['Mira', 'Tobias'], rounds: [{ times: [Infinity, 15480] }, { times: [Infinity, Infinity] }] });
  assert.equal(allDnf.players[0].best, 'DNF');
  assert.equal(allDnf.players[1].best, '15.48');
  assert.equal(allDnf.rounds, '2 rounds · 1 tie');
});

test('race card: a level score is a tie with no winner, a +2 best keeps its mark, and bad input does not throw', () => {
  const tie = raceCard({ names: ['Mira', 'Tobias'], rounds: [{ times: [14000, 15000] }, { times: [15000, 14000], plus: [true, false] }] });
  assert.equal(tie.tie, true);
  assert.equal(tie.winner, null);
  assert.deepEqual(tie.players.map((p) => p.winner), [false, false]);
  assert.match(tie.alt, /Mira and Tobias tied 1–1/);
  const plus = raceCard({ names: ['Mira', 'Tobias'], rounds: [{ times: [11000, 12000], plus: [true, false] }] });
  assert.equal(plus.players[0].best, '11.00+');
  // An unfinished round (one time missing) does not count, but its time can still be a best.
  const open = raceCard({ names: ['Mira', 'Tobias'], rounds: [{ times: [9000, null] }] });
  assert.equal(open.scoreLine, '0–0');
  assert.deepEqual(open.players.map((p) => p.best), ['9.00', '–']);
  for (const bad of [null, undefined, {}, { names: [' ', 7], rounds: 'x' }, { rounds: [null, {}, { times: 'no' }] }]) {
    const card = raceCard(bad);
    assert.deepEqual(card.players.map((p) => p.name), ['Player 1', 'Player 2']);
    assert.equal(card.scoreLine, '0–0');
  }
});

test('shared links are the plain site address: no name, room code or result in them', () => {
  assert.equal(SITE_URL, 'https://cube.arackal.org/');
  assert.equal(RACE_URL, 'https://cube.arackal.org/race/');
  assert.equal(soloCard(SPRINT).url, SITE_URL);
  const race = raceCard({ ...RACE, code: 'K7M2P9' });
  assert.equal(race.url, RACE_URL);
  assert.doesNotMatch(race.url, /[?#]|Mira|Tobias|K7M2P9/);
  assert.equal(race.site, SITE);
});

test('fitText shrinks first, then cuts whole characters and adds an ellipsis', () => {
  const measure = (t, size) => [...t].length * size * 0.5;
  assert.deepEqual(fitText(measure, 'Mira', 400, { max: 56, min: 32 }), { text: 'Mira', size: 56, width: 112, cut: false });
  const shrunk = fitText(measure, 'Bartholomew Fitzwill', 400, { max: 56, min: 32 });
  assert.equal(shrunk.text, 'Bartholomew Fitzwill');
  assert.equal(shrunk.size, 40);
  assert.equal(shrunk.cut, false);
  const cut = fitText(measure, LONG, 200, { max: 56, min: 32 });
  assert.equal(cut.size, 32);
  assert.equal(cut.cut, true);
  assert.equal(cut.text, 'W'.repeat(11) + '…');
  assert.ok(cut.width <= 200);
  // Nothing fits: just the ellipsis, never an endless loop or a negative slice.
  assert.equal(fitText(measure, LONG, 1, { max: 56, min: 32 }).text, '…');
  assert.equal(fitText(measure, '', 100, { max: 20 }).text, '');
  assert.equal(fitText(measure, null, 100, { max: 20 }).text, '');
});

test('fitText never splits an emoji or a combined character, and trims a space before the ellipsis', () => {
  const measure = (t, size) => [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(t)].length * size;
  const family = '👨‍👩‍👧‍👦', flag = '🇨🇦';
  const cut = fitText(measure, `${family}${flag}${family}${flag}`, 30, { max: 10 });
  assert.equal(cut.text, `${family}${flag}…`);
  assert.equal(fitText(measure, 'ab cdef', 40, { max: 10 }).text, 'ab…', 'no space is left hanging before the ellipsis');
  assert.equal(fitText(measure, 'éééé', 30, { max: 10 }).text, 'éé…');
});

test('the two sizes are 1200x630 and 1080x1920, and the story keeps a safe area top and bottom', () => {
  assert.deepEqual([SIZES.wide.width, SIZES.wide.height], [1200, 630]);
  assert.deepEqual([SIZES.tall.width, SIZES.tall.height], [1080, 1920]);
  assert.ok(SIZES.tall.safe.top >= 250 && SIZES.tall.safe.bottom >= 340);
  assert.deepEqual(safeBox(SIZES.tall), { left: 96, top: 250, right: 984, bottom: 1580 });
});

const CARDS = {
  sprint: soloCard(SPRINT, { best: true }),
  'a long zen session': soloCard({ mode: 'zen', time: 3599.99, solves: 120, wpm: 148, acc: 1 }),
  drill: soloCard({ mode: 'drill', rate: 171, done: 1200, wpm: 155, acc: 0.99 }),
  'a solo DNF': soloCard({ mode: 'sprint' }),
  race: raceCard(RACE),
  'a race with the longest names and minute-long +2 times': raceCard({ names: [LONG, 'Bartholomew Fitzwill'], rounds: [{ times: [3599990, 3599980], plus: [true, true] }] }),
  'a race with a DNF and ties': raceCard({ names: ['Mira', 'Tobias'], rounds: [{ times: [Infinity, 15480] }, { times: [Infinity, Infinity] }] }),
  'a tied race': raceCard({ names: ['Mira', 'Tobias'], rounds: [{ times: [14000, 15000] }, { times: [15000, 14000] }] }),
  'a race with double-digit scores': raceCard({ names: ['Mira', 'Tobias'], rounds: Array.from({ length: 21 }, (_, i) => ({ times: i % 2 ? [9000, 9500] : [9500, 9000] })) }),
};

for (const [name, model] of Object.entries(CARDS)) for (const key of ['wide', 'tall']) {
  test(`${name}, ${key}: every line of text stays inside the safe area and no two lines overlap`, () => {
    const { placed } = draw(model, key), box = safeBox(SIZES[key]);
    assert.ok(placed.length >= 5);
    for (const p of placed) {
      assert.ok(p.box.left >= box.left - 8 && p.box.right <= box.right + 0.5, `"${p.text}" leaves the sides: ${p.box.left}..${p.box.right}`);
      assert.ok(p.box.top >= box.top && p.box.bottom <= box.bottom, `"${p.text}" leaves the safe area: ${p.box.top}..${p.box.bottom}`);
      assert.ok(p.size >= 30, `"${p.text}" is drawn at ${p.size}px, too small to read in a 300 px preview`);
    }
    for (let i = 0; i < placed.length; i++) for (let j = i + 1; j < placed.length; j++) {
      const a = placed[i], b = placed[j];
      // Baseline to cap height: lines may share the room left for descenders.
      const apart = a.box.right <= b.box.left || b.box.right <= a.box.left
        || a.box.bottom - a.size * 0.25 <= b.box.top + b.size * 0.08 || b.box.bottom - b.size * 0.25 <= a.box.top + a.size * 0.08;
      assert.ok(apart, `"${a.text}" overlaps "${b.text}"`);
    }
  });
}

test('the drawn card shows the wordmark, the address, the numbers, and a background over the whole canvas', () => {
  for (const key of ['wide', 'tall']) {
    const solo = draw(CARDS.sprint, key), size = SIZES[key];
    assert.deepEqual(solo.ctx.calls[0], { op: 'rect', x: 0, y: 0, w: size.width, h: size.height, color: DEFAULT_THEME.colors.bg });
    for (const want of ['cube', '·', 'type', 'sprint', 'new best', '24.31', '62', '58', '98%', 'cube.arackal.org']) assert.ok(texts(solo.placed).includes(want), `${key} sprint card lacks "${want}"`);
    assert.equal(solo.ctx.calls.filter((c) => c.op === 'fill').length, 27, 'the cube mark is three faces of nine stickers');
    const race = draw(CARDS.race, key);
    for (const want of ['cube', 'type', '1v1 race', 'Mira', 'Tobias', '3', '1', 'winner', '4 rounds', 'cube.arackal.org']) assert.ok(texts(race.placed).includes(want), `${key} race card lacks "${want}"`);
    assert.ok(texts(race.placed).some((t) => t.includes('13.37')) && texts(race.placed).some((t) => t.includes('13.95')));
    assert.equal(texts(draw(CARDS['a tied race'], key).placed).includes('winner'), false, 'a tie names no winner');
    assert.ok(texts(draw(CARDS['a race with a DNF and ties'], key).placed).some((t) => t.includes('DNF')));
  }
});

test('the longest name is cut with an ellipsis, a long real name only shrinks', () => {
  const { placed } = draw(CARDS['a race with the longest names and minute-long +2 times'], 'wide');
  // Each name has just under half the card. (The real font's W is wider than this stand-in's: see docs/images/share.)
  const wide = placed.find((p) => p.text.startsWith('WWW'));
  assert.ok(wide.size <= 40 && wide.box.right - wide.box.left <= 500);
  const narrow = drawCard({ ...fakeContext(), measureText(t) { return { width: [...t].length * Number(/(\d+)px/.exec(this.font)[1]) }; } }, CARDS['a race with the longest names and minute-long +2 times'], SIZES.wide);
  const cut = narrow.find((p) => p.text.startsWith('WWW'));
  assert.ok(cut.cut && cut.text.endsWith('…') && cut.box.right - cut.box.left <= 500);
  const real = placed.find((p) => p.text.startsWith('Bartholomew'));
  assert.equal(real.text, 'Bartholomew Fitzwill');
  assert.ok(real.size < 56);
});

test('renderCard sizes the canvas to the card', () => {
  const ctx = fakeContext(), canvas = { getContext: () => ctx };
  renderCard(canvas, CARDS.sprint, SIZES.tall);
  assert.deepEqual([canvas.width, canvas.height], [1080, 1920]);
});

test('card colors: every theme ends up with 4.5:1 labels and 3:1 accents, changing only what falls short', () => {
  const css = readFileSync(new URL('../styles.css', import.meta.url), 'utf8');
  for (const name of THEMES) {
    const block = css.match(new RegExp(`:root\\[data-theme="${name}"\\] \\{([^}]*)\\}`))[1];
    const v = (key) => block.match(new RegExp(`--${key}: (#[0-9a-f]{6})`))[1];
    const theme = { bg: v('bg'), bgAlt: v('bg-alt'), sub: v('sub'), text: v('text'), main: v('stage-2'), stages: [v('stage-0'), v('stage-1'), v('stage-2')] };
    const c = cardColors({ colors: theme });
    assert.ok(contrast(c.text, c.bg) >= 7, `${name}: text on background is ${contrast(c.text, c.bg).toFixed(2)}`);
    assert.ok(contrast(c.sub, c.bg) >= 4.5, `${name}: labels on background are ${contrast(c.sub, c.bg).toFixed(2)}`);
    for (const accent of [c.main, ...c.stages]) assert.ok(contrast(accent, c.bg) >= 3, `${name}: accent ${accent} on background is ${contrast(accent, c.bg).toFixed(2)}`);
    // Only the classic theme's grey is too faint as authored; every other color is used as it is.
    assert.deepEqual({ ...c, sub: null }, { ...theme, sub: null }, `${name}: accents and text are the theme's own`);
    assert.equal(c.sub === theme.sub, name !== 'classic', `${name}: label grey`);
  }
  assert.deepEqual(cardColors(), DEFAULT_THEME.colors, 'the default card needs no change');
  assert.equal(DEFAULT_THEME.colors.bg, '#2b2d31', 'the default card is the soft theme');
});

test('legible leaves a color alone when it passes or cannot be read, and never loops', () => {
  assert.equal(legible('#a8aab1', '#2b2d31', '#ecebe6', 4.5), '#a8aab1');
  const lifted = legible('#646669', '#323437', '#d1d0c5', 4.5);
  assert.notEqual(lifted, '#646669');
  assert.ok(contrast(lifted, '#323437') >= 4.5 && contrast(lifted, '#323437') < 5.2, 'lifted just far enough');
  assert.equal(legible('rgb(1, 2, 3)', '#323437', '#d1d0c5', 4.5), 'rgb(1, 2, 3)');
  assert.equal(legible('#333333', '#323437', '#343434', 4.5), '#343434', 'an unreachable target ends at the other color');
  assert.equal(contrast('#000000', '#ffffff'), 21);
  assert.equal(contrast('red', '#ffffff'), null);
});

test('only fonts the page has already loaded are named on the card', () => {
  const fonts = { check: (font) => !/Nunito/.test(font) };
  assert.equal(loadedFonts("'Nunito', system-ui, sans-serif", [400, 700], fonts), 'system-ui, sans-serif');
  assert.equal(loadedFonts("'DM Mono', ui-monospace, Menlo, monospace", [400, 500], fonts), "'DM Mono', ui-monospace, Menlo, monospace");
  assert.equal(loadedFonts("'DM Mono', monospace", [400], { check() { throw new Error('bad font'); } }), 'monospace');
  assert.equal(loadedFonts("'DM Mono', monospace", [400], undefined), 'monospace');
  assert.equal(loadedFonts('', [400], fonts), '');
});

// A stand-in for the panel's elements, enough for createShare.
function panelHost() {
  const el = (extra = {}) => ({ hidden: false, textContent: '', dataset: {}, attrs: {}, setAttribute(k, v) { this.attrs[k] = v; }, ...extra });
  const ctx = fakeContext();
  const parts = {
    open: el({ dataset: { share: 'open' } }), panel: el({ hidden: true, scrollIntoView() {} }),
    card: el({ getContext: () => ctx, toBlob(done, type) { done({ type, size: 9 }); } }),
    send: el({ dataset: { share: 'send' } }), copy: el({ hidden: true, dataset: { share: 'copy' } }), status: el(),
  };
  const sizes = ['wide', 'tall'].map((size) => el({ dataset: { share: 'size', size } }));
  let onClick;
  const host = {
    querySelector: (sel) => parts[/data-share="(\w+)"/.exec(sel)[1]] || null,
    querySelectorAll: () => sizes,
    addEventListener(type, fn) { if (type === 'click') onClick = fn; },
  };
  const click = async (target) => { onClick({ target: { closest: () => target } }); await new Promise((r) => setImmediate(r)); };
  return { host, parts, sizes, click };
}
const anchors = (list) => ({ createElement: (tag) => { const a = { tag, clicks: 0, click() { this.clicks++; } }; list.push(a); return a; } });

test('share: with file sharing, the button hands the PNG to the share sheet and nothing is downloaded', async () => {
  const shared = [], links = [], p = panelHost();
  const nav = { canShare: (d) => d.files.length === 1 && d.files[0].type === 'image/png', share: async (d) => { shared.push(d); } };
  createShare({ host: p.host, getModel: () => CARDS.sprint, nav, doc: anchors(links) });
  await p.click(p.parts.open);
  assert.equal(p.parts.panel.hidden, false);
  assert.equal(p.parts.open.attrs['aria-expanded'], 'true');
  assert.equal(p.parts.send.textContent, 'share image');
  assert.equal(p.parts.send.disabled, false, 'the button is ready once the PNG is');
  assert.equal(p.parts.copy.hidden, true);
  assert.deepEqual([p.parts.card.width, p.parts.card.height], [1200, 630]);
  assert.equal(p.parts.card.attrs['aria-label'], CARDS.sprint.alt);
  assert.deepEqual(p.sizes.map((b) => b.attrs['aria-pressed']), ['true', 'false']);

  await p.click(p.sizes[1]);
  assert.deepEqual([p.parts.card.width, p.parts.card.height], [1080, 1920]);
  assert.deepEqual(p.sizes.map((b) => b.attrs['aria-pressed']), ['false', 'true']);
  await p.click(p.parts.send);
  assert.equal(shared.length, 1);
  assert.deepEqual(Object.keys(shared[0]).sort(), ['files', 'text', 'title'], 'no url is shared beside the image');
  assert.equal(shared[0].files[0].name, 'cube-type-sprint-1080x1920.png');
  assert.equal(shared[0].files[0].type, 'image/png');
  assert.equal(shared[0].text, 'cube.arackal.org');
  assert.equal(links.length, 0);

  await p.click(p.parts.open);
  assert.equal(p.parts.panel.hidden, true);
  assert.equal(p.parts.open.attrs['aria-expanded'], 'false');
});

test('share: without file sharing, the button downloads the PNG and offers Copy link', async (t) => {
  t.mock.method(URL, 'createObjectURL', () => 'blob:card');
  const links = [], copied = [], p = panelHost();
  // A share sheet that takes links but not files, as on desktop browsers.
  const nav = { share: async () => { throw new Error('must not be used'); }, canShare: () => false, clipboard: { writeText: async (text) => { copied.push(text); } } };
  createShare({ host: p.host, getModel: () => CARDS.race, nav, doc: anchors(links) });
  await p.click(p.parts.open);
  assert.equal(p.parts.send.textContent, 'download png');
  assert.equal(p.parts.copy.hidden, false);
  await p.click(p.parts.send);
  assert.deepEqual(links.map((a) => [a.tag, a.href, a.download, a.clicks]), [['a', 'blob:card', 'cube-type-race-1200x630.png', 1]]);
  assert.equal(p.parts.status.textContent, 'image saved · cube-type-race-1200x630.png');
  await p.click(p.parts.copy);
  assert.deepEqual(copied, ['https://cube.arackal.org/race/']);
  assert.equal(p.parts.status.textContent, 'link copied');
});

test('share: a closed share sheet does nothing more, a failed one falls back to a download, a blocked clipboard shows the link', async (t) => {
  t.mock.method(URL, 'createObjectURL', () => 'blob:card');
  let fail = Object.assign(new Error('closed'), { name: 'AbortError' });
  const links = [], p = panelHost();
  const nav = { canShare: () => true, share: async () => { throw fail; }, clipboard: { writeText: async () => { throw new Error('denied'); } } };
  createShare({ host: p.host, getModel: () => CARDS.sprint, nav, doc: anchors(links) });
  await p.click(p.parts.open);
  await p.click(p.parts.send);
  assert.equal(links.length, 0);
  assert.equal(p.parts.copy.hidden, true);
  fail = Object.assign(new Error('not allowed'), { name: 'NotAllowedError' });
  await p.click(p.parts.send);
  assert.equal(links.length, 1);
  assert.equal(p.parts.copy.hidden, false);
  await p.click(p.parts.copy);
  assert.equal(p.parts.status.textContent, 'https://cube.arackal.org/');
});

test('share: the button waits for the PNG, and a second tap while the share sheet is up does nothing', async () => {
  const p = panelHost(), links = [], shared = [];
  let finish, release;
  p.parts.card.toBlob = (done) => { finish = () => done({ size: 9 }); };
  const nav = { canShare: () => true, share: (d) => { shared.push(d); return new Promise((r) => { release = r; }); } };
  createShare({ host: p.host, getModel: () => CARDS.sprint, nav, doc: anchors(links) });
  await p.click(p.parts.open);
  assert.equal(p.parts.send.disabled, true);
  await p.click(p.parts.send);
  assert.equal(shared.length, 0, 'nothing is shared before the picture exists');
  finish();
  await p.click(p.parts.send);
  await p.click(p.parts.send);
  assert.equal(p.parts.send.disabled, false);
  assert.equal(shared.length, 1);
  release();
  await new Promise((r) => setImmediate(r));
  await p.click(p.parts.send);
  assert.equal(shared.length, 2, 'once the sheet is closed the button works again');
  assert.equal(links.length, 0);
  release();
});

test('share: if the PNG cannot be made, the status says so and the button stays off', async () => {
  const p = panelHost();
  p.parts.card.toBlob = (done) => done(null);
  createShare({ host: p.host, getModel: () => CARDS.sprint, nav: {}, doc: {} });
  await p.click(p.parts.open);
  assert.equal(p.parts.send.disabled, true);
  assert.equal(p.parts.status.textContent, 'could not make the image');
});

test('share: with no result on screen the panel stays shut', async () => {
  const p = panelHost();
  const share = createShare({ host: p.host, getModel: () => null, nav: {}, doc: {} });
  await p.click(p.parts.open);
  assert.equal(p.parts.panel.hidden, true);
  assert.equal(share.isOpen, false);
  await p.click(p.parts.send);
  await p.click(p.parts.copy);
  assert.equal(p.parts.status.textContent, '');
});

test('the panel markup: labelled buttons, a labelled canvas, a live status line, and a pressed state on the sizes', () => {
  const html = shareHtml({ button: 'btn' });
  assert.match(html, /<canvas class="share-card" data-share="card" role="img" aria-label="result card"/);
  assert.match(html, /role="group" aria-label="card size"/);
  assert.equal(html.match(/<button type="button" class="btn"/g).length, 4);
  assert.match(html, /data-size="wide" aria-pressed="true">link preview <span>1200×630<\/span>/);
  assert.match(html, /data-size="tall" aria-pressed="false">story <span>1080×1920<\/span>/);
  assert.match(html, /data-share="status" role="status" aria-live="polite"/);
  assert.doesNotMatch(shareHtml(), /class=""/);
});

test('the share code makes no network request and stores nothing', () => {
  for (const file of ['../src/share/model.js', '../src/share/card.js', '../src/share/panel.js', '../race/share.js']) {
    const src = readFileSync(new URL(file, import.meta.url), 'utf8');
    assert.doesNotMatch(src, /\bfetch\(|XMLHttpRequest|sendBeacon|WebSocket|localStorage|sessionStorage|document\.cookie|new Image|\.src\s*=|FontFace|@import/, file);
  }
});

test('both results screens carry a labelled share button, and each stylesheet gives the panel a focus ring', () => {
  const overlays = readFileSync(new URL('../src/ui/overlays.js', import.meta.url), 'utf8');
  assert.match(overlays, /<button type="button" data-share="open" aria-expanded="false" aria-controls="share-panel">share<\/button>/);
  const race = readFileSync(new URL('../race/index.html', import.meta.url), 'utf8');
  assert.match(race, /<button id="share-open" class="btn" data-share="open" aria-expanded="false" aria-controls="share-panel" hidden>Share result<\/button>/);
  assert.match(race, /<script type="module" src="share\.js"><\/script>/);
  assert.match(readFileSync(new URL('../styles.css', import.meta.url), 'utf8'), /\.share-panel button:focus-visible \{ outline: 2px solid var\(--main\); outline-offset: 2px; \}/);
  assert.match(readFileSync(new URL('../race/race.css', import.meta.url), 'utf8'), /:is\(\.field, \.btn, \.pad\):focus-visible \{ outline: 2px solid var\(--text\); outline-offset: 2px; \}/);
});
