import * as Cube from './cube.js';
import { makeContext } from './picker.js';
import { createFinesse } from './finesse.js';
import { createDrill } from './drill.js';
import * as Typing from './typing.js';
import { profiles, THEMES } from './profiles.js';
import { logoFromUrl, markSvg, faviconUrl } from './brand.js';
import { createSound } from './sound.js';
import { createScene } from './scene.js';
import { createBoard } from './ui/board.js';
import { createStream, wordsForMoves, REPEAT } from './ui/stream.js';
import { createHud } from './ui/hud.js';
import { createViewPanel, createProfilePanel } from './ui/panels.js';
import { createOverlays } from './ui/overlays.js';
import { createEcho } from './ui/echo.js';
import { createOnboarding } from './ui/onboarding.js';
import { keyRoute, isControl, clickReturnsFocus } from './keys.js';
import { raceRedirectUrl } from './race-route.js';
import { encodeMigrationHash, decodeMigrationHash } from './migrate.js';
import { escapeHtml } from './html.js';
import './replay-wire.js';

const $ = (s) => document.querySelector(s);
const PHASES = ['cross', 'f2l', 'oll', 'pll', 'done'];
const stageColor = (i) => getComputedStyle(document.documentElement).getPropertyValue(`--stage-${Math.min(i, 2)}`).trim();
const MOVE_INFO = {
  R: 'right face', L: 'left face', U: 'top face', D: 'bottom face', F: 'front face', B: 'back face',
  M: 'middle slice between L and R, turns like L', E: 'middle slice between U and D, turns like D',
  S: 'middle slice between F and B, turns like F', x: 'whole cube, turns like R', y: 'whole cube, turns like U', z: 'whole cube, turns like F',
};
const ARROW_ROTATIONS = { ArrowLeft: 'y', ArrowRight: "y'", ArrowUp: 'x', ArrowDown: "x'" };
const SHIFT_ARROW_ROTATIONS = { ArrowLeft: "z'", ArrowRight: 'z' };

const DRILL_HINT_MS = 1500;

const settings = () => profiles.active().settings;

let mode = 'sprint';
let cube, phase, reached, splits, t0 = null, over, locked, buffer, stream, solves, combo, samples, turns, prog, drill, finesse;
let hint = false, hintTimer = null, solveTimer = null;
let pausedMs = 0, hiddenSince = document.hidden ? performance.now() : null;
let chars, errors, lastMove, frame = 0, accent = '';
const ctx = makeContext();

const elapsed = () => (t0 !== null ? ((hiddenSince ?? performance.now()) - t0 - pausedMs) / 1000 : 0);
function startClock() {
  if (t0 !== null) return;
  t0 = performance.now();
  if (document.hidden) hiddenSince = t0;
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    if (hiddenSince === null) hiddenSince = performance.now();
  } else if (hiddenSince !== null) {
    if (t0 !== null) pausedMs += performance.now() - hiddenSince;
    hiddenSince = null;
  }
});
const wpm = () => { const t = elapsed(); return t > 0.5 ? (chars / 5) / (t / 60) : 0; };
const accuracy = () => (chars ? chars / (chars + errors) : 1);
const tier = () => (mode === 'zen' || mode === 'drill' ? 0 : Math.min(reached, 2));
const target = () => (drill ? drill.current : null);

