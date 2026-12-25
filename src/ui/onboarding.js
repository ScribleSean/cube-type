import { escapeHtml } from '../html.js';

export const THEME_SWATCHES = {
  soft: ['#2b2d31', '#ecebe6', '#8ccaf2', '#f4c859', '#ff9470'],
  frost: ['#2e3440', '#eceff4', '#88c0d0', '#ebcb8b', '#e8997a'],
  daylight: ['#f3f4f6', '#23272e', '#1f68a8', '#8a5e00', '#b63e1c'],
  classic: ['#323437', '#d1d0c5', '#7fb4d9', '#e2b714', '#f2734a'],
  arcade: ['#0b1020', '#eaf0ff', '#45e0ff', '#a78bfa', '#ff6fae'],
  studio: ['#f7f8fa', '#20262e', '#1f63c4', '#18704a', '#b53333'],
};
const swatch = (theme) => `<span class="ob-swatch">${THEME_SWATCHES[theme].map((c) => `<i style="background:${c}"></i>`).join('')}</span>`;

export const CHOICES = [
  { key: 'theme', title: 'look', options: [
    { value: 'soft', label: 'soft', note: 'warm dark' },
    { value: 'frost', label: 'frost', note: 'cool blue-grey' },
    { value: 'daylight', label: 'daylight', note: 'light, for bright rooms' },
    { value: 'classic', label: 'classic', note: 'the original Monkeytype look' },
    { value: 'arcade', label: 'arcade', note: 'deep navy, bright stage colors' },
    { value: 'studio', label: 'studio', note: 'light, sticker colors' }] },
  { key: 'layout', title: 'board', options: [
    { value: 'full', label: 'full', note: 'every word is always on screen' },
    { value: 'focus', label: 'focus', note: 'type a face letter and only its words appear' }] },
  { key: 'words', title: 'words', options: [
    { value: 'steady', label: 'steady', note: 'words change only when you reach a new stage' },
    { value: 'flux', label: 'flux', note: 'words reshuffle after every turn' }] },
  { key: 'drillSet', title: 'drill moves', options: [
    { value: 'faces', label: 'faces', note: 'R L U D F B and their primes' },
    { value: 'all', label: 'all moves', note: 'faces plus slices (M E S) and rotations (x y z)' }] },
  { key: 'sound', title: 'sound', options: [
    { value: true, label: 'on', note: 'clicks and a note that climbs with your streak' },
    { value: false, label: 'off', note: 'silent' }] },
];
const MODES = [
  { mode: 'drill', title: 'drill', note: 'random moves in an endless loop.' },
  { mode: 'sprint', title: 'sprint', note: 'one timed solve with splits, WPM and finesse.' },
  { mode: 'zen', title: 'zen', note: 'cubes keep coming until you press esc.' },
];

