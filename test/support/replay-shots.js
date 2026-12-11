// Takes the replay theatre screenshots used in docs/replay.md, from a made-up solve.
//   CR_CHROME=/path/to/chrome-headless-shell node test/support/replay-shots.js [out-dir]
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromePath } from '../helpers/chrome.js';
import { serveRoot, launchBrowser, sleep } from './cdp.js';
import { sampleTrace } from './sample-solve.js';
import { encode, toHash } from '../../src/replay.js';

const out = process.argv[2] || 'docs/images/replay';
mkdirSync(out, { recursive: true });
const trace = sampleTrace();
const link = toHash(encode(trace));
const unsolved = toHash(encode({ ...trace, moves: trace.moves.map((m, i) => (i === 20 ? inverse20(m) : m)) }));
function inverse20(m) { return m.endsWith("'") ? m.slice(0, -1) : m + "'"; }

const { server, base } = await serveRoot();
const browser = await launchBrowser(chromePath());
const theme = (name) => `localStorage.setItem('cubetype:profiles', JSON.stringify({ version: 1, active: 'p', profiles: { p: { name: 'sample', created: 1, onboarded: true, settings: { theme: '${name}', sound: false }, records: [] } } }))`;
const state = () => browser.evalJs(`document.querySelector('.th-meta').textContent + ' | ' + document.querySelector('.th-time').textContent`);

async function open(hash, { width, height, themeName = 'soft', reduced = false }) {
  await browser.setViewport(width, height);
  await browser.reducedMotion(reduced);
  await browser.goto(`${base}/favicon.svg`);
  await browser.evalJs(theme(themeName));
  await browser.goto('about:blank');
  await browser.goto(`${base}/${hash}`);
  await browser.waitFor(`document.getElementById('theatre') && !document.getElementById('theatre').hidden`);
  await sleep(500);
}
async function save(name) {
  const png = await browser.screenshot();
  writeFileSync(join(out, name), png);
  console.log(name.padEnd(34), `${(png.length / 1024).toFixed(0)} KB`.padStart(7), await state().catch(() => 'error screen'));
}
// Pause, then step to "n moves made" and settle between two words so a word is half typed.
async function park(n) {
  await browser.evalJs(`document.querySelector('.th-playing [data-th="play"]')?.click()`);
  await browser.key('Home');
  for (let i = 0; i < n; i++) await browser.key('ArrowRight');
  await sleep(450);
}
// Plays from a parked position until the chapter card of the next stage is up.
async function untilBeat() {
  await browser.key(' ', { code: 'Space' });
  await browser.waitFor(`document.getElementById('theatre').classList.contains('th-beat')`, 20000);
  await sleep(380);
}
async function scrubToFraction(f) {
  const r = await browser.evalJs(`(() => { const r = document.querySelector('.th-track').getBoundingClientRect(); return { x: r.left, w: r.width, y: r.top + r.height / 2 }; })()`);
  await browser.drag(r.x + 2, r.x + r.w * f, r.y);
  await sleep(450);
}

try {
  await open(link, { width: 1280, height: 800 });
  await park(9); await scrubToFraction(0.335); await save('theatre-1280.png');
  await park(16); await untilBeat(); await save('stage-beat-1280.png');
  await browser.key('End'); await sleep(500); await save('verified-1280.png');

  await open(link, { width: 390, height: 844 });
  await park(9); await scrubToFraction(0.335); await save('theatre-390.png');
  await park(16); await untilBeat(); await save('stage-beat-390.png');

  await open(link, { width: 320, height: 568 });
  await park(22); await scrubToFraction(0.62); await save('theatre-320.png');
  await browser.key('End'); await sleep(500); await save('verified-320.png');

  await open(link, { width: 1280, height: 800, reduced: true });
  await save('reduced-motion-start-1280.png');
  await browser.key(' ', { code: 'Space' });
  await sleep(2600); await save('reduced-motion-playing-1280.png');

  for (const name of ['classic', 'soft', 'frost', 'daylight', 'arcade', 'studio']) {
    await open(link, { width: 1280, height: 800, themeName: name });
    await park(22); await scrubToFraction(0.62); await save(`theme-${name}.png`);
  }
  await open(link, { width: 390, height: 844, themeName: 'daylight' });
  await park(16); await untilBeat(); await save('stage-beat-daylight-390.png');

  await open(unsolved, { width: 1280, height: 800 });
  await browser.key('End'); await sleep(500); await save('unsolved-1280.png');
  await open('#replay=v1.this-link-was-cut-off', { width: 390, height: 844 });
  await save('bad-link-390.png');
  await open(link, { width: 844, height: 390 });
  await park(22); await scrubToFraction(0.62); await save('theatre-landscape-phone.png');
  if (browser.errors.length) { console.error(browser.errors); process.exitCode = 1; }
} finally {
  await browser.close();
  server.close();
}