const sound = createSound(() => settings().sound);
const scene = createScene({
  stage: $('#stage'), canvas: $('#cube'), mirrorBox: $('#mirror'), mirrorLabel: $('#mirror-label'),
  onFrame: () => { if (t0 && !over) drawHud(); },
  onSwipe: (tok) => rotate(tok),
});
const board = createBoard({ arena: $('#arena'), slices: $('#g-slices'), rotations: $('#g-rot') });
const streamView = createStream({ root: $('#stream'), caseLabel: $('#case'), line: $('#line'), caret: $('#caret') });
const echo = createEcho($('#echo'));
const hud = createHud({
  timer: $('#timer'), label: $('#phase'), combo: $('#combo'), wpm: $('#wpm'), finesse: $('#finesse'),
  stages: $('#stages'), toasts: $('#toasts'),
});
const overlays = createOverlays({
  results: $('#results'), resultsBody: $('#res'), statsEl: $('#stats'), statsBody: $('#stats-body'), statsButton: $('#btn-stats'),
  getProfile: () => profiles.active(), getAccent: () => accent,
  onAgain: () => { newGame(); input.focus(); },
});
const viewPanel = createViewPanel({
  panel: $('#viewpanel'), button: $('#btn-view'), grid: $('#vgrid'), tabs: $('#vtabs'), mirrorRow: $('#vmirror'), hint: $('#vhint'),
  getSettings: settings, drawThumbs: (c) => scene.drawThumbs(c),
  onChange: (patch, message) => { for (const k in patch) profiles.setting(k, patch[k]); applyView(); viewPanel.redraw(); hud.toast(message); },
  onBeforeOpen: () => profilePanel.toggle(false),
});
function profileChanged() { shownProfile = profiles.active().id; applyTheme(); drawToggles(); applyView(); newGame(); if (!profiles.active().onboarded) onboarding.start(); }
const profilePanel = createProfilePanel({
  panel: $('#profilepanel'), button: $('#btn-profile'), list: $('#plist'), form: $('#pform'), input: $('#pname'),
  exportButton: $('#btn-export'), importButton: $('#btn-import'), copyLinkButton: $('#btn-copy-link'), fileInput: $('#pfile'),
  profiles, onChange: profileChanged, onToast: (msg) => hud.toast(msg), encodeTransfer: encodeMigrationHash,
  onBeforeOpen: () => viewPanel.toggle(false),
});
const migrateEl = $('#migrate');
const migrateBody = $('#migrate-body');
let pendingMigration = null;
const migrateOpen = () => !!(migrateEl && !migrateEl.hidden);
function closeMigration(imported) {
  pendingMigration = null;
  if (migrateEl) migrateEl.hidden = true;
  if (imported) {
    shownProfile = profiles.active().id;
    applyTheme(); drawToggles(); applyView(); profilePanel.redraw(); newGame();
    hud.toast('profiles imported');
  }
  if (profiles.active().onboarded) input.focus(); else onboarding.start();
}
if (migrateEl) {
  migrateEl.addEventListener('click', (e) => {
    const act = e.target.closest?.('[data-act]')?.dataset.act;
    if (act === 'cancel') return closeMigration(false);
    if (act === 'confirm' && pendingMigration) {
      const res = profiles.importData ? profiles.importData(pendingMigration) : { ok: false };
      return closeMigration(!!res.ok);
    }
  });
}
const onboarding = createOnboarding({
  root: $('#onboarding'), profiles,
  onSetting: (key) => { if (key === 'theme') applyTheme(); },
  onClose: () => { drawToggles(); profilePanel.redraw(); refresh(true); input.focus(); },
  onDone: (m) => { mode = m; profilePanel.redraw(); applyTheme(); drawToggles(); newGame(); input.focus(); },
});
$('#btn-intro').addEventListener('click', () => { profilePanel.toggle(false); onboarding.start(); });
const popovers = [viewPanel, profilePanel];

function applyView() {
  const s = settings();
  scene.setView(s.view, s.mirror);
  const dirs = scene.faceDirections();
  const sides = dirs.filter((d) => d.visible && 'FRBL'.includes(d.face));
  const left = sides.reduce((a, b) => (Math.cos(a.angle) <= Math.cos(b.angle) ? a : b));
  frame = Cube.frameFor(left.face);
  board.layout(dirs, (f) => Cube.toWorld(f, frame));
  if (stream) { stream = null; buffer = ''; maybeStartStream(); refresh(false); }
}

function setPosition(worldMoves, slide) {
  cube = Cube.applyAll(Cube.solved(), worldMoves);
  scene.setPosition(worldMoves, slide);
  window.cubeReplay?.begin(mode === 'sprint' ? worldMoves : null);
  phase = Cube.phase(cube);
  reached = PHASES.indexOf(phase);
  prog = Cube.progress(cube);
  stream = null; buffer = ''; lastMove = null;
  finesse.reset();
  if (mode !== 'drill') maybeStartStream();
  refresh(true);
}

function loadScramble(slide) {
  const scramble = Cube.scramble();
  $('#scr').textContent = scramble.join(' ');
  setPosition(scramble, slide);
}

