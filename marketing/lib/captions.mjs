// Captions: a JSON list of { text, start, end } in seconds. Each one is drawn once by the browser as
// a transparent PNG the size of the video, and ffmpeg lays it over the frames between start and end.
// (Drawing them in the browser avoids ffmpeg's drawtext filter, which many builds leave out.)
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export function readCaptions(file) {
  let list;
  try { list = JSON.parse(readFileSync(file, 'utf8')); } catch (e) { throw new Error(`${file}: not valid JSON (${e.message})`); }
  if (!Array.isArray(list)) throw new Error(`${file}: expected a list of captions`);
  list.forEach((c, i) => {
    const where = `${file}: caption ${i + 1}`;
    if (!c || typeof c.text !== 'string' || !c.text.trim()) throw new Error(`${where} needs "text"`);
    if (c.text.length > 80) throw new Error(`${where} is ${c.text.length} characters; keep captions to 80 or fewer`);
    if (typeof c.start !== 'number' || typeof c.end !== 'number' || !(c.start >= 0) || !(c.end > c.start)) throw new Error(`${where} needs numbers "start" and "end" with 0 <= start < end`);
    if (i && c.start < list[i - 1].end) throw new Error(`${where} starts before caption ${i} ends`);
  });
  return list;
}

/** Trims captions to the clip's length; returns the ones that still show, plus notes on what changed. */
export function fitCaptions(list, seconds) {
  const kept = [], notes = [];
  list.forEach((c, i) => {
    if (c.start >= seconds) { notes.push(`caption ${i + 1} starts after the clip ends (${seconds.toFixed(2)}s); left out`); return; }
    if (c.end > seconds) notes.push(`caption ${i + 1} trimmed to the clip's end (${seconds.toFixed(2)}s)`);
    kept.push({ ...c, end: Math.min(c.end, seconds) });
  });
  return { kept, notes };
}

const page = (width, height, text) => `<!doctype html><meta charset="utf-8"><style>
  html, body { margin: 0; width: ${width}px; height: ${height}px; background: transparent; overflow: hidden; }
  body { display: flex; align-items: flex-end; justify-content: center; }
  p { margin: 0 0 ${Math.round(height * 0.07)}px; max-width: ${Math.round(width * 0.86)}px; padding: .5em .9em; border-radius: .55em;
      background: rgba(18, 19, 22, .86); color: #fff; text-align: center; text-wrap: balance;
      font: 600 ${Math.round(Math.min(width, height) * 0.044)}px/1.25 system-ui, -apple-system, 'Segoe UI', 'Ubuntu Sans', 'DejaVu Sans', sans-serif; }
</style><p></p><script>document.querySelector('p').textContent = ${JSON.stringify(text)};</script>`;

/** Draws each caption at the video's pixel size. Returns [{ file, start, end }]. */
export async function drawCaptions({ browser, captions, width, height, dir }) {
  await browser.setViewport({ width, height, scale: 1, mobile: false });
  await browser.send('Emulation.setDefaultBackgroundColorOverride', { color: { r: 0, g: 0, b: 0, a: 0 } });
  const out = [];
  for (let i = 0; i < captions.length; i++) {
    await browser.goto('data:text/html;charset=utf-8,' + encodeURIComponent(page(width, height, captions[i].text)));
    const file = join(dir, `caption-${String(i + 1).padStart(2, '0')}.png`);
    writeFileSync(file, await browser.screenshot());
    out.push({ file, start: captions[i].start, end: captions[i].end });
  }
  return out;
}
