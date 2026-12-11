// Small readers shared by the solo scenarios. They only look at what is on screen.

/** The word shown on the board for a move such as "R'" . */
export async function boardWord(page, move) {
  const word = await page.read(`(() => {
    const chip = [...document.querySelectorAll('.chip')].find((c) => c.querySelector('.nota').textContent === ${JSON.stringify(move)});
    return chip ? chip.querySelector('.typed').textContent + chip.querySelector('.rest').textContent : '';
  })()`);
  if (!word) throw new Error(`No word on the board for ${move}`);
  return word;
}

/** The current word of the last-layer line: its text, whether it is a repeat (⏎), and whether it is the last. Null when every word is done. */
export function lineWord(page) {
  return page.read(`(() => {
    const all = [...document.querySelectorAll('#line .sw')];
    const index = all.findIndex((el) => !el.classList.contains('done'));
    const el = all[index];
    if (!el) return null;
    return { index, last: index === all.length - 1, repeat: el.classList.contains('repeat'), text: [...el.querySelectorAll('.l')].map((l) => l.textContent).join('') };
  })()`);
}

/** A made-up saved profile that has finished the intro, so the game opens straight on the board. */
export function soloStorage(theme) {
  return {
    'cubetype:profiles': JSON.stringify({
      version: 1, active: 'demo',
      profiles: { demo: { name: 'alex', created: 0, onboarded: true, settings: { theme }, records: [] } },
    }),
  };
}