function newGame() {
  splits = {}; t0 = null; over = false; locked = false; drill = null; hint = false;
  clearTimeout(hintTimer);
  clearTimeout(solveTimer);
  pausedMs = 0; hiddenSince = document.hidden ? performance.now() : null;
  chars = 0; errors = 0; combo = 0; solves = 0; samples = []; turns = 0;
  finesse = createFinesse();
  overlays.hideResults();
  document.body.classList.toggle('drill', mode === 'drill');
  document.querySelectorAll('nav [data-mode]').forEach((b) => b.classList.toggle('on', b.dataset.mode === mode));
  navFade(); // Drill shows a different set of buttons.
  if (mode === 'drill') {
    drill = createDrill(settings().drillSet);
    $('#scr').textContent = '';
    $('#banner').textContent = 'type the word for each move · esc or tap drill to finish';
    setPosition([], true);
    scheduleHint();
    return;
  }
  $('#banner').textContent = mode === 'zen' ? 'zen · cubes keep coming · esc or tap zen when you are done' : '';
  loadScramble(true);
}

function maybeStartStream() {
  if (stream || (phase !== 'oll' && phase !== 'pll')) return;
  const plan = Cube.planLLFor(cube, frame);
  if (!plan) return;
  finesse.reset();
  stream = {
    plan, i: 0, notation: plan.moves,
    words: wordsForMoves(plan.moves, { calm: mode === 'zen', ctx }),
    slips: {},
    naming: settings().names && plan.name !== 'auf',
  };
}

function doMove(tok) {
  const world = Cube.toWorld(tok, frame);
  Cube.apply(cube, world);
  scene.turn(world);
  turns++;
  window.cubeReplay?.move(world, elapsed());
}

function playerTurn(tok) {
  const wasted = finesse.turn(tok);
  doMove(tok);
  if (wasted) {
    sound.fault();
    hud.flash($('#finesse'));
    hud.toast(`finesse −${wasted}`, 'fault');
  }
}

function afterMove() {
  const now = elapsed(), before = prog, was = reached;
  phase = Cube.phase(cube);
  prog = Cube.progress(cube);
  const is = PHASES.indexOf(phase);
  if (reached === 0 && prog.edges > before.edges) { hud.bump('cross'); sound.progress(880); }
  if (reached === 1 && phase === 'f2l' && prog.pairs > before.pairs) { hud.bump('f2l'); sound.progress(990); hud.toast(`pair ${prog.pairs}/4`); }
  if (is > reached) {
    for (let i = 0; i < is; i++) if (splits[PHASES[i]] === undefined) {
      splits[PHASES[i]] = now;
      if (mode !== 'zen' && PHASES[i] !== 'pll') hud.toast(`${PHASES[i]} ${now.toFixed(2)}`);
    }
    reached = is;
    if (phase !== 'done') sound.stage();
  }
  if (phase === 'done') return solved();
  maybeStartStream();
  const levelUp = reached > was && !stream;
  if (levelUp && settings().words === 'steady') hud.toast(`${PHASES[reached]} · new words`);
  refresh(settings().words === 'flux' || levelUp, levelUp && settings().words === 'steady');
}

function segments() {
  const seg = {};
  ['cross', 'f2l', 'oll', 'pll'].forEach((p, i) => {
    if (splits[p] !== undefined) seg[p] = splits[p] - (i ? splits[PHASES[i - 1]] || 0 : 0);
  });
  return seg;
}

function solved() {
  sound.solve();
  scene.pulse();
  document.body.classList.add('flash');
  setTimeout(() => document.body.classList.remove('flash'), 120);
  stream = null;
  if (mode === 'zen') {
    solves++;
    hud.toast(`solve ${solves} · ${elapsed().toFixed(2)}`);
    locked = true;
    refresh(false);
    solveTimer = setTimeout(() => { locked = false; splits = {}; loadScramble(true); }, 380);
    return;
  }
  over = true;
  refresh(false);
  const run = { mode: 'sprint', time: elapsed(), wpm: wpm(), acc: accuracy(), finesse: finesse.score, faults: finesse.faults, turns, segments: segments(), samples };
  profiles.addRecord(record(run));
  run.replay = !!window.cubeReplay?.finish();
  solveTimer = setTimeout(() => overlays.showResults(run), 450);
}

function stopZen() {
  over = true;
  clearTimeout(solveTimer);
  const run = { mode: 'zen', time: elapsed(), solves, wpm: wpm(), acc: accuracy(), finesse: finesse.score, turns, samples };
  profiles.addRecord(record(run));
  overlays.showResults(run);
}

const record = ({ samples: _, ...rest }) => rest;

