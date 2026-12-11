// The share panel: a preview of the result card in two sizes, and a way to send it. Used by the solo
// results sheet and the race summary. Nothing here talks to a server: the image is made in the page and
// handed to the device's share sheet, or saved as a file.
import { SIZES, DEFAULT_THEME, renderCard } from './card.js';

const WORDS = {
  share: 'share image', save: 'download png', copy: 'copy link',
  saved: 'image saved', copied: 'link copied', failed: 'could not make the image',
};

const GENERIC = /^(serif|sans-serif|monospace|system-ui|ui-[a-z-]+|-apple-system|BlinkMacSystemFont)$/i;
// Keeps a named font only if the page has already loaded it in every weight the card uses. Drawing with
// one that isn't loaded would make the browser fetch it; the card never fetches anything.
export function loadedFonts(stack, weights, fonts) {
  const ready = (family) => weights.every((w) => { try { return fonts.check(`${w} 40px ${family}`, 'cube·type 0123'); } catch { return false; } });
  return String(stack || '').split(',').map((s) => s.trim()).filter(Boolean).filter((family) => GENERIC.test(family) || (fonts ? ready(family) : false)).join(', ');
}

/** The card theme for the page's current cube·type theme, read from its CSS variables. */
export function themeFromPage(doc = document) {
  const css = getComputedStyle(doc.documentElement), v = (name) => css.getPropertyValue(name).trim();
  const d = DEFAULT_THEME.colors;
  return {
    colors: {
      bg: v('--bg') || d.bg, bgAlt: v('--bg-alt') || d.bgAlt, sub: v('--sub') || d.sub, text: v('--text') || d.text, main: v('--main') || d.main,
      stages: [0, 1, 2].map((i) => v(`--stage-${i}`) || d.stages[i]),
    },
    fonts: {
      ui: loadedFonts(v('--font-ui'), [400, 700], doc.fonts) || DEFAULT_THEME.fonts.ui,
      mono: loadedFonts(v('--font-words'), [400, 500], doc.fonts) || DEFAULT_THEME.fonts.mono,
    },
  };
}

const pngOf = (canvas) => new Promise((resolve) => (canvas.toBlob ? canvas.toBlob(resolve, 'image/png') : resolve(null)));

/**
 * Wires the share controls inside `host`. The markup marks its parts with data-share:
 * open (the button), panel, size (one button per data-size), card (the canvas), send, copy, status.
 * `getModel` returns the card model for the result on screen, or null when there is none.
 */
export function createShare({ host, getModel, getTheme = () => DEFAULT_THEME, words = {}, nav = globalThis.navigator, doc = globalThis.document }) {
  const say = { ...WORDS, ...words };
  const part = (name) => host.querySelector(`[data-share="${name}"]`);
  let sizeKey = 'wide', model = null, file = null, drawn = 0, sending = false;

  const fileName = () => `${model.file}-${SIZES[sizeKey].width}x${SIZES[sizeKey].height}.png`;
  // Can this device's share sheet take an image file?
  function sharesFiles() {
    try { return !!(nav?.share && nav.canShare && nav.canShare({ files: [new File([''], 'card.png', { type: 'image/png' })] })); } catch { return false; }
  }
  const status = (text) => { const el = part('status'); if (el) el.textContent = text; };

  function draw() {
    const canvas = part('card'), size = SIZES[sizeKey], turn = ++drawn;
    renderCard(canvas, model, size, getTheme());
    canvas.dataset.size = sizeKey;
    canvas.setAttribute('aria-label', model.alt);
    host.querySelectorAll('[data-share="size"]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.size === sizeKey)));
    // The PNG is made ahead of the tap, and the button waits for it: a share sheet only opens straight
    // from a tap, so the tap must not have to wait for the picture.
    file = null;
    part('send').disabled = true;
    pngOf(canvas).then((blob) => {
      if (turn !== drawn) return;
      if (!blob) return status(say.failed);
      file = new File([blob], fileName(), { type: 'image/png' });
      part('send').disabled = false;
    });
  }

  function open() {
    model = getModel();
    if (!model) return;
    const files = sharesFiles();
    part('send').textContent = files ? say.share : say.save;
    part('copy').textContent = say.copy;
    part('copy').hidden = files;
    status('');
    part('panel').hidden = false;
    part('open').setAttribute('aria-expanded', 'true');
    draw();
    part('panel').scrollIntoView?.({ block: 'nearest' });
  }
  function close() {
    const panel = part('panel');
    if (!panel || panel.hidden) return;
    panel.hidden = true;
    part('open')?.setAttribute('aria-expanded', 'false');
    model = null; file = null; drawn++;
  }

  function download(f) {
    const a = doc.createElement('a'), url = URL.createObjectURL(f);
    a.href = url;
    a.download = f.name;
    a.click();
    const timer = setTimeout(() => URL.revokeObjectURL(url), 30000); // slow browsers read the link well after the click
    timer?.unref?.();
    part('copy').hidden = false;
    status(`${say.saved} · ${f.name}`);
  }

  async function send() {
    const f = file;
    if (!model || !f || sending) return;
    if (sharesFiles()) {
      sending = true; // a second tap while the sheet is up would be refused, and must not become a download
      try { await nav.share({ files: [f], title: 'cube·type', text: model.site }); return; } catch (err) {
        if (err && err.name === 'AbortError') return; // the share sheet was closed
      } finally { sending = false; }
    }
    if (model) download(f);
  }

  async function copy() {
    if (!model) return;
    try { await nav.clipboard.writeText(model.url); status(say.copied); } catch { status(model.url); }
  }

  host.addEventListener('click', (e) => {
    const el = e.target.closest?.('[data-share]');
    const act = el?.dataset.share;
    if (act === 'open') return part('panel').hidden ? open() : close();
    if (act === 'size' && model && SIZES[el.dataset.size]) { sizeKey = el.dataset.size; status(''); return draw(); }
    if (act === 'send') return send();
    if (act === 'copy') return copy();
  });

  return { open, close, get isOpen() { const p = part('panel'); return !!p && !p.hidden; } };
}

/** The panel's markup. `button` adds the page's own button class; the size labels follow the page's wording. */
export function shareHtml({ button = '', wide = 'link preview', tall = 'story' } = {}) {
  const b = button ? ` class="${button}"` : '';
  return `<div class="share-panel" id="share-panel" data-share="panel" hidden>
    <div class="share-sizes" role="group" aria-label="card size">
      <button type="button"${b} data-share="size" data-size="wide" aria-pressed="true">${wide} <span>1200×630</span></button>
      <button type="button"${b} data-share="size" data-size="tall" aria-pressed="false">${tall} <span>1080×1920</span></button>
    </div>
    <canvas class="share-card" data-share="card" role="img" aria-label="result card" width="1200" height="630"></canvas>
    <div class="share-actions">
      <button type="button"${b} data-share="send">share image</button>
      <button type="button"${b} data-share="copy" hidden>copy link</button>
    </div>
    <p class="share-status" data-share="status" role="status" aria-live="polite"></p>
  </div>`;
}
