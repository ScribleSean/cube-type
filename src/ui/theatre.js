// The replay theatre: one solve, replayed full screen on the game's own cube between letterbox bars.
// It borrows the #stage element while it is open and hands it back on close. Nothing here saves anything.
import { timeline, bands, pace, indexAt, inverse, encode, toHash, STAGES } from '../replay.js';

const SPEEDS = [0.5, 1, 2, 4];
const LEAD_MS = 450;          // a breath on the scrambled cube before the first move
const BEAT_MS = 900;          // how long a stage change holds the frame at 1x
const LETTER_MS = 90;         // a word's letters land over this long each, ending on its turn
const PAST_CHIPS = 6;
const VIEW = 'UFR';           // white on top, green in front: the notation on the chips matches what turns
const fmt = (ms) => (ms / 1000).toFixed(2);
const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
const stageVar = (i) => `--stage-${Math.min(i, 2)}`;

const ICON = {
  play: '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M3 1.4v9.2L10.6 6z"/></svg>',
  pause: '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2.4 1.5h2.6v9H2.4zM7 1.5h2.6v9H7z"/></svg>',
  restart: '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M9.6 3.1A4.4 4.4 0 1 0 10.4 6" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/><path d="M10.9.7v3.6H7.3z"/></svg>',
  check: '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2 6.4l2.7 2.7L10 3.3" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
};

const MARKUP = `
  <div class="th-bar th-top">
    <span class="th-logo">cube<i>·</i>type</span><span class="th-kicker">replay</span>
    <span class="th-gap"></span>
    <button class="th-btn" data-th="copy" type="button" aria-label="copy replay link"><span class="th-long">copy replay link</span><span class="th-short">copy link</span><span class="th-said" aria-live="polite"></span></button>
    <button class="th-btn" data-th="close" type="button"><kbd>esc</kbd> close</button>
  </div>
  <div class="th-frame">
    <div class="th-view">
      <div class="th-stage"></div>
      <div class="th-code"><div class="th-time">0.00</div><div class="th-meta"></div></div>
      <div class="th-verdict" role="status"></div>
      <div class="th-card" aria-hidden="true"><div><div class="th-card-big"></div><div class="th-card-small"></div></div></div>
    </div>
    <div class="th-chips" aria-hidden="true"><div class="th-past"></div><div class="th-now"></div></div>
    <div class="th-error" role="alert">
      <div>
        <div class="th-error-big">this replay can't be played</div>
        <p class="th-error-why"></p>
        <button class="th-btn on" data-th="close" type="button">close</button>
      </div>
    </div>
  </div>
  <div class="th-bar th-bottom">
    <div class="th-line" role="slider" tabindex="0" aria-label="replay position" aria-valuemin="0">
      <div class="th-track">
        <svg class="th-pace" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><path/></svg>
        <div class="th-ticks"></div>
        <div class="th-bands"></div>
        <div class="th-head"></div>
      </div>
      <span class="th-pace-label"></span>
    </div>
    <div class="th-ctl">
      <button class="th-btn on" data-th="play" type="button"></button>
      <button class="th-btn" data-th="restart" type="button" aria-label="restart">${ICON.restart}<span>restart</span></button>
      <span class="th-hint">space play · ← → step · drag to scrub</span>
      <span class="th-speeds" role="group" aria-label="speed">${SPEEDS.map((s) => `<button class="th-btn" data-speed="${s}" type="button" aria-pressed="false">${s}×</button>`).join('')}</span>
    </div>
    <input class="th-link" readonly hidden aria-label="replay link">
  </div>`;