function drillNext() {
  drill.hit();
  if (drill.streak % 10 === 0) { sound.stage(); hud.toast(`streak ${drill.streak}`); }
  hint = false;
  scheduleHint();
  refresh(true);
}
function scheduleHint() {
  clearTimeout(hintTimer);
  hintTimer = setTimeout(() => { hint = true; drawBoard(); }, DRILL_HINT_MS);
}
function stopDrill() {
  over = true;
  clearTimeout(solveTimer);
  clearTimeout(hintTimer);
  const time = elapsed();
  const run = { mode: 'drill', time, done: drill.done, rate: time ? drill.done / (time / 60) : 0, streak: drill.bestStreak,
    misses: drill.misses, wpm: wpm(), acc: accuracy(), samples };
  if (drill.done) profiles.addRecord(record(run));
  overlays.showResults(run);
}

function error() {
  errors++;
  combo = 0;
  sound.error();
  if (drill) drill.miss();
  board.flashWrong();
  drawHud();
}

function wordDone(word) {
  combo++;
  buffer = '';
  if (word) ctx.push(word);
  sound.word(combo);
}

function candidates() {
  if (stream) return [stream.naming ? stream.plan.name : stream.words[stream.i]].filter((w) => w !== REPEAT);
  if (drill) return [board.words[drill.current]];
  return Object.values(board.words);
}

const goodLength = () => Typing.goodLength(buffer, candidates());

function typeChar(ch) {
  const step = Typing.addLetter(buffer, ch, candidates());
  if (!step) return;
  buffer = step.typed;
  if (step.ok) {
    chars++;
    sound.key();
    if (complete()) return;
  } else {
    errors++;
    combo = 0;
    sound.error();
    if (step.firstSlip && drill) drill.miss();
    board.flashWrong();
  }
  redrawTyping();
}

const onLastWord = (s) => s.i === s.words.length - 1;

function complete() {
  if (stream) {
    if (stream.naming) {
      if (buffer !== stream.plan.name) return false;
      stream.naming = false;
      wordDone(buffer);
      refresh(false);
      return true;
    }
    if (!onLastWord(stream) || buffer !== stream.words[stream.i]) return false;
    nextStreamWord();
    return true;
  }
  if (drill) {
    if (buffer !== board.words[drill.current]) return false;
    fireBoard(drill.current);
    return true;
  }
  // Wait while a longer word still matches; space picks the short one.
  const hits = board.matches(buffer);
  const exact = hits.find((m) => board.words[m] === buffer);
  if (!exact || hits.length > 1) return false;
  fireBoard(exact);
  return true;
}

function nextStreamWord() {
  const want = stream.words[stream.i];
  const clean = want === REPEAT ? !buffer : buffer === want;
  if (!clean) {
    combo = 0;
    if (want !== REPEAT) errors += Typing.missedLetters(buffer, want);
    stream.slips[stream.i] = buffer;
    sound.error();
  }
  if (clean && want !== REPEAT) window.cubeReplay?.word(want);
  doMove(stream.notation[stream.i++]);
  if (clean) wordDone(want === REPEAT ? '' : want); else buffer = '';
  if (stream.i >= stream.words.length) { stream = null; lastMove = null; finesse.reset(); afterMove(); } else {
    refresh(false);
    if (document.activeElement === input) $('#stream').scrollIntoView({ block: 'nearest' }); // A wrapped line can drop under a phone keyboard.
  }
}

function streamSpace() {
  if (stream.naming) {
    if (buffer && buffer !== stream.plan.name) { errors++; combo = 0; sound.error(); board.flashWrong(); buffer = ''; redrawTyping(); drawHud(); }
    return;
  }
  // Space at the start of a word does nothing.
  if (!buffer && stream.words[stream.i] !== REPEAT) return;
  nextStreamWord();
}

function redrawTyping() {
  if (stream) streamView.draw(stream, buffer, goodLength()); else drawBoard();
}

function fireBoard(move) {
  const word = board.words[move];
  lastMove = move;
  board.fire(move);
  if (drill) { doMove(move); wordDone(word); return drillNext(); }
  window.cubeReplay?.word(word);
  playerTurn(move);
  wordDone(word);
  afterMove();
}

