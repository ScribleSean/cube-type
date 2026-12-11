// Joins the game to its replays. The game calls window.cubeReplay at a handful of points (a new cube,
// a turn, a solved sprint) and hands over its scene once; the recorder, the link and the theatre live here.
// A global rather than an import so the game runs unchanged where there is no replay (its tests, say).
import { load, save } from './storage.js';
import { createRecorder } from './recorder.js';
import { decode, fromHash } from './replay.js';
import { createTheatre } from './ui/theatre.js';

const recorder = createRecorder({ load: () => load('replay', null), save: (payload) => save('replay', payload) });
let theatre = null;

// A #replay= link opens the theatre straight away. It is read, checked and shown; nothing is saved.
function openFromLink() {
  const payload = fromHash(location.hash);
  if (payload === null || !theatre) return;
  const res = decode(payload);
  if (res.ok) theatre.watch(res.trace); else theatre.fail(res.error);
}

window.cubeReplay = {
  begin: (scramble) => recorder.begin(scramble),
  word: (text) => recorder.word(text),
  move: (token, seconds) => recorder.move(token, seconds),
  finish: () => recorder.finish(),
  last: () => recorder.last(),
  get open() { return !!theatre?.open; },

  attach({ scene, resume }) {
    theatre = createTheatre({ scene, onClose: resume });
    document.getElementById('results')?.addEventListener('click', (e) => {
      if (!e.target.closest('[data-act="replay"]')) return;
      const trace = recorder.last();
      if (trace) theatre.watch(trace, { own: true });
    });
    window.addEventListener('hashchange', openFromLink);
    openFromLink();
  },
};
