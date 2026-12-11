#!/usr/bin/env node
// Records a scripted demo of the site as numbered PNG frames and, when ffmpeg is installed, MP4s.
// See marketing/README.md. Nothing here uploads or posts anything.
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch, browserPath } from './lib/browser.mjs';
import { serve } from './lib/serve.mjs';
import { createStage } from './lib/stage.mjs';
import { installClock } from './lib/page-clock.js';
import { installPeer } from './lib/page-peer.js';
import { readCaptions, fitCaptions, drawCaptions } from './lib/captions.mjs';
import { hasFfmpeg, encodeVideo, joinStills } from './lib/encode.mjs';
import solve from './scenarios/solve.mjs';
import drill from './scenarios/drill.mjs';
import race from './scenarios/race.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..');
const SCENARIOS = { solve, drill, race };
const THEMES = ['soft', 'frost', 'classic', 'arcade', 'daylight', 'studio'];
const FPS = 30, MIN_SECONDS = 12, MAX_SECONDS = 20;
const EPOCH = Date.UTC(2026, 0, 15, 12, 0, 0); // the date the pages see; fixed so nothing depends on today
const FONT_HOSTS = ['fonts.googleapis.com', 'fonts.gstatic.com'];
// The browser is told this name lives on the local server, so invite links on screen read like the
// real ones (over http). The real site is never contacted.
const SITE_HOST = 'cube.arackal.org';
const rel = (p) => relative(process.cwd(), p) || '.';

const USAGE = `Usage: node marketing/capture.mjs [scenario] [options]

Scenarios: ${Object.values(SCENARIOS).map((s) => `${s.name} (${s.about})`).join('\n           ')}

Options:
  --orient <portrait|landscape|both>  Which shape to record. Default: both.
  --seed <number>       Seed for the words, the room code and the typing rhythm. Default: 7.
  --wpm <number>        Typing speed. Default: 95.
  --theme <name>        ${THEMES.join(', ')}. Default: soft. (solve and drill only)
  --captions <file>     Caption file to burn in. Default: marketing/captions/<scenario>.json.
  --no-captions         Leave captions out.
  --no-video            Write frames and stills only, even if ffmpeg is installed.
  --fonts               Let the page load its web fonts from Google Fonts. Off by default: the
                        capture then reaches no outside service and uses the system's fonts.
  --out <dir>           Output folder. Default: marketing/out.
  --check               Check the caption files, then exit. No browser. With --posts <file>, also
                        count the numbered **DRAFT** posts in that file (280 characters each).
  --help                Show this.

Needs CR_CHROME set to a Chrome for Testing headless shell (the same browser the tests use).`;

function parseArgs(argv) {
  const o = { scenario: 'solve', orient: 'both', seed: 7, wpm: 95, theme: 'soft', captions: null, noCaptions: false, video: true, fonts: false, out: join(HERE, 'out'), check: false, posts: null, help: false };
  const value = (i, name) => { if (argv[i + 1] === undefined || argv[i + 1].startsWith('--')) throw new Error(`${name} needs a value`); return argv[i + 1]; };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') o.help = true;
    else if (a === '--check') o.check = true;
    else if (a === '--no-captions') o.noCaptions = true;
    else if (a === '--no-video') o.video = false;
    else if (a === '--fonts') o.fonts = true;
    else if (a === '--orient') o.orient = value(i++, a);
    else if (a === '--seed') o.seed = Number(value(i++, a) || NaN);
    else if (a === '--wpm') o.wpm = Number(value(i++, a));
    else if (a === '--theme') o.theme = value(i++, a);
    else if (a === '--captions') o.captions = resolve(value(i++, a));
    else if (a === '--out') o.out = resolve(value(i++, a));
    else if (a === '--posts') o.posts = resolve(value(i++, a));
    else if (!a.startsWith('-')) o.scenario = a;
    else throw new Error(`Unknown option ${a}`);
  }
  if (!SCENARIOS[o.scenario]) throw new Error(`Unknown scenario "${o.scenario}". Choose one of: ${Object.keys(SCENARIOS).join(', ')}`);
  if (!['portrait', 'landscape', 'both'].includes(o.orient)) throw new Error('--orient must be portrait, landscape or both');
  if (!Number.isInteger(o.seed) || o.seed < 0) throw new Error('--seed must be a whole number, 0 or more');
  if (!(o.wpm >= 20 && o.wpm <= 200)) throw new Error('--wpm must be between 20 and 200');
  if (!THEMES.includes(o.theme)) throw new Error(`--theme must be one of: ${THEMES.join(', ')}`);
  if (o.captions && !existsSync(o.captions)) throw new Error(`No caption file at ${o.captions}`);
  if (o.posts && !existsSync(o.posts)) throw new Error(`No file at ${o.posts}`);
  return o;
}