function submit() {
  if (over || locked || overlays.statsOpen) return;
  if (stream) return streamSpace();
  if (!buffer && lastMove && !drill) {
    startClock();
    board.fire(lastMove);
    playerTurn(lastMove);
    wordDone('');
    return afterMove();
  }
  if (!buffer || drill) return;
  const exact = board.matches(buffer).find((m) => board.words[m] === buffer);
  if (exact) fireBoard(exact);
}

function handleChar(ch) {
  if (over || locked || overlays.statsOpen || onboarding.open || migrateOpen()) return;
  if (ch === ' ') return stream ? streamSpace() : buffer ? submit() : undefined;
  if (ch === '\n') return submit();
  if (!/^[a-z]$/.test(ch)) return;
  startClock();
  typeChar(ch);
  drawHud();
}

function rotate(tok) {
  if (over || locked || overlays.statsOpen) return;
  if (drill) {
    if (tok !== target()) return error();
    startClock();
    doMove(tok);
    return drillNext();
  }
  startClock();
  stream = null;
  buffer = '';
  lastMove = tok;
  playerTurn(tok);
  afterMove();
}

// The hidden input always holds one placeholder space. Phone keyboards only report
// Backspace reliably when there is something to delete, so deleting the placeholder
// counts as Backspace.
const input = $('#inp');
const PLACEHOLDER = ' ';
const resetInput = () => { input.value = PLACEHOLDER; input.setSelectionRange(1, 1); };
let composing = false;
input.addEventListener('compositionstart', () => { composing = true; });
input.addEventListener('compositionend', () => { composing = false; processInput(); });
input.addEventListener('input', (e) => {
  if (composing || e.isComposing) return;
  processInput();
});
function processInput() {
  const v = input.value;
  resetInput();
  if (!v.startsWith(PLACEHOLDER)) return backspace(false);
  for (const ch of v.slice(1)) handleChar(ch.toLowerCase());
}
input.addEventListener('focus', resetInput);
function backspace(wholeWord) {
  if (!buffer || over || locked || overlays.statsOpen) return;
  buffer = wholeWord ? '' : buffer.slice(0, -1);
  redrawTyping();
}

document.addEventListener('keydown', (e) => {
  if (e.isComposing || composing || onboarding.open) return;
  if (migrateOpen()) {
    if (e.key === 'Escape') { e.preventDefault(); closeMigration(false); }
    return;
  }
  const open = popovers.find((p) => p.open);
  if (e.repeat && ['Enter', 'Escape', 'Tab', ...Object.keys(ARROW_ROTATIONS)].includes(e.key)) {
    const native = isControl(document.activeElement, input) || (open && open.contains(document.activeElement));
    if (native && e.key !== 'Enter' && e.key !== 'Escape') return;
    e.preventDefault(); return;
  }
  if (e.key === 'Escape') {
    e.preventDefault();
    if (open) return open.toggle(false);
    if (overlays.statsOpen) return overlays.toggleStats(false);
    if (over) return newGame();
    if (mode === 'zen' && t0) return stopZen();
    if (mode === 'drill' && t0) return stopDrill();
    return newGame();
  }
  if (overlays.statsOpen) return;
  if (open && open.contains(document.activeElement)) return;
  const active = document.activeElement;
  const route = keyRoute(e.key, { shift: e.shiftKey, onControl: isControl(active, input) });
  if (route === 'native') return;
  if (route === 'toNav') { e.preventDefault(); return overlays.focusResults() || $('nav button').focus(); }
  if (route === 'newGame') { e.preventDefault(); return newGame(); }
  if (e.key === 'Enter' && (over || document.activeElement === input)) { e.preventDefault(); return over ? newGame() : submit(); }
  const rot = (e.shiftKey ? SHIFT_ARROW_ROTATIONS : ARROW_ROTATIONS)[e.key];
  if (rot) { e.preventDefault(); return rotate(rot); }
  if (e.key === 'Backspace') {
    e.preventDefault(); // Keep the hidden input placeholder in place.
    backspace(e.ctrlKey || e.altKey || e.metaKey);
  }
  if (document.activeElement !== input) input.focus();
});
$('nav').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (b && clickReturnsFocus(b, e.detail)) b.blur(); // Not input.focus(): that opens a phone's keyboard.
});
document.addEventListener('pointerup', (e) => {
  if (popovers.some((p) => p.contains(e.target)) || e.target.closest('#stats, #onboarding, #migrate, button, input, a')) return;
  input.focus();
});
window.addEventListener('hashchange', () => {
  const target = raceRedirectUrl(location.search, location.hash);
  if (target) location.replace(target);
});

