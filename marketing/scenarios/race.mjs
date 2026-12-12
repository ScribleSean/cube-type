// The 1v1 race, two pages on this machine: one starts a race, the other joins with the room code,
// both run the timer, and the round's result shows on both. The pages are linked by a local stand-in
// for PeerJS (lib/page-peer.js), so the clip shows the real race page without any network.
// The times are scripted timer presses, not real solves.

const pad = '#pad';

export default {
  name: 'race',
  about: '1v1 race: start, join by code, one timed round, the result on both screens.',
  // Two half-size pages, side by side in landscape and stacked in portrait.
  layout: (orient) => (orient === 'portrait'
    ? { stack: 'v', pages: ['a', 'b'].map((id) => ({ id, width: 540, height: 480, scale: 2, mobile: true })) }
    : { stack: 'h', pages: ['a', 'b'].map((id) => ({ id, width: 480, height: 540, scale: 2, mobile: true })) }),
  path: () => '/race/',
  // The page is up, and its Peer is the local stand-in, not the real PeerJS.
  ready: `typeof window.raceState === 'function' && !!window.__capPeer && window.Peer === window.__capPeer.Peer`,
  peer: true,
  storage: () => ({}),
  session: () => ({ 'sbr-ice': '' }), // the race page's own switch for "no relay": it then asks no server
  async run(stage, { wpm }) {
    const { a, b } = stage.pages;
    const view = (v) => `document.body.dataset.view === '${v}'`;
    stage.still('start');
    await stage.wait(500);

    await a.click('#name');
    await a.type('Ada', { wpm });
    await stage.wait(250);
    await a.click('#host');
    await stage.until(a, view('lobby'));
    stage.still('lobby');
    await stage.wait(1100);

    const code = await a.read(`document.getElementById('room-code').textContent`);
    await b.click('#name');
    await b.type('Kai', { wpm });
    await stage.wait(200);
    await b.click('#code');
    await b.type(code, { wpm });
    await stage.wait(250);
    await b.key('Enter');
    await stage.until(a, view('race'));
    await stage.until(b, view('race'));
    await stage.wait(1300);

    // Hold, then let go: the timer starts on release.
    await a.press(pad);
    await stage.wait(120);
    await b.press(pad);
    await stage.wait(520);
    await a.release();
    await stage.wait(90);
    await b.release();
    stage.still('racing');
    await stage.wait(6200);
    await a.click(pad);
    await stage.wait(1150);
    await b.click(pad);
    await stage.until(a, `!document.getElementById('next').hidden`);
    await stage.until(b, `!document.getElementById('next').hidden`);
    await stage.wait(400);
    stage.still('result');
    await stage.wait(1600);
  },
};
