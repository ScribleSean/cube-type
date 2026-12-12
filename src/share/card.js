// Draws a result card on a canvas 2D context. Everything is drawn here: no images, no network, and only
// the fonts the caller names (the share panel passes the ones the page has already loaded).
import { CUBE_FACES } from '../brand.js';
import { fitText } from './model.js';

// Two shapes. `safe` is the part no platform chrome covers; all text stays inside it, the background
// fills the whole canvas. See docs/share-cards.md.
export const SIZES = {
  wide: { key: 'wide', label: 'link preview', width: 1200, height: 630, safe: { top: 56, right: 72, bottom: 56, left: 72 } },
  tall: { key: 'tall', label: 'story', width: 1080, height: 1920, safe: { top: 250, right: 96, bottom: 340, left: 96 } },
};

// The soft theme, the game's default. The solo results screen passes the player's current theme instead.
export const DEFAULT_THEME = {
  colors: { bg: '#2b2d31', bgAlt: '#36383d', sub: '#a8aab1', text: '#ecebe6', main: '#ff9470', stages: ['#8ccaf2', '#f4c859', '#ff9470'] },
  fonts: { ui: 'system-ui, -apple-system, "Segoe UI", sans-serif', mono: 'ui-monospace, "SF Mono", Menlo, Consolas, monospace' },
};