// --check: things that can be wrong without running a browser.
function check(posts) {
  const problems = [];
  for (const name of Object.keys(SCENARIOS)) {
    const file = join(HERE, 'captions', `${name}.json`);
    try { const n = readCaptions(file).length; console.log(`ok  ${rel(file)}: ${n} captions`); } catch (e) { problems.push(e.message); }
  }
  if (posts) {
    const kit = posts;
    const drafts = [...readFileSync(kit, 'utf8').matchAll(/^\d+\.\s+\*\*DRAFT\*\*\s+(.+)$/gm)].map((m) => m[1].trim());
    drafts.forEach((d, i) => { if ([...d].length > 280) problems.push(`${rel(kit)}: draft ${i + 1} is ${[...d].length} characters (limit 280)`); });
    if (!drafts.length) problems.push(`${rel(kit)}: no numbered **DRAFT** posts found`);
    else console.log(`ok  ${rel(kit)}: ${drafts.length} drafts, longest ${Math.max(...drafts.map((d) => [...d].length))} characters`);
  }
  for (const p of problems) console.error(`problem: ${p}`);
  return problems.length ? 1 : 0;
}

function digest(dirs) {
  const h = createHash('sha256');
  let count = 0;
  for (const dir of dirs) for (const f of readdirSync(dir).sort()) { h.update(readFileSync(join(dir, f))); count++; }
  return { hash: h.digest('hex'), count };
}