function setAccent() {
  accent = stageColor(mode === 'zen' || mode === 'drill' ? 0 : reached);
  document.documentElement.style.setProperty('--main', accent);
  scene.setAccent(accent);
}

function drawBoard() {
  const s = settings();
  document.body.classList.toggle('focus', s.layout === 'focus' && mode !== 'drill');
  $('#hint').textContent = s.layout === 'focus' && mode !== 'drill' && !buffer && !stream ? 'type a face letter · r l u d f b · m e s · x y z' : '';
  const good = goodLength();
  board.draw({ buffer: buffer.slice(0, good), target: target(), highlight: hint });
  echo.draw(buffer, good);
}

function drawPrompt() {
  const el = $('#prompt');
  el.hidden = !drill;
  if (!drill) return;
  const m = drill.current;
  const dir = m.endsWith("'") ? 'counter-clockwise' : 'clockwise';
  el.innerHTML = `<b>${m}</b><span>${MOVE_INFO[m[0]]} · ${dir}</span>`;
}

function drawHud() {
  hud.draw({
    time: elapsed(),
    label: mode === 'zen' ? `zen · ${solves} solved` : drill ? `${drill.done} moves · streak ${drill.streak}` : phase === 'done' ? 'solved' : '',
    combo, wpm: t0 ? wpm() : null,
    finesse: t0 && !drill && finesse.turns ? finesse.score : null,
    reached, current: PHASES.indexOf(phase), splits, progress: prog,
  });
}

function refresh(reassign, levelUp) {
  setAccent();
  if (!stream && reassign) board.assign({ tier: tier(), keep: lastMove, ctx, levelUp });
  drawPrompt();
  drawBoard();
  streamView.draw(stream, buffer, goodLength());
  drawHud();
}

setInterval(() => { if (t0 && !over && !document.hidden) samples.push(Math.round(wpm())); }, 1000);

const toggles = {
  sound: { el: $('#btn-sound'), text: (v) => (v ? 'sound on' : 'sound off'), next: (v) => !v },
  words: { el: $('#btn-words'), text: (v) => `words: ${v}`, next: (v) => (v === 'steady' ? 'flux' : 'steady'), note: (v) => (v === 'steady' ? 'steady · words change at each new stage' : 'flux · words reshuffle every turn') },
  layout: { el: $('#btn-layout'), text: (v) => `board: ${v}`, next: (v) => (v === 'full' ? 'focus' : 'full') },
  theme: { el: $('#btn-theme'), text: (v) => `theme: ${v}`, next: (v) => THEMES[(THEMES.indexOf(v) + 1) % THEMES.length], apply: true },
  drillSet: { el: $('#btn-drillset'), text: (v) => (v === 'all' ? 'drill: all moves' : 'drill: faces'), next: (v) => (v === 'all' ? 'faces' : 'all'), restart: true },
  names: { el: $('#btn-names'), text: (v) => (v ? 'case names: on' : 'case names: off'), next: (v) => !v },
};
const logo = logoFromUrl(location.search);
if (logo !== 'text') $('.logo').insertAdjacentHTML('afterbegin', markSvg(logo));
function applyTheme() {
  document.documentElement.dataset.theme = settings().theme;
  const css = getComputedStyle(document.documentElement);
  document.querySelector('meta[name="theme-color"]').content = css.getPropertyValue('--bg').trim();
  const icon = faviconUrl(logo, (v) => css.getPropertyValue(`--${v}`).trim());
  if (icon) document.querySelector('link[rel="icon"][type="image/svg+xml"]').href = icon;
}

function drawToggles() {
  for (const [key, t] of Object.entries(toggles)) {
    const v = settings()[key];
    t.el.textContent = t.text(v);
    t.el.classList.toggle('on', ['words', 'layout', 'drillSet', 'theme'].includes(key) || !!v);
  }
  navFade();
}
for (const [key, t] of Object.entries(toggles)) {
  t.el.addEventListener('click', () => {
    profiles.setting(key, t.next(settings()[key]));
    drawToggles();
    drawBoard();
    if (t.note) hud.toast(t.note(settings()[key]));
    if (t.restart && mode === 'drill') newGame();
    if (t.apply) { applyTheme(); refresh(false); }
  });
}
// Phones have no Escape key: tapping the running zen or drill finishes it the same way.
function pickMode(m) {
  if (m === mode && t0 && !over && (mode === 'zen' || mode === 'drill')) return mode === 'zen' ? stopZen() : stopDrill();
  mode = m;
  newGame();
}
document.querySelectorAll('nav [data-mode]').forEach((b) => b.addEventListener('click', () => pickMode(b.dataset.mode)));

