// Renders the sample cards (test/helpers/share-samples.html, made-up results) to PNG files.
// Usage: CR_CHROME=<chrome-headless-shell> node test/helpers/share-shots.js [out dir]
// The sample page loads the game's web fonts, so this needs a network connection.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromePath } from './chrome.js';
import { serveRoot, launchBrowser } from './browser.js';

const out = process.argv[2] || 'docs/images/share';
const SHOTS = [
  ['soft', 'solo-sprint'], ['daylight', 'solo-sprint'],
  ['soft', 'race'], ['soft', 'race-long-names'], ['soft', 'race-dnf-tie'],
];
// The same cards at about 300 px wide, side by side: the legibility check.
const THUMBS = ['solo-sprint-wide', 'race-wide', 'race-long-names-wide', 'solo-sprint-tall', 'race-tall', 'race-dnf-tie-tall'];

const { server, base } = await serveRoot();
const browser = await launchBrowser(chromePath(), { fonts: true });
try {
  mkdirSync(out, { recursive: true });
  const save = (name, dataUrl) => writeFileSync(join(out, name), Buffer.from(dataUrl.split(',')[1], 'base64'));
  for (const theme of [...new Set(SHOTS.map(([t]) => t))]) {
    await browser.goto(`${base}/test/helpers/share-samples.html?theme=${theme}`);
    await browser.waitFor(`document.body.dataset.ready === '1'`, 20000);
    for (const [, name] of SHOTS.filter(([t]) => t === theme)) for (const size of ['wide', 'tall']) {
      const suffix = theme === 'soft' ? '' : `-${theme}`;
      save(`${name}${suffix}-${size}.png`, await browser.evalJs(`document.getElementById('${name}-${size}').toDataURL('image/png')`));
    }
    if (theme !== 'soft') continue;
    save('thumbnails.png', await browser.evalJs(`(() => {
      const ids = ${JSON.stringify(THUMBS)}, W = 300, gap = 16;
      const boxes = ids.map((id) => { const c = document.getElementById(id), w = W; return { c, w, h: Math.round(c.height * w / c.width) }; });
      const sheet = document.createElement('canvas');
      sheet.width = boxes.reduce((s, b) => s + b.w + gap, gap);
      sheet.height = Math.max(...boxes.map((b) => b.h)) + gap * 2;
      const g = sheet.getContext('2d');
      g.fillStyle = '#17181a'; g.fillRect(0, 0, sheet.width, sheet.height);
      g.imageSmoothingQuality = 'high';
      let x = gap;
      for (const b of boxes) { g.drawImage(b.c, x, gap, b.w, b.h); x += b.w + gap; }
      return sheet.toDataURL('image/png');
    })()`));
  }
  // The panel as it sits in the two results screens.
  await browser.setViewport(1100, 1000, false);
  await browser.goto(`${base}/`);
  await browser.evalJs(`localStorage.setItem('cubetype:profiles', JSON.stringify({ version: 1, active: 'p1', profiles: { p1: { name: 'alex', created: 100, onboarded: true, settings: { theme: 'soft', sound: false }, records: [] } } }))`);
  await browser.goto('about:blank');
  await browser.goto(`${base}/`);
  await browser.waitFor(`window.cubeType && document.fonts.status === 'loaded'`, 20000);
  await browser.evalJs(`(() => { cubeType.load("R U"); cubeType.rotate("U'"); })()`);
  await new Promise((r) => setTimeout(r, 2400));
  await browser.evalJs(`cubeType.rotate("R'")`);
  await browser.waitFor(`!document.getElementById('results').hidden`);
  await browser.press('Tab', { shift: true });
  await browser.press('Tab');
  await browser.press('Enter');
  await browser.waitFor(`!document.getElementById('share-panel').hidden`);
  await new Promise((r) => setTimeout(r, 400));
  writeFileSync(join(out, 'panel-solo.png'), await browser.screenshot());

  await browser.setViewport(390, 844, true);
  await browser.goto(`${base}/race/`);
  await browser.waitFor(`!document.getElementById('share-open').hidden`);
  await browser.evalJs(`(() => {
    window.raceResult = () => ({ names: ['Mira', 'Tobias'], rounds: [{ times: [14210, 15480] }, { times: [16020, 13950] }, { times: [13370, 14890] }, { times: [15110, 15640] }] });
    document.body.dataset.view = 'over';
    document.getElementById('winner').textContent = 'You win 3–1';
    document.getElementById('rounds-me').textContent = 'Mira';
    document.getElementById('rounds-op').textContent = 'Tobias';
    document.getElementById('rounds').innerHTML = [['14.21', '15.48', 'You'], ['16.02', '13.95', 'Tobias'], ['13.37', '14.89', 'You'], ['15.11', '15.64', 'You']]
      .map((r, i) => '<tr data-win="' + (r[2] === 'You' ? 'me' : 'op') + '"><td>' + (i + 1) + '</td><td>' + r[0] + '</td><td>' + r[1] + '</td><td>' + r[2] + '</td></tr>').join('');
    document.getElementById('share-open').click();
  })()`);
  await browser.waitFor(`!document.getElementById('share-panel').hidden`);
  await new Promise((r) => setTimeout(r, 300));
  writeFileSync(join(out, 'panel-race.png'), await browser.screenshot());
  console.log(`wrote cards to ${out}`);
} finally {
  await browser.close();
  server.close();
}