export function createOnboarding({ root, profiles, onDone, onSetting, onClose }) {
  let step = 0;
  const steps = [welcome, setup, pickMode];

  function welcome() {
    const p = profiles.active();
    return `
      <img class="ob-cube" src="cube.svg" width="92" height="100" alt="">
      <div class="ob-step">1 / 3</div>
      <h1 tabindex="-1">cube<span>·</span>type</h1>
      <p class="ob-lead">Solve a Rubik's cube by typing words.</p>
      <ul class="ob-how">
        <li><b>type a word</b> and its layer turns. <code>rush</code> turns R, <code>recoil</code> turns R'.</li>
      </ul>
      <details class="ob-tips"><summary>more moves</summary>
      <ul class="ob-how">
        <li><b>the first letter is the face.</b> r words turn R, u words turn U.</li>
        <li><b>word, then enter</b> is a double turn: <code>rush</code> ⏎ is R2.</li>
        <li><b>swipe</b> the cube or use the <b>arrow keys</b> to rotate it (x, y, z).</li>
        <li>after F2L, your <b>OLL and PLL</b> appear as a line of words. Type it like Monkeytype, with <b>space</b> between words.</li>
      </ul></details>
      <label class="ob-name">what should we call you?
        <input id="ob-name" maxlength="20" value="${escapeHtml(p.name)}" autocomplete="off">
      </label>
      <div class="ob-nav ob-start"><button data-go="next">next: setup</button>
        <button class="ob-primary" data-mode="drill">play drill</button></div>`;
  }

  function setup() {
    const s = profiles.active().settings;
    return `
      <div class="ob-step">2 / 3</div>
      <h2>how do you like to play?</h2>
      <p class="ob-lead">You can change all of this later from the top bar.</p>
      ${CHOICES.map((c) => `
        <div class="ob-choice ob-${c.key}"><div class="ob-ctitle">${c.title}</div><div class="ob-opts">
          ${c.options.map((o) => `<button class="ob-opt${s[c.key] === o.value ? ' on' : ''}" data-key="${c.key}" data-value="${o.value}"><b>${c.key === 'theme' ? swatch(o.value) : ''}${o.label}</b><span>${o.note}</span></button>`).join('')}
        </div></div>`).join('')}
      <div class="ob-nav"><button data-go="back">back</button><button class="ob-primary" data-go="next">next</button></div>`;
  }

  function pickMode() {
    return `
      <div class="ob-step">3 / 3</div>
      <h2>where do you want to start?</h2>
      <p class="ob-lead">New to the words? Start with drill.</p>
      <div class="ob-modes">
        ${MODES.map((m) => `<button class="ob-mode" data-mode="${m.mode}"><b>${m.title}</b><span>${m.note}</span></button>`).join('')}
      </div>
      <div class="ob-nav"><button data-go="back">back</button></div>`;
  }

  function draw() {
    root.querySelector('.sheet').innerHTML = steps[step]() + (profiles.active().onboarded ? '<button class="ob-close" data-go="close">close</button>' : '');
    // The first step starts at its heading, so Tab reaches the tips, the name and both buttons in order.
    const first = root.querySelector(step === 0 ? '.ob h1' : '.ob-primary, .ob-mode');
    // A replay link takes focus just after startup. Never steal it back on a timer.
    first?.focus();
  }

  root.addEventListener('keydown', (e) => {
    e.stopPropagation(); // Keep typing here out of the game.
    // A replay can be left; the first run has to pick a mode.
    if (e.key === 'Escape' && profiles.active().onboarded) return close();
    if (e.key === 'Enter' && e.target.id === 'ob-name') { e.preventDefault(); go('next'); }
    // Enter does what the main button says until focus moves somewhere else.
    if (e.key === 'Enter' && e.target.tagName === 'H1') { e.preventDefault(); root.querySelector('.ob-primary').click(); }
  });
  root.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.go === 'close') return profiles.active().onboarded ? close() : undefined;
    if (b.dataset.go) return go(b.dataset.go);
    if (b.dataset.key) {
      const raw = b.dataset.value, value = raw === 'true' ? true : raw === 'false' ? false : raw;
      profiles.setting(b.dataset.key, value);
      if (onSetting) onSetting(b.dataset.key);
      return draw();
    }
    if (b.dataset.mode) {
      if (step === 0) saveName();
      profiles.markOnboarded();
      root.hidden = true;
      onDone(b.dataset.mode);
    }
  });

  function close() { root.hidden = true; if (onClose) onClose(); }

  function saveName() {
    const name = root.querySelector('#ob-name').value;
    if (name.trim()) profiles.rename(profiles.active().id, name);
  }

  function go(dir) {
    if (step === 0) saveName();
    step = Math.max(0, Math.min(steps.length - 1, step + (dir === 'next' ? 1 : -1)));
    draw();
  }

  return {
    get open() { return !root.hidden; },
    start() { step = 0; root.hidden = false; draw(); },
  };
}