// The visible viewport shrinks when a phone keyboard opens.
function fitViewport() {
  const h = window.visualViewport ? window.visualViewport.height : window.innerHeight;
  document.documentElement.style.setProperty('--app-h', h + 'px');
  window.scrollTo(0, 0);
  keepTypingInView();
  navFade();
}
// On a phone the top bar scrolls sideways; fade its edge while more buttons are off-screen.
const nav = $('nav');
function navFade() { nav.classList.toggle('more', nav.scrollLeft + nav.clientWidth < nav.scrollWidth - 1); }
nav.addEventListener('scroll', navFade);
// Button labels change width (a rename, late fonts) without a scroll or resize.
if (globalThis.ResizeObserver) { const ro = new ResizeObserver(navFade); nav.querySelectorAll('button').forEach((b) => ro.observe(b)); }
// On a short screen the board scrolls; keep what is being typed above the keyboard.
function keepTypingInView() {
  const field = document.activeElement;
  if (field === input) $(stream ? '#stream' : '#echo').scrollIntoView({ block: 'nearest' });
  else if (field && field.matches('input')) field.scrollIntoView({ block: 'center' });
}
(window.visualViewport || window).addEventListener('resize', fitViewport);
fitViewport();

// Another tab saved: show its profile changes here without restarting this game.
let shownProfile = profiles.active().id;
profiles.onExternalChange(() => {
  profilePanel.redraw();
  // This tab's profile was deleted there: switch like picking a profile here would.
  if (profiles.active().id !== shownProfile) return profileChanged();
  applyTheme(); drawToggles(); applyView();
});
// One-time cross-origin migration handoff (#migrate=<base64url>): scrub hash and ask before importing.
if (location.hash && location.hash.startsWith('#migrate=')) {
  const migrated = decodeMigrationHash(location.hash);
  try { history.replaceState(null, '', (location.pathname || '/') + (location.search || '')); } catch {}
  const preview = migrated && profiles.previewImport ? profiles.previewImport(migrated) : { ok: false };
  if (preview.ok && migrateEl && migrateBody) {
    pendingMigration = migrated;
    const summary = preview.profiles.map((p) => {
      const detail = p.existing
        ? (p.beatsBest ? 'imported separately (beats your stored best)' : p.adds ? `adds ${p.adds} ${p.adds === 1 ? 'run' : 'runs'}` : 'already up to date')
        : `${p.total} ${p.total === 1 ? 'run' : 'runs'}`;
      return `<li><b>${escapeHtml(p.name)}</b> · ${detail}</li>`;
    }).join('');
    migrateBody.innerHTML = `
      <h2>import profiles?</h2>
      <p class="ob-lead">This link carries saved profiles. Existing runs, settings, and personal bests are never overwritten.</p>
      <ul class="ob-how">${summary}</ul>
      <div class="ob-nav"><button data-act="cancel">cancel</button><button class="ob-primary" data-act="confirm">import</button></div>`;
    migrateEl.hidden = false;
  }
}
applyTheme();
setTimeout(() => document.body.classList.add('ready'), 0); // Theme changes fade; the first paint doesn't.
drawToggles();
finesse = createFinesse();
applyView();
newGame();
if (!migrateOpen()) {
  if (profiles.active().onboarded) input.focus(); else onboarding.start();
}

// The replay theatre borrows the cube and its view; closing it gives them back.
window.cubeReplay?.attach({ scene, resume: () => { applyView(); if (!over) newGame(); } });

// Hooks for automated checks in the browser console.
window.cubeType = {
  check: () => ({ mismatches: scene.mismatches(cube), phase, reached: PHASES[reached], stream: stream && stream.plan.name, words: board.words, drill: drill && { current: drill.current, done: drill.done, streak: drill.streak }, frame, finesse: finesse.score, turns, chars, errors }),
  type: (text) => { for (const ch of text) handleChar(ch); },
  rotate,
  load: (moves) => setPosition(Cube.split(moves), false),
};