async function record(scenario, orient, o, ffmpeg, port) {
  const layout = scenario.layout(orient);
  const cell = layout.pages[0];
  const cellW = Math.round(cell.width * cell.scale), cellH = Math.round(cell.height * cell.scale);
  const n = layout.pages.length;
  const width = layout.stack === 'h' ? cellW * n : cellW, height = layout.stack === 'v' ? cellH * n : cellH;
  const name = `${scenario.name}-${orient}`;
  const dir = join(o.out, name), framesDir = join(dir, 'frames'), stillsDir = join(o.out, 'stills');
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(framesDir, { recursive: true });
  mkdirSync(stillsDir, { recursive: true });
  console.log(`\n${name}: ${width}x${height}, ${FPS} fps, seed ${o.seed}`);

  // Each page gets its own seed, so two race pages don't draw the same player id.
  const clock = (i) => `(${installClock})(${JSON.stringify({ seed: o.seed + i * 7919, epoch: EPOCH, storage: scenario.storage(o), session: scenario.session ? scenario.session(o) : {} })})`;
  const pages = [];
  try {
    for (const spec of layout.pages) {
      const browser = await launch({ site: { host: SITE_HOST, port }, allowHosts: o.fonts ? FONT_HOSTS : [] });
      pages.push({ ...spec, browser });
      await browser.setViewport(spec);
      await browser.send('Runtime.addBinding', { name: '__capSend' });
      await browser.send('Page.addScriptToEvaluateOnNewDocument', { source: clock(pages.length - 1) });
      if (scenario.peer) await browser.send('Page.addScriptToEvaluateOnNewDocument', { source: `(${installPeer})()` });
    }
    // Loading happens in real time with the page's clock stopped at zero.
    for (const p of pages) {
      await p.browser.goto(`http://${SITE_HOST}${scenario.path(o)}`);
      await p.browser.waitFor(scenario.ready);
      // Every declared face, not just the ones on screen now: a face first used later would otherwise
      // arrive mid-capture.
      if (o.fonts) await p.browser.evalJs('Promise.allSettled([...document.fonts].map((f) => f.load())).then(() => document.fonts.ready).then(() => true)');
    }
    const stage = createStage({ pages, fps: FPS, framesDir, seed: o.seed, log: console.log });
    await stage.preroll(300);
    if (scenario.prepare) for (const p of Object.values(stage.pages)) await scenario.prepare(p, o);
    await stage.preroll(400);
    await scenario.run(stage, o);

    const errors = [];
    for (const p of pages) errors.push(...p.browser.errors, ...(await p.browser.evalJs('window.__cap.errors')));
    if (errors.length) throw new Error(`The page reported errors during the capture:\n  ${errors.join('\n  ')}`);

    const frameDirs = pages.map((p) => join(framesDir, p.id));
    const seconds = stage.seconds;
    const d = digest(frameDirs);
    writeFileSync(join(dir, 'frames.sha256'), `${d.hash}  ${d.count} frames\n`);
    console.log(`  frames: ${rel(framesDir)} (${d.count} files, ${seconds.toFixed(2)}s)`);
    console.log(`  frames sha256: ${d.hash}`);

    const frameFile = (p, f) => join(framesDir, p.id, String(f).padStart(5, '0') + '.png');
    for (const s of stage.stills) {
      const target = join(stillsDir, `${name}-${s.name}-${width}x${height}.png`);
      if (n === 1) copyFileSync(frameFile(pages[0], s.frame), target);
      else if (ffmpeg) await joinStills({ inputs: pages.map((p) => frameFile(p, s.frame)), stack: layout.stack, output: target });
      else pages.forEach((p) => copyFileSync(frameFile(p, s.frame), join(stillsDir, `${name}-${s.name}-${p.id}-${cellW}x${cellH}.png`)));
    }
    console.log(`  stills: ${stage.stills.map((s) => s.name).join(', ')} -> ${rel(stillsDir)}${n > 1 && !ffmpeg ? ' (one file per page; joining them needs ffmpeg)' : ''}`);

    const inRange = seconds >= MIN_SECONDS && seconds <= MAX_SECONDS;
    if (!inRange) console.error(`  problem: the clip is ${seconds.toFixed(2)}s; it must be ${MIN_SECONDS} to ${MAX_SECONDS}s. Change --wpm or the scenario's waits.`);

    const skipped = [];
    const captionFile = o.noCaptions ? null : (o.captions || join(HERE, 'captions', `${scenario.name}.json`));
    if (!o.video) skipped.push(`${name}.mp4 (--no-video)`);
    else if (!ffmpeg) skipped.push(`${name}.mp4 and its captions (ffmpeg is not on PATH)`);
    else {
      let captions = [];
      if (captionFile && existsSync(captionFile)) {
        const fit = fitCaptions(readCaptions(captionFile), seconds);
        for (const note of fit.notes) console.log(`  note: ${note}`);
        captions = await drawCaptions({ browser: pages[0].browser, captions: fit.kept, width, height, dir });
      } else if (captionFile) console.log(`  note: no caption file at ${rel(captionFile)}; encoding without captions`);
      const output = join(o.out, `${name}.mp4`);
      await encodeVideo({ frameInputs: frameDirs.map((f) => join(f, '%05d.png')), stack: layout.stack, fps: FPS, captions, output });
      console.log(`  video: ${rel(output)} (${captions.length} captions)`);
    }
    for (const s of skipped) console.log(`  skipped: ${s}`);
    return inRange;
  } finally {
    for (const p of pages) await p.browser.close();
  }
}

async function main() {
  const o = parseArgs(process.argv.slice(2));
  if (o.help) { console.log(USAGE); return 0; }
  if (o.check) return check(o.posts);
  browserPath(); // fail early, with the helper's own message, if CR_CHROME is missing or wrong
  const scenario = SCENARIOS[o.scenario];
  const ffmpeg = hasFfmpeg();
  if (!ffmpeg) console.log('ffmpeg is not on PATH: writing PNG frames and stills only.');
  if (o.fonts) console.log('--fonts: the page will load its web fonts from Google Fonts.');
  const server = await serve(ROOT);
  let ok = true;
  try {
    for (const orient of o.orient === 'both' ? ['portrait', 'landscape'] : [o.orient]) ok = (await record(scenario, orient, o, ffmpeg, server.port)) && ok;
  } finally {
    server.close();
  }
  return ok ? 0 : 1;
}

main().then((code) => process.exit(code), (err) => { console.error(`capture failed: ${err.message}`); process.exit(1); });
