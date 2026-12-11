// Drill mode: the game asks for one move at a time and the scenario types its word. Ends on the
// drill results card.
import { boardWord, soloStorage } from './shared.mjs';

const MOVES = 14;

export default {
  name: 'drill',
  about: 'Drill mode: one move at a time, then the drill results.',
  layout: (orient) => ({
    pages: [orient === 'portrait'
      ? { id: 'a', width: 360, height: 640, scale: 3, mobile: true }
      : { id: 'a', width: 1280, height: 720, scale: 1.5, mobile: false }],
  }),
  path: () => '/',
  ready: '!!window.cubeType',
  storage: ({ theme }) => soloStorage(theme),
  async run(stage, { wpm }) {
    const page = stage.pages.a;
    await stage.wait(700);
    await page.click('nav [data-mode="drill"]');
    await stage.wait(800);
    for (let i = 0; i < MOVES; i++) {
      const move = await page.read(`document.querySelector('#prompt b').textContent`);
      if (i === 3) stage.still('prompt');
      await page.type(await boardWord(page, move), { wpm });
      await stage.pause(240, 420);
    }
    await page.key('Escape');
    await stage.until(page, `!document.getElementById('results').hidden`);
    await stage.wait(500);
    stage.still('results');
    await stage.wait(1500);
  },
};
