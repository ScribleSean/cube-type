// A sprint from a set position: one turn finishes the cross, two F2L pairs go in on the board, then the
// last layer is typed as a line of words, then the results card. The position is loaded with the page's own `cubeType.load` hook; every
// turn after that comes from real key events.
import { boardWord, lineWord, soloStorage } from './shared.mjs';

// The moves that lead to the starting position, shown on screen as the scramble.
const SETUP = "U' R U2 R' U' R U' R' L' U L R U' R' D'";
// The board part of the solve. After it the game plans the last layer itself.
const BOARD = ['D', 'R', 'U', "R'", "L'", "U'", 'L'];

export default {
  name: 'solve',
  about: 'Sprint from a set position: the cross, two pairs, the last layer as a word line, then results.',
  layout: (orient) => ({
    pages: [orient === 'portrait'
      ? { id: 'a', width: 360, height: 640, scale: 3, mobile: true }
      : { id: 'a', width: 1280, height: 720, scale: 1.5, mobile: false }],
  }),
  path: () => '/',
  ready: '!!window.cubeType',
  storage: ({ theme }) => soloStorage(theme),
  async prepare(page) {
    await page.read(`(() => { window.cubeType.load(${JSON.stringify(SETUP)}); document.getElementById('scr').textContent = ${JSON.stringify(SETUP)}; })()`);
  },
  async run(stage, { wpm }) {
    const page = stage.pages.a;
    stage.still('board');
    await stage.wait(900);
    for (const move of BOARD) {
      await page.type(await boardWord(page, move), { wpm });
      await stage.pause(120, 260);
    }
    let shotLine = false;
    for (let guard = 0; guard < 80; guard++) {
      const s = await page.read(`({ over: !document.getElementById('results').hidden, phase: window.cubeType.check().phase, line: !document.getElementById('stream').hidden })`);
      if (s.over || s.phase === 'done') break;
      if (!s.line) throw new Error('The board moves did not reach the last layer; check SETUP and BOARD.');
      const w = await lineWord(page);
      if (!w) { await stage.wait(34); continue; }
      if (!shotLine && w.index === 2) { stage.still('line'); shotLine = true; }
      if (w.repeat) await page.key('Enter');
      else await page.type(w.text, { wpm });
      await stage.pause(40, 110);
      if (!w.last && !w.repeat) { await page.key(' '); await stage.pause(60, 140); }
      if (w.last) await stage.pause(260, 380); // a beat to read the next line before typing it
    }
    await stage.until(page, `!document.getElementById('results').hidden`);
    await stage.wait(500);
    stage.still('results');
    await stage.wait(1500);
  },
};