export function createTheatre({ scene, onClose = () => {}, win = window }) {
  const doc = win.document;
  const stageEl = doc.getElementById('stage');
  let root = null, el = null;
  let trace = null, tl = null, parts = [], count = 0, total = 0, span = 1, payload = null, own = false;
  let idx = 0, clock = 0, playing = false, speed = 1, holdUntil = 0, pendingScrub = null, scrubbing = null;
  let raf = 0, lastNow = 0, beatTimer = 0, copyTimer = 0, home = null, prevFocus = null, shown = {};

  const still = () => !!win.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const failed = () => root.classList.contains('th-failed');
  const stageAt = (i) => STAGES.indexOf(i ? tl.stages[i - 1] : tl.start);

  function build() {
    if (root) return;
    root = doc.createElement('div');
    root.id = 'theatre';
    root.className = 'theatre';
    root.hidden = true;
    root.tabIndex = -1;
    root.setAttribute('role', 'dialog');
    root.setAttribute('aria-modal', 'true');
    root.setAttribute('aria-label', 'replay theatre');
    root.innerHTML = MARKUP;
    doc.body.appendChild(root);
    const q = (s) => root.querySelector(s);
    el = {
      frame: q('.th-frame'), stage: q('.th-stage'), time: q('.th-time'), meta: q('.th-meta'), verdict: q('.th-verdict'),
      cardBig: q('.th-card-big'), cardSmall: q('.th-card-small'), past: q('.th-past'), now: q('.th-now'),
      why: q('.th-error-why'), line: q('.th-line'), track: q('.th-track'), pacePath: q('.th-pace path'), paceLabel: q('.th-pace-label'),
      ticks: q('.th-ticks'), bands: q('.th-bands'), head: q('.th-head'), play: q('[data-th="play"]'), copy: q('[data-th="copy"]'), said: q('.th-said'), link: q('.th-link'),
    };

    root.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (b?.dataset.speed) return setSpeed(Number(b.dataset.speed));
      const act = b?.dataset.th;
      if (act === 'close') return close();
      if (act === 'play') return toggle();
      if (act === 'restart') return restart();
      if (act === 'copy') return copyLink();
      // Like a video: a click on the picture plays or pauses.
      if (!b && el.frame.contains(e.target) && !failed()) toggle();
    });
    // The game focuses its hidden input on any pointerup that reaches the document, and turns swipes on
    // the stage into cube rotations. Neither belongs to a replay.
    root.addEventListener('pointerup', (e) => e.stopPropagation());
    for (const type of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel']) {
      el.stage.addEventListener(type, (e) => e.stopPropagation(), true);
    }

    el.line.addEventListener('pointerdown', (e) => {
      if (e.button || failed()) return;
      e.preventDefault(); // A drag is not a reason to move keyboard focus onto the timeline.
      try { el.line.setPointerCapture(e.pointerId); } catch {}
      scrubbing = { resume: playing };
      playing = false;
      scrubTo(e);
    });
    el.line.addEventListener('pointermove', (e) => { if (scrubbing) scrubTo(e); });
    const endScrub = () => {
      if (!scrubbing) return;
      const { resume } = scrubbing;
      scrubbing = null;
      applyScrub();
      if (resume && idx < count) play();
    };
    el.line.addEventListener('pointerup', endScrub);
    el.line.addEventListener('pointercancel', endScrub);
  }

  function scrubTo(e) {
    const r = el.track.getBoundingClientRect();
    pendingScrub = clamp((e.clientX - r.left) / (r.width || 1), 0, 1) * span;
  }
  function applyScrub() {
    if (pendingScrub === null) return;
    clock = pendingScrub;
    pendingScrub = null;
    seek(clock >= total ? count : indexAt(trace.times, clock));
  }

  // Moves the cube to "i moves made". One step either way turns the face; anything further jumps.
  function seek(i, turn = true) {
    i = clamp(i, 0, count);
    endBeat();
    if (turn && i === idx + 1) scene.turn(trace.moves[idx]);
    else if (turn && i === idx - 1) scene.turn(inverse(trace.moves[i]));
    else if (i !== idx || !turn) scene.setPosition([...trace.scramble, ...trace.moves.slice(0, i)], false);
    idx = i;
  }
  const moveTo = (i) => { seek(i); clock = idx ? trace.times[idx - 1] : 0; };
  function step(by) { playing = false; moveTo(idx + by); }
  function jumpStage(dir) {
    const marks = [0, ...parts.map((b) => b.last + 1)];
    const next = dir > 0 ? marks.find((m) => m > idx) : [...marks].reverse().find((m) => m < idx);
    playing = false;
    moveTo(next ?? (dir > 0 ? count : 0));
  }

  function play() {
    if (idx >= count) { seek(0, false); clock = 0; }
    playing = true;
    lastNow = win.performance.now();
  }
  function toggle() { if (playing) playing = false; else play(); }
  function restart() { seek(0, false); clock = 0; play(); holdUntil = win.performance.now() + (still() ? 0 : LEAD_MS); }
  function setSpeed(s) {
    speed = s;
    root.querySelectorAll('[data-speed]').forEach((b) => b.setAttribute('aria-pressed', String(Number(b.dataset.speed) === s)));
  }

  // A stage change is a beat: the bars close in, the frame holds, and a chapter card names the new stage.
  // With reduced motion there is no beat; the stage label by the clock changes and the replay keeps going.
  function beat(after, before, now) {
    const hold = clamp(BEAT_MS / speed, 320, BEAT_MS);
    // A stage that was already done in the scramble took no time; the one after it starts at zero.
    const prev = STAGES[before], from = before > STAGES.indexOf(tl.start) ? tl.splits[STAGES[before - 1]] : 0;
    el.cardBig.textContent = STAGES[after] === 'done' ? 'solved' : STAGES[after];
    el.cardSmall.textContent = `${prev} in ${fmt(tl.splits[prev] - from)}`;
    root.classList.add('th-beat');
    holdUntil = now + hold;
    win.clearTimeout(beatTimer);
    beatTimer = win.setTimeout(endBeat, hold);
  }
  function endBeat() {
    win.clearTimeout(beatTimer);
    holdUntil = 0;
    root.classList.remove('th-beat');
  }

  function advance(now) {
    while (idx < count && trace.times[idx] <= clock) {
      const before = stageAt(idx);
      scene.turn(trace.moves[idx]);
      idx++;
      const after = stageAt(idx);
      if (after > before && idx < count && !still()) {
        clock = trace.times[idx - 1];
        beat(after, before, now);
        return;
      }
    }
    if (idx >= count) {
      playing = false;
      clock = total;
      if (tl.solved && !still()) scene.pulse();
    }
  }

  function frame(now) {
    raf = win.requestAnimationFrame(frame);
    // A long gap is a tab that was in the background, not playback: carry on from where it stopped.
    const dt = now - lastNow > 1000 ? 0 : now - lastNow;
    lastNow = now;
    if (failed()) return;
    if (scrubbing) applyScrub();
    else if (playing && now >= holdUntil) {
      clock = Math.min(total, clock + dt * speed);
      advance(now);
    }
    draw();
  }

  const set = (key, value, apply) => { if (shown[key] !== value) { shown[key] = value; apply(value); } };

  function chip(i, live) {
    const word = trace.words[i], c = doc.createElement('span');
    c.className = 'th-chip' + (word ? '' : ' th-bare');
    if (word) {
      const nota = doc.createElement('span');
      nota.className = 'th-nota';
      nota.textContent = trace.moves[i];
      c.appendChild(nota);
    }
    const w = doc.createElement('span');
    w.className = 'th-word';
    if (live && word) {
      const typed = doc.createElement('span'), rest = doc.createElement('span');
      typed.className = 'th-typed';
      rest.className = 'th-rest';
      rest.textContent = word;
      w.append(typed, rest);
    } else w.textContent = word || trace.moves[i];
    c.appendChild(w);
    return c;
  }

  function draw() {
    set('time', fmt(clock), (v) => { el.time.textContent = v; });
    set('head', (clamp(clock / span, 0, 1) * 100).toFixed(2), (v) => { el.head.style.left = v + '%'; });
    set('playing', playing, (v) => {
      el.play.innerHTML = v ? `${ICON.pause}<span>pause</span>` : `${ICON.play}<span>play</span>`;
      root.classList.toggle('th-playing', v);
    });
    set('idx', idx, () => {
      const stage = stageAt(idx), name = STAGES[stage] === 'done' ? 'solved' : STAGES[stage];
      const ended = idx >= count;
      el.meta.innerHTML = `<b>${name}</b> · move ${idx} of ${count}`;
      el.line.setAttribute('aria-valuenow', idx);
      el.line.setAttribute('aria-valuetext', `move ${idx} of ${count}, ${name}`);
      [...el.ticks.children].forEach((t, i) => t.classList.toggle('on', i < idx));
      root.classList.toggle('th-ended', ended);
      root.style.setProperty('--th-accent', `var(${stageVar(stage)})`);
      scene.setAccent(win.getComputedStyle(doc.documentElement).getPropertyValue(stageVar(stage)).trim() || '#7fb4d9');
      // The mark is earned at the end: it shows once the last move has landed on a cube the model calls solved.
      el.verdict.className = 'th-verdict' + (tl.solved ? (ended ? ' th-ok' : '') : ' th-note');
      el.verdict.innerHTML = !tl.solved ? 'this replay does not end solved' : ended ? `${ICON.check}<span>verified solved in your browser</span>` : '';
      el.past.replaceChildren(...Array.from({ length: Math.min(idx, PAST_CHIPS) }, (_, k) => chip(idx - Math.min(idx, PAST_CHIPS) + k, false)));
      el.now.replaceChildren(...(ended ? [] : [chip(idx, true)]));
      shown.letters = -1;
    });
    const word = idx < count ? trace.words[idx] : '';
    if (word) {
      const to = trace.times[idx], from = Math.max(idx ? trace.times[idx - 1] : 0, to - word.length * LETTER_MS);
      const letters = to > from ? clamp(Math.floor(((clock - from) / (to - from)) * (word.length + 1)), 0, word.length) : 0;
      set('letters', letters, (n) => {
        el.now.querySelector('.th-typed').textContent = word.slice(0, n);
        el.now.querySelector('.th-rest').textContent = word.slice(n);
      });
    }
  }

  function drawTimeline() {
    const at = (ms) => ((ms / span) * 100).toFixed(3) + '%';
    const order = (stage) => `s${STAGES.indexOf(stage)}`;
    el.ticks.replaceChildren(...trace.times.map((t, i) => {
      const tick = doc.createElement('i');
      tick.className = `th-tick ${order(i ? tl.stages[i - 1] : tl.start)}`;
      tick.style.left = at(t);
      return tick;
    }));
    el.bands.replaceChildren(...parts.map((b) => {
      const band = doc.createElement('i');
      band.className = `th-band ${order(b.stage)}`;
      band.style.left = at(b.from);
      band.style.width = `calc(${at(b.to - b.from)} - 2px)`;
      band.title = b.stage;
      return band;
    }));
    const p = pace(trace), top = p.peak || 1;
    el.pacePath.setAttribute('d', p.values.map((v, i) => `${i ? 'L' : 'M'}${((i / (p.values.length - 1)) * 100).toFixed(2)},${(96 - (v / top) * 92).toFixed(2)}`).join(''));
    el.paceLabel.textContent = `pace · peak ${p.unit === 'wpm' ? Math.round(p.peak) : p.peak.toFixed(1)} ${p.unit}`;
    el.line.setAttribute('aria-valuemax', count);
  }

  async function copyLink() {
    // Only ever from this click.
    const url = `${win.location.origin}${win.location.pathname}${toHash(payload)}`;
    let said = 'link copied';
    try { await win.navigator.clipboard.writeText(url); } catch {
      // It cannot be written here (an old browser, a blocked permission): show the link to copy by hand.
      el.link.hidden = false;
      el.link.value = url;
      el.link.focus();
      el.link.select();
      said = 'copy it from the box';
    }
    el.said.textContent = said;
    el.copy.classList.add('th-saying');
    win.clearTimeout(copyTimer);
    copyTimer = win.setTimeout(() => el.copy.classList.remove('th-saying'), 1800);
  }

  function trapTab(e) {
    if (e.key !== 'Tab') return;
    const items = [...root.querySelectorAll('button, [tabindex="0"], input')].filter((n) => n.offsetParent !== null);
    if (!items.length) return;
    const first = items[0], last = items[items.length - 1], active = doc.activeElement;
    if (e.shiftKey && (active === first || active === root)) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && active === last) { e.preventDefault(); first.focus(); }
  }

  function onKey(e) {
    e.stopPropagation(); // The game underneath sees no keys while the theatre is open.
    if (e.key === 'Escape') { e.preventDefault(); return close(); }
    if (e.key === 'Tab') return trapTab(e);
    if (failed() || e.metaKey || e.ctrlKey || e.altKey || e.target === el.link) return;
    if (e.key === ' ' && e.target.closest?.('button')) return; // Space on a focused button presses that button.
    const handled = {
      ' ': toggle,
      ArrowRight: () => (e.shiftKey ? jumpStage(1) : step(1)),
      ArrowLeft: () => (e.shiftKey ? jumpStage(-1) : step(-1)),
      Home: () => { playing = false; moveTo(0); },
      End: () => { playing = false; moveTo(count); clock = total; },
    }[e.key];
    if (!handled) return;
    e.preventDefault();
    handled();
  }

  function show() {
    build();
    if (root.hidden) {
      prevFocus = doc.activeElement;
      win.addEventListener('keydown', onKey, true);
    }
    root.hidden = false;
    el.link.hidden = true;
    el.copy.classList.remove('th-saying');
    win.cancelAnimationFrame(raf);
  }

  function borrowStage() {
    if (home || !stageEl) return;
    home = { parent: stageEl.parentNode, next: stageEl.nextSibling };
    el.stage.appendChild(stageEl);
    scene.setView(VIEW, 'off');
  }

  function close() {
    if (!root || root.hidden) return;
    win.cancelAnimationFrame(raf);
    win.clearTimeout(copyTimer);
    endBeat();
    playing = false;
    scrubbing = null;
    win.removeEventListener('keydown', onKey, true);
    root.hidden = true;
    const borrowed = !!home;
    if (home) {
      // After your own sprint the game's cube is the solved one this replay ends on; leave it there.
      if (own) scene.setPosition([...trace.scramble, ...trace.moves], false);
      home.parent.insertBefore(stageEl, home.next);
      home = null;
    }
    // A reload or a bookmark made now should open the game, not the replay again.
    try { if (win.location.hash.startsWith('#replay=')) win.history.replaceState(null, '', win.location.pathname + win.location.search); } catch {}
    if (borrowed) onClose();
    try { prevFocus?.focus?.(); } catch {}
    prevFocus = null;
  }

  return {
    get open() { return !!root && !root.hidden; },

    // Replays a trace that has already passed the strict parser. `own` marks the sprint just played here.
    watch(nextTrace, { own: isOwn = false } = {}) {
      const nextPayload = encode(nextTrace);
      if (!nextPayload) return this.fail('There is no replay here.');
      show();
      trace = nextTrace; payload = nextPayload; own = isOwn;
      tl = timeline(trace);
      parts = bands(trace, tl);
      count = tl.count; total = tl.time; span = Math.max(total, 1);
      root.classList.remove('th-failed');
      root.classList.toggle('th-solved', tl.solved);
      borrowStage();
      drawTimeline();
      shown = {};
      idx = -1; // Not a position: makes the first seek place the cube.
      seek(0, false);
      clock = 0;
      setSpeed(1);
      playing = false;
      // With reduced motion nothing starts moving on its own: the replay waits for play.
      if (!still()) { play(); holdUntil = win.performance.now() + LEAD_MS; }
      draw();
      lastNow = win.performance.now();
      raf = win.requestAnimationFrame(frame);
      root.focus();
    },

    // A link that did not parse: say why, plainly, and touch nothing else.
    fail(message) {
      show();
      root.classList.add('th-failed');
      el.why.textContent = message;
      root.querySelector('.th-error [data-th="close"]').focus();
    },

    close,
  };
}
