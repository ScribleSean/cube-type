import { VIEWS, FACE_NAME } from '../scene.js';
import { escapeHtml } from '../html.js';

const spaced = (id) => id.split('').join(' ');

export function createViewPanel({ panel, button, grid, tabs, mirrorRow, hint, getSettings, onChange, drawThumbs, onBeforeOpen }) {
  let editing = 'main';
  const thumbs = {}, canvases = {};
  for (const v of VIEWS) {
    const b = document.createElement('button');
    b.className = 'vbtn';
    b.title = v.id.split('').map((f) => FACE_NAME[f]).join(', ');
    b.innerHTML = `<canvas width="120" height="120"></canvas><span>${spaced(v.id)}</span>`;
    b.addEventListener('click', () => onChange(editing === 'main' ? { view: v.id } : { mirror: v.id }, `${editing} · ${spaced(v.id)}`));
    grid.appendChild(b);
    thumbs[v.id] = b;
    canvases[v.id] = b.querySelector('canvas');
  }
  tabs.querySelectorAll('[data-edit]').forEach((b) => b.addEventListener('click', () => { editing = b.dataset.edit; draw(); }));
  mirrorRow.querySelectorAll('[data-mirror]').forEach((b) => b.addEventListener('click', () =>
    onChange({ mirror: b.dataset.mirror }, b.dataset.mirror === 'off' ? 'mirror off' : 'mirror · opposite of main')));

  function draw() {
    const s = getSettings();
    const current = editing === 'main' ? s.view : s.mirror;
    for (const id in thumbs) thumbs[id].classList.toggle('on', id === current);
    tabs.querySelectorAll('[data-edit]').forEach((b) => b.classList.toggle('on', b.dataset.edit === editing));
    mirrorRow.querySelectorAll('[data-mirror]').forEach((b) => b.classList.toggle('on', b.dataset.mirror === s.mirror));
    mirrorRow.hidden = editing !== 'mirror';
    hint.textContent = editing === 'main' ? 'main view · words and notation follow this one' : 'mirror view · the small corner view';
  }
  return popover(panel, button, () => { draw(); drawThumbs(canvases); }, draw, onBeforeOpen);
}

export function createProfilePanel({ panel, button, list, form, input, exportButton, importButton, copyLinkButton, fileInput, profiles, onChange, onToast, onBeforeOpen, encodeTransfer }) {
  let confirming = null, renaming = null;

  function draw() {
    const active = profiles.active();
    button.textContent = button.title = active.name;
    list.innerHTML = '';
    for (const p of profiles.list()) {
      const row = document.createElement('div');
      row.className = 'prow' + (p.id === active.id ? ' on' : '');
      if (renaming === p.id) {
        row.innerHTML = `<input class="pname-input" maxlength="20" aria-label="new name"><button data-act="save">save</button>`;
        const inp = row.querySelector('input');
        inp.value = p.name;
        setTimeout(() => inp.focus(), 0);
        const save = () => { profiles.rename(p.id, inp.value); renaming = null; draw(); };
        inp.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') save(); if (e.key === 'Escape') { renaming = null; draw(); } });
        row.querySelector('[data-act="save"]').addEventListener('click', save);
      } else if (confirming === p.id) {
        row.innerHTML = `<span class="pname">delete ${escapeHtml(p.name)} and all its stats?</span><button data-act="yes" class="danger">delete</button><button data-act="no">keep</button>`;
        row.querySelector('[data-act="yes"]').addEventListener('click', () => { profiles.remove(p.id); confirming = null; onChange(); draw(); });
        row.querySelector('[data-act="no"]').addEventListener('click', () => { confirming = null; draw(); });
      } else {
        const solves = p.records.filter((r) => r.mode === 'sprint').length;
        row.innerHTML = `<button class="pname" data-act="pick">${escapeHtml(p.name)} <span>${solves} solves</span></button>
          <button data-act="rename" aria-label="rename ${escapeHtml(p.name)}">rename</button>
          ${profiles.list().length > 1 ? `<button data-act="delete" aria-label="delete ${escapeHtml(p.name)}">delete</button>` : ''}`;
        row.querySelector('[data-act="pick"]').addEventListener('click', () => { if (p.id !== active.id) { profiles.select(p.id); onChange(); } draw(); });
        row.querySelector('[data-act="rename"]').addEventListener('click', () => { renaming = p.id; draw(); });
        const del = row.querySelector('[data-act="delete"]');
        if (del) del.addEventListener('click', () => { confirming = p.id; draw(); });
      }
      list.appendChild(row);
    }
  }
  input.addEventListener('keydown', (e) => e.stopPropagation());
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (!input.value.trim()) return;
    profiles.create(input.value);
    input.value = '';
    onChange();
    draw();
  });
  if (exportButton) {
    exportButton.addEventListener('click', () => {
      const json = JSON.stringify(profiles.exportData(), null, 2);
      const blob = new Blob([json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'cube-type-profiles.json';
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      if (onToast) onToast('exported profiles');
    });
  }
  if (copyLinkButton && encodeTransfer) {
    copyLinkButton.addEventListener('click', async () => {
      const url = location.origin + location.pathname + encodeTransfer(profiles.exportData());
      try {
        await navigator.clipboard.writeText(url);
        if (onToast) onToast('transfer link copied');
      } catch {
        if (onToast) onToast('could not copy link');
      }
    });
  }
  if (importButton && fileInput) {
    importButton.addEventListener('click', () => { fileInput.value = ''; fileInput.click(); });
    fileInput.addEventListener('change', async () => {
      const file = fileInput.files && fileInput.files[0];
      if (!file) return;
      try {
        const text = await file.text();
        const res = profiles.importData(JSON.parse(text));
        if (!res.ok) { if (onToast) onToast('invalid profile file'); return; }
        onChange();
        draw();
        if (onToast) onToast(`imported ${res.imported} ${res.imported === 1 ? 'profile' : 'profiles'}`);
      } catch {
        if (onToast) onToast('could not read profile file');
      }
    });
  }
  draw();
  // Another tab's save must not wipe a name being typed or a pending delete.
  const redraw = () => { if (renaming || confirming) button.textContent = button.title = profiles.active().name; else draw(); };
  return popover(panel, button, draw, redraw, onBeforeOpen);
}

function popover(panel, button, onOpen, redraw, onBeforeOpen) {
  const api = {
    get open() { return !panel.hidden; },
    toggle(open = panel.hidden) {
      if (open && onBeforeOpen) onBeforeOpen();
      panel.hidden = !open;
      button.classList.toggle('on', open);
      button.setAttribute('aria-expanded', String(open));
      if (open) onOpen();
    },
    contains: (el) => panel.contains(el) || el === button,
    redraw,
  };
  button.addEventListener('click', () => api.toggle());
  return api;
}