// WCAG contrast of two #rrggbb colors; null if either is in another form.
const rgb = (hex) => (/^#[0-9a-f]{6}$/i.test(hex) ? [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) : null);
export function contrast(a, b) {
  const lum = (c) => { const [r, g, bl] = c.map((v) => v / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * bl; };
  const x = rgb(a), y = rgb(b);
  if (!x || !y) return null;
  const [hi, lo] = [lum(x), lum(y)].sort((p, q) => q - p);
  return (hi + 0.05) / (lo + 0.05);
}
// `color`, moved toward `toward` just far enough to reach `min` contrast on `bg`. A theme's quiet grey can
// be too faint for a picture seen small in a feed.
export function legible(color, bg, toward, min) {
  const from = rgb(color), to = rgb(toward);
  if (!from || !to || !rgb(bg)) return color;
  for (let t = 0; t <= 1; t += 0.05) {
    const mixed = '#' + from.map((v, i) => Math.round(v + (to[i] - v) * t).toString(16).padStart(2, '0')).join('');
    if (contrast(mixed, bg) >= min) return mixed;
  }
  return toward;
}
/** The colors a card is drawn in: the theme's, with labels lifted to 4.5:1 and accents to 3:1 where needed. */
export function cardColors(theme = DEFAULT_THEME) {
  const c = { ...DEFAULT_THEME.colors, ...theme.colors };
  return { ...c, sub: legible(c.sub, c.bg, c.text, 4.5), main: legible(c.main, c.bg, c.text, 3), stages: c.stages.map((s) => legible(s, c.bg, c.text, 3)) };
}

export const safeBox = (size) => ({
  left: size.safe.left, top: size.safe.top, right: size.width - size.safe.right, bottom: size.height - size.safe.bottom,
});

/**
 * Draws `model` (from soloCard or raceCard) at `size` (one of SIZES). Returns the text it placed, each as
 * { text, size, cut, box: { left, right, top, bottom } }, so a test can check fit without pixels.
 */
export function drawCard(ctx, model, size, theme = DEFAULT_THEME) {
  const c = cardColors(theme), f = { ...DEFAULT_THEME.fonts, ...theme.fonts };
  const placed = [];
  const fontOf = (family, weight, px) => `${weight} ${px}px ${family}`;

  // One line of text, shrunk or cut to `width`. `y` is the baseline; `align` is where `x` sits in the line.
  function line(text, x, y, { family = f.ui, weight = 400, max, min = max, width, color = c.text, align = 'left' }) {
    const fit = fitText((t, px) => { ctx.font = fontOf(family, weight, px); return ctx.measureText(t).width; }, text, width, { max, min });
    ctx.font = fontOf(family, weight, fit.size);
    ctx.fillStyle = color;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    const left = align === 'right' ? x - fit.width : align === 'center' ? x - fit.width / 2 : x;
    ctx.fillText(fit.text, left, y);
    placed.push({ text: fit.text, size: fit.size, cut: fit.cut, box: { left, right: left + fit.width, top: y - fit.size * 0.8, bottom: y + fit.size * 0.25 } });
    return fit;
  }

  // Several pieces on one baseline, each its own color: [[text, color], ...].
  function run(pieces, x, y, opts) {
    const all = pieces.map(([t]) => t).join('');
    ctx.font = fontOf(opts.family || f.ui, opts.weight || 400, opts.max);
    const total = ctx.measureText(all).width;
    let at = opts.align === 'right' ? x - total : opts.align === 'center' ? x - total / 2 : x;
    for (const [t, color] of pieces) at += line(t, at, y, { ...opts, color, align: 'left', width: Infinity }).width;
  }

  const wordmark = (x, y, px, align) => run([['cube', c.text], ['·', c.main], ['type', c.text]], x, y, { weight: 700, max: px, align });

  // The cube mark, with each face cut into nine stickers.
  function cube(cx, cy, px) {
    const k = px / 32, at = ([x, y]) => [cx + (x - 16) * k, cy + (y - 16.23) * k];
    const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    ctx.lineJoin = 'round';
    ctx.lineWidth = px * 0.022;
    for (const face of CUBE_FACES) {
      const [p0, p1, p2, p3] = face.points.map(at);
      const point = (u, v) => mix(mix(p0, p1, u), mix(p3, p2, u), v);
      ctx.fillStyle = ctx.strokeStyle = c.stages[face.stage];
      for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
        const g = 0.045, u0 = i / 3 + g, u1 = (i + 1) / 3 - g, v0 = j / 3 + g, v1 = (j + 1) / 3 - g;
        ctx.beginPath();
        [[u0, v0], [u1, v0], [u1, v1], [u0, v1]].forEach(([u, v], n) => { const [x, y] = point(u, v); n ? ctx.lineTo(x, y) : ctx.moveTo(x, y); });
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      }
    }
  }

  const W = size.width, H = size.height, box = safeBox(size), mid = W / 2;
  ctx.fillStyle = c.bg;
  ctx.fillRect(0, 0, W, H);
  const tall = size.key === 'tall';

  if (model.kind === 'race') {
    const [a, b] = model.players;
    const tint = (p) => (p.winner ? c.main : c.text);
    if (!tall) {
      wordmark(box.left, 116, 60);
      line('1v1 race', box.right, 112, { max: 36, width: 400, color: c.sub, align: 'right' });
      // Names across the top, the score in the middle with each player's best beside it.
      const half = (box.right - box.left) / 2 - 28;
      const side = (p, x, align) => {
        if (p.winner) line('winner', x, 196, { max: 30, width: half, color: c.main, align });
        line(p.name, x, 256, { weight: 700, max: 56, min: 32, width: half, color: c.text, align });
        line('best', x, 372, { max: 30, width: 300, color: c.sub, align });
        line(p.best, x, 436, { family: f.mono, max: 58, min: 36, width: 300, color: c.text, align });
      };
      side(a, box.left, 'left');
      side(b, box.right, 'right');
      line(a.score, mid - 62, 452, { family: f.mono, weight: 500, max: 190, min: 90, width: 150, color: tint(a), align: 'right' });
      line('–', mid, 436, { family: f.mono, max: 110, width: 110, color: c.sub, align: 'center' });
      line(b.score, mid + 62, 452, { family: f.mono, weight: 500, max: 190, min: 90, width: 150, color: tint(b), align: 'left' });
      line(model.rounds, box.left, 558, { max: 36, width: 520, color: c.sub });
      line(model.site, box.right, 558, { max: 36, width: 420, color: c.sub, align: 'right' });
    } else {
      wordmark(mid, 350, 84, 'center');
      cube(mid, 600, 330);
      line('1v1 race', mid, 836, { max: 44, width: 600, color: c.sub, align: 'center' });
      // A scoreboard: one row per player, the score at the right.
      const row = (p, y) => {
        if (p.winner) line('winner', box.left, y - 92, { max: 38, width: 600, color: c.main });
        line(p.name, box.left, y, { weight: 700, max: 80, min: 44, width: 660, color: c.text });
        line(`best ${p.best}`, box.left, y + 78, { family: f.mono, max: 48, min: 36, width: 660, color: c.sub });
        line(p.score, box.right, y + 62, { family: f.mono, weight: 500, max: 230, min: 110, width: 190, color: tint(p), align: 'right' });
      };
      row(a, 1030);
      ctx.fillStyle = c.bgAlt;
      ctx.fillRect(box.left, 1156, box.right - box.left, 4);
      row(b, 1312);
      line(model.rounds, mid, 1468, { max: 42, width: 800, color: c.sub, align: 'center' });
      line(model.site, mid, 1548, { max: 44, width: 800, color: c.sub, align: 'center' });
    }
    return placed;
  }

  const tag = model.best ? [[model.mode, c.sub], [' · ', c.sub], ['new best', c.main]] : [[model.mode, c.sub]];
  if (!tall) {
    wordmark(box.left, 116, 60);
    run(tag, box.right, 112, { max: 36, align: 'right' });
    cube(960, 322, 330);
    line(model.hero.label, box.left, 226, { max: 36, width: 600, color: c.sub });
    line(model.hero.value, box.left - 6, 404, { family: f.mono, weight: 500, max: 200, min: 96, width: 690, color: c.main });
    model.stats.forEach((s, i) => {
      const x = box.left + i * 210;
      line(s.label, x, 486, { max: 32, width: 190, color: c.sub });
      line(s.value, x, 558, { family: f.mono, max: 60, min: 36, width: 190, color: c.text });
    });
    line(model.site, box.right, 558, { max: 36, width: 420, color: c.sub, align: 'right' });
  } else {
    wordmark(mid, 350, 84, 'center');
    cube(mid, 640, 400);
    run(tag, mid, 940, { max: 44, align: 'center' });
    line(model.hero.label, mid, 1030, { max: 42, width: 800, color: c.sub, align: 'center' });
    line(model.hero.value, mid, 1250, { family: f.mono, weight: 500, max: 250, min: 110, width: box.right - box.left, color: c.main, align: 'center' });
    const col = (box.right - box.left) / model.stats.length;
    model.stats.forEach((s, i) => {
      const x = box.left + col * (i + 0.5);
      line(s.label, x, 1352, { max: 38, width: col - 24, color: c.sub, align: 'center' });
      line(s.value, x, 1436, { family: f.mono, max: 76, min: 44, width: col - 24, color: c.text, align: 'center' });
    });
    line(model.site, mid, 1548, { max: 44, width: 800, color: c.sub, align: 'center' });
  }
  return placed;
}

/** Sizes `canvas` to `size` and draws the card on it. */
export function renderCard(canvas, model, size, theme) {
  canvas.width = size.width;
  canvas.height = size.height;
  return drawCard(canvas.getContext('2d'), model, size, theme);
}
