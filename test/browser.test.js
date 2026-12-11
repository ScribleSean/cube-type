import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { chromePath } from './helpers/chrome.js';
import { serveRoot, launchBrowser } from './helpers/browser.js';
import { encodeMigrationHash } from '../src/migrate.js';

test('chromePath uses CR_CHROME only, refuses regular Chrome apps, and contains no home-folder path', () => {
  const helperSrc = readFileSync(new URL('./helpers/chrome.js', import.meta.url), 'utf8');
  const testSrc = readFileSync(new URL('./browser.test.js', import.meta.url), 'utf8');
  const localPathRe = new RegExp('Developer' + '/tools');
  assert.doesNotMatch(helperSrc, localPathRe);
  assert.doesNotMatch(helperSrc, /homedir\(/);
  assert.doesNotMatch(testSrc, localPathRe);
  assert.throws(() => chromePath({}), /Set CR_CHROME/);
  assert.throws(
    () => chromePath({ CR_CHROME: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' }),
    /Refusing to drive/,
  );
  assert.throws(
    () => chromePath({ CR_CHROME: '/Applications/Chromium.app/Contents/MacOS/Chromium' }),
    /Refusing to drive/,
  );
  if (process.env.CR_CHROME) {
    const bin = chromePath();
    assert.ok(existsSync(bin));
  }
});

test('real Chrome for Testing smoke: #migrate handoff, discreet race link, ?race & #CODE redirects, and paste handling', async (t) => {
  let bin;
  try { bin = chromePath(); } catch (err) {
    if (/Set CR_CHROME/.test(err.message)) { t.skip(err.message); return; }
    throw err;
  }
  const { server, base } = await serveRoot();
  const browser = await launchBrowser(bin);
  try {
    // 1. Cross-origin #migrate handoff asks before importing: confirm imports profile, scrubs hash, applies theme, skips onboarding
    await browser.setViewport(390, 844, true);
    const payload = {
      version: 1,
      active: 'p1',
      profiles: {
        p1: {
          name: 'alex',
          created: 100,
          onboarded: true,
          settings: { theme: 'frost', sound: false },
          records: [{ mode: 'sprint', time: 19.25, wpm: 60, acc: 0.98, finesse: 0.92, faults: 1, turns: 48, at: 1000 }],
        },
      },
    };
    await browser.goto(`${base}/${encodeMigrationHash(payload)}`);
    await browser.waitFor(`!document.getElementById('migrate').hidden && location.hash === ''`);
    // Before confirming, active profile is still blank default 'player'
    assert.equal(await browser.evalJs(`document.getElementById('btn-profile').textContent`), 'player');
    await browser.evalJs(`document.querySelector('#migrate [data-act="confirm"]').click()`);
    await browser.waitFor(`document.documentElement.dataset.theme === 'frost' && document.getElementById('migrate').hidden`);
    const rootState = await browser.evalJs(`({
      theme: document.documentElement.dataset.theme,
      hash: location.hash,
      onboardingHidden: document.getElementById('onboarding').hidden,
      profileBtn: document.getElementById('btn-profile').textContent,
      profileRight: document.getElementById('btn-profile').getBoundingClientRect().right,
      stored: JSON.parse(localStorage.getItem('cubetype:profiles')),
    })`);
    assert.equal(rootState.theme, 'frost');
    assert.equal(rootState.hash, '');
    assert.equal(rootState.onboardingHidden, true);
    assert.equal(rootState.profileBtn, 'alex');
    assert.ok(rootState.profileRight > 0 && rootState.profileRight <= 390, `#btn-profile must be on-screen at 390px (right=${rootState.profileRight})`);
    assert.equal(rootState.stored.profiles.p1.records[0].time, 19.25);

    // 1b. Crafted #migrate link with fake 0.01s record asks and, when canceled, leaves profiles untouched
    const hostile = {
      version: 1,
      active: 'evil',
      profiles: {
        evil: { name: 'evil', onboarded: true, settings: { theme: 'arcade' }, records: [] },
        p1: { name: 'spoof', records: [{ mode: 'sprint', time: 0.01, wpm: 50, acc: 1, finesse: 1, faults: 0, turns: 20, at: 2000 }] },
      },
    };
    await browser.goto('about:blank');
    await browser.goto(`${base}/${encodeMigrationHash(hostile)}`);
    await browser.waitFor(`!document.getElementById('migrate').hidden`);
    await browser.evalJs(`document.querySelector('#migrate [data-act="cancel"]').click()`);
    const afterCancel = await browser.evalJs(`({
      theme: document.documentElement.dataset.theme,
      profileBtn: document.getElementById('btn-profile').textContent,
      ids: Object.keys(JSON.parse(localStorage.getItem('cubetype:profiles')).profiles),
    })`);
    assert.deepEqual(afterCancel, { theme: 'frost', profileBtn: 'alex', ids: ['p1'] });

    // 2. Discreet race entry inside #profilepanel opens /race/
    await browser.evalJs(`document.getElementById('btn-profile').click()`);
    const panelState = await browser.evalJs(`({
      open: !document.getElementById('profilepanel').hidden,
      raceHref: document.getElementById('link-race').getAttribute('href'),
      hasExport: !!document.getElementById('btn-export'),
      hasImport: !!document.getElementById('btn-import'),
      hasCopyLink: !!document.getElementById('btn-copy-link'),
    })`);
    assert.deepEqual(panelState, { open: true, raceHref: 'race/', hasExport: true, hasImport: true, hasCopyLink: true });
    await browser.evalJs(`document.getElementById('link-race').click()`);
    await browser.waitFor(`location.pathname === '/race/' && typeof window.raceState === 'function' && document.body.dataset.view === 'start'`);

    // 3. Pasting a full invite URL with trailing text into #code extracts only the code and makes Join primary
    const pastedState = await browser.evalJs(`(() => {
      const input = document.getElementById('code');
      const dt = new DataTransfer();
      dt.setData('text/plain', 'https://cube.arackal.org/race/#K7M2P9Q8 see you there');
      input.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
      return { value: input.value, joinPrimary: document.getElementById('join').classList.contains('primary') };
    })()`);
    assert.deepEqual(pastedState, { value: 'K7M2P9Q8', joinPrimary: true });

    // 4. Match-over layout check at 390px, 320px, and 1440px: "Round" heading never truncates, rematch stays 1 line, no overflow
    await browser.evalJs(`(() => {
      document.body.dataset.view = 'over';
      document.getElementById('winner').textContent = 'WWWWWWWWWWWWWWWWWWWW wins 3–2';
      document.getElementById('rounds-me').textContent = 'MMMMMMMMMMMMMMMMMMMM';
      document.getElementById('rounds-op').textContent = 'WWWWWWWWWWWWWWWWWWWW';
      document.getElementById('rounds').innerHTML = '<tr><td>1</td><td>11.00+</td><td>10.50</td><td>WWWWWWWWWWWWWWWWWWWW</td></tr>';
      document.getElementById('rematch').textContent = 'Accept rematch';
      document.getElementById('rematch-note').textContent = 'WWWWWWWWWWWWWWWWWWWW wants a rematch';
      document.getElementById('rematch-note').hidden = false;
    })()`);
    const checkSummary = () => browser.evalJs(`(() => {
      const th1 = document.querySelector('.rounds th:nth-child(1)');
      return {
        rematchH: Math.round(document.getElementById('rematch').getBoundingClientRect().height),
        leaveH: Math.round(document.getElementById('leave').getBoundingClientRect().height),
        roundTruncated: th1.scrollWidth > th1.clientWidth,
        overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
      };
    })()`);
    const layout390 = await checkSummary();
    assert.equal(layout390.rematchH, layout390.leaveH, 'rematch button must not wrap taller than leave at 390px');
    assert.equal(layout390.roundTruncated, false, '"Round" heading must not truncate at 390px');
    assert.equal(layout390.overflow, false, 'no horizontal overflow at 390px');

    await browser.setViewport(320, 568, true);
    const layout320 = await checkSummary();
    assert.equal(layout320.roundTruncated, false, '"Round" heading must not truncate at 320px');
    assert.equal(layout320.overflow, false, 'no horizontal overflow at 320px with 20-char names');

    await browser.setViewport(1440, 900, false);
    const layout1440 = await checkSummary();
    assert.equal(layout1440.roundTruncated, false, '"Round" heading must not truncate at 1440px');
    assert.equal(layout1440.overflow, false, 'no horizontal overflow at 1440px');

    // 5. Back link returns to Cube Type
    await browser.setViewport(390, 844, true);
    await browser.goto(`${base}/race/`);
    await browser.evalJs(`document.querySelector('a.backlink').click()`);
    await browser.waitFor(`location.pathname === '/' && !!document.getElementById('arena')`);

    // 6. ?race redirects immediately to /race/
    await browser.goto(`${base}/?race`);
    await browser.waitFor(`location.pathname === '/race/' && typeof window.raceState === 'function' && document.body.dataset.view === 'start'`);

    // 7. Legacy /#ABCD5 invite link redirects to /race/#ABCD5, pre-fills #code, focuses #name, and makes Join primary
    await browser.goto(`${base}/#ABCD5`);
    await browser.waitFor(`location.pathname === '/race/' && location.hash === '#ABCD5' && document.getElementById('code').value === 'ABCD5'`);
    const inviteState = await browser.evalJs(`({
      code: document.getElementById('code').value,
      focusedId: document.activeElement && document.activeElement.id,
      joinPrimary: document.getElementById('join').classList.contains('primary'),
      quitOutsideResult: !document.getElementById('result').contains(document.getElementById('quit-race')),
    })`);
    assert.deepEqual(inviteState, { code: 'ABCD5', focusedId: 'name', joinPrimary: true, quitOutsideResult: true });

    assert.deepEqual(browser.errors, [], `Uncaught browser errors: ${browser.errors.join(' | ')}`);
  } finally {
    await browser.close();
    server.close();
  }
});

// What a share-card canvas holds: its size, how many colors, and how much of it is not background.
const INK = `(c) => {
  const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data, colors = new Set();
  let inked = 0;
  for (let i = 0; i < d.length; i += 4) {
    if (d[i] !== d[0] || d[i + 1] !== d[1] || d[i + 2] !== d[2]) inked++;
    if (i % 388 === 0) colors.add((d[i] << 16) | (d[i + 1] << 8) | d[i + 2]);
  }
  return { width: c.width, height: c.height, colors: colors.size, inked: inked / (d.length / 4), opaque: d[3] === 255 };
}`;
function assertCard(card, [width, height], what) {
  assert.deepEqual([card.width, card.height], [width, height], `${what}: canvas size`);
  assert.equal(card.opaque, true, `${what}: the background is painted`);
  assert.ok(card.colors >= 4, `${what}: only ${card.colors} colors, the card looks blank`);
  assert.ok(card.inked > 0.02 && card.inked < 0.6, `${what}: ${(card.inked * 100).toFixed(1)}% of the card is drawn on`);
}

test('real Chrome for Testing: the share card on the solo results sheet and the race summary', async (t) => {
  let bin;
  try { bin = chromePath(); } catch (err) {
    if (/Set CR_CHROME/.test(err.message)) { t.skip(err.message); return; }
    throw err;
  }
  const { server, base } = await serveRoot();
  const browser = await launchBrowser(bin);
  try {
    // A made-up profile that has finished the intro, then a sprint two turns from solved.
    await browser.setViewport(1280, 900, false);
    await browser.goto(`${base}/`);
    await browser.evalJs(`localStorage.setItem('cubetype:profiles', JSON.stringify({ version: 1, active: 'p1', profiles: { p1: { name: 'alex', created: 100, onboarded: true, settings: { theme: 'soft', sound: false }, records: [] } } }))`);
    await browser.goto('about:blank');
    await browser.goto(`${base}/`);
    await browser.waitFor(`window.cubeType && document.getElementById('onboarding').hidden`);
    await browser.evalJs(`(() => { cubeType.load("R U"); cubeType.rotate("U'"); })()`);
    await new Promise((r) => setTimeout(r, 300));
    await browser.evalJs(`cubeType.rotate("R'")`);
    await browser.waitFor(`!document.getElementById('results').hidden`);
    const before = await browser.evalJs(`performance.getEntriesByType('resource').length`);

    // Keyboard only: shift+tab reaches the sheet, tab reaches Share, enter opens it, and the ring shows.
    await browser.press('Tab', { shift: true });
    assert.equal(await browser.evalJs(`document.activeElement.dataset.act`), 'again');
    await browser.press('Tab');
    const focused = await browser.evalJs(`(() => { const b = document.activeElement, s = getComputedStyle(b); return {
      share: b.dataset.share, label: b.textContent, expanded: b.getAttribute('aria-expanded'), ring: b.matches(':focus-visible'), outline: s.outlineStyle + ' ' + s.outlineWidth }; })()`);
    assert.deepEqual(focused, { share: 'open', label: 'share', expanded: 'false', ring: true, outline: 'solid 2px' });
    await browser.press('Enter');
    await browser.waitFor(`!document.getElementById('share-panel').hidden`);
    assert.equal(await browser.evalJs(`document.getElementById('results').hidden`), false, 'enter on Share must not start a new game');
    assert.equal(await browser.evalJs(`document.querySelector('[data-share="open"]').getAttribute('aria-expanded')`), 'true');

    const card = `document.querySelector('#results [data-share="card"]')`;
    assertCard(await browser.evalJs(`(${INK})(${card})`), [1200, 630], 'solo link preview');
    assert.match(await browser.evalJs(`${card}.getAttribute('aria-label')`), /^cube·type sprint result, new best: time \d+\.\d\d, \d+ wpm, 2 moves, 100% acc\.$/);
    const shown = await browser.evalJs(`(() => { const r = ${card}.getBoundingClientRect(); return { w: r.width, ratio: r.width / r.height }; })()`);
    assert.ok(shown.w > 200 && shown.w <= 440 && Math.abs(shown.ratio - 1200 / 630) < 0.01, 'the preview is scaled down in proportion');
    await browser.evalJs(`document.querySelector('#results [data-size="tall"]').click()`);
    assertCard(await browser.evalJs(`(${INK})(${card})`), [1080, 1920], 'solo story');
    assert.deepEqual(await browser.evalJs(`[...document.querySelectorAll('#results [data-share="size"]')].map((b) => b.getAttribute('aria-pressed'))`), ['false', 'true']);

    // This browser has no share sheet for files: the button saves the PNG and Copy link is offered.
    // The button is off until the picture is ready.
    await browser.waitFor(`!document.querySelector('#results [data-share="send"]').disabled`);
    const saved = await browser.evalJs(`(async () => {
      const taken = [];
      HTMLAnchorElement.prototype.click = function () { taken.push({ name: this.download, href: this.href }); };
      const send = document.querySelector('#results [data-share="send"]'), copy = document.querySelector('#results [data-share="copy"]');
      const labels = [send.textContent, copy.textContent, copy.hidden];
      send.click();
      for (let i = 0; i < 100 && !taken.length; i++) await new Promise((r) => setTimeout(r, 20));
      const bytes = new Uint8Array(await (await fetch(taken[0].href)).arrayBuffer()), view = new DataView(bytes.buffer);
      return { labels, name: taken[0].name, png: String.fromCharCode(...bytes.slice(1, 4)), size: [view.getUint32(16), view.getUint32(20)],
        status: document.querySelector('#results [data-share="status"]').textContent };
    })()`);
    assert.deepEqual(saved, { labels: ['download png', 'copy link', false], name: 'cube-type-sprint-1080x1920.png', png: 'PNG', size: [1080, 1920],
      status: 'image saved · cube-type-sprint-1080x1920.png' });
    await browser.evalJs(`document.querySelector('#results [data-share="copy"]').click()`);
    await browser.waitFor(`/^(link copied|https:\\/\\/cube\\.arackal\\.org\\/)$/.test(document.querySelector('#results [data-share="status"]').textContent)`);
    const after = await browser.evalJs(`performance.getEntriesByType('resource').slice(${before}).map((e) => e.name).filter((n) => !n.startsWith('blob:'))`);
    assert.deepEqual(after, [], 'making and saving the card loads nothing');

    // A new game puts the panel away.
    await browser.press('Escape');
    await browser.waitFor(`document.getElementById('results').hidden`);

    // The race summary, with a made-up finished match (a real one needs two linked browsers).
    await browser.setViewport(390, 844, true);
    await browser.goto(`${base}/race/`);
    await browser.waitFor(`typeof window.raceResult === 'function' && !document.getElementById('share-open').hidden`);
    assert.equal(await browser.evalJs(`window.raceResult()`), null);
    await browser.evalJs(`(() => {
      window.raceResult = () => ({ names: ['WWWWWWWWWWWWWWWWWWWW', 'Tobias'], rounds: [{ times: [Infinity, 15480] }, { times: [14900, 14900] }, { times: [13370, 14890], plus: [true, false] }] });
      document.body.dataset.view = 'over';
      document.getElementById('share-open').click();
    })()`);
    await browser.waitFor(`!document.getElementById('share-panel').hidden`);
    const raceCardEl = `document.querySelector('#share-result [data-share="card"]')`;
    assertCard(await browser.evalJs(`(${INK})(${raceCardEl})`), [1200, 630], 'race link preview');
    assert.equal(await browser.evalJs(`${raceCardEl}.getAttribute('aria-label')`),
      'cube·type 1v1 race result: WWWWWWWWWWWWWWWWWWWW and Tobias tied 1–1 over 3 rounds · 1 tie. Best times: WWWWWWWWWWWWWWWWWWWW 13.37+, Tobias 14.89.');
    await browser.evalJs(`document.querySelector('#share-result [data-size="tall"]').click()`);
    assertCard(await browser.evalJs(`(${INK})(${raceCardEl})`), [1080, 1920], 'race story');
    const raceLayout = await browser.evalJs(`({
      overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
      send: document.querySelector('#share-result [data-share="send"]').textContent,
      copyHidden: document.querySelector('#share-result [data-share="copy"]').hidden,
    })`);
    assert.deepEqual(raceLayout, { overflow: false, send: 'Download PNG', copyHidden: false });
    // A rematch or leaving ends the summary and closes the panel.
    await browser.evalJs(`document.body.dataset.view = 'race'`);
    await browser.waitFor(`document.getElementById('share-panel').hidden`);

    assert.deepEqual(browser.errors, [], `Uncaught browser errors: ${browser.errors.join(' | ')}`);
  } finally {
    await browser.close();
    server.close();
  }
});
