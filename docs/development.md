# Development

The game is plain HTML, CSS and ES modules, with no build step and no npm dependencies. `vendor/three.min.js`
is three.js r128 (MIT), copied from cdnjs. Its sha512 matches the SRI hash that cdnjs publishes.
`vendor/peerjs.min.js` is PeerJS 1.5.5 (MIT, license in `vendor/peerjs-LICENSE`), copied from jsDelivr/cdnjs with its trailing `sourceMappingURL` comment removed, used only by the 1v1 race at `/race/`.

## Run

```bash
python3 -m http.server 5178
```

Open http://localhost:5178. Modules don't load from `file://`, so use a server. `npm start` runs the same command.

## Test

```bash
npm test
```

This runs `node --test` on `test/*.test.js`: cube moves, the last-layer planner, the player frame,
finesse, stats, drill, typing, keys, profiles, the word picker and word pools, plus the game flow,
intro, overlays, share cards and word line with stubbed DOM objects.

`test/browser.test.js` drives a real browser. It is skipped unless `CR_CHROME` points to a Chrome for
Testing headless shell. On Linux a distro Chromium works too: point `CR_CHROME` at it, for example
`/snap/bin/chromium`.

## QA clicker

`npm run qa -- <url>` clicks through a deployed site as a first-time visitor at a phone and a desktop size and writes `qa-report.md` and `qa-report.json`. It needs `CR_CHROME`, like the browser tests. See [qa/README.md](../qa/README.md).

## Layout

| File | Job |
| --- | --- |
| `src/cube.js` | Cube model, moves, stage detection, last-layer planner, player frame |
| `src/words.js` | Word pools per move and intensity |
| `src/picker.js` | Smooth-typing score and weighted pick ([details](word-picker.md)) |
| `src/typing.js` | The typing rules every mode shares: letters are kept, errors count once |
| `src/finesse.js` | Wasted-turn counter ([details](finesse.md)) |
| `src/stats.js` | Best, ao5, ao12, means |
| `src/profiles.js` | Profiles, settings, history, and JSON export/import in localStorage; parses what it loads |
| `src/migrate.js` | Encodes/decodes one-time `#migrate=` profile transfer payloads |
| `old-origin/index.html`, `old-origin/404.html` | Identical redirect pages for `cube-type.arackal.org` after cutover (`404.html` ensures every deep path such as `/race/#CODE` forwards on GitHub Pages); forward saved `localStorage` profiles to `https://cube.arackal.org/#migrate=...` |
| `src/html.js` | The one HTML escaper (`escapeHtml`) |
| `src/storage.js` | localStorage reads and writes that catch errors |
| `src/keys.js` | Where a key press goes: the game, the menu bar or the browser |
| `src/brand.js` | Logo marks and the favicon (`?logo=cube`, `caret` or `turn` previews one) |
| `src/race-route.js` | Routes `?race` and legacy `#CODE` invite links to `race/` |
| `src/drill.js` | Drill move picker |
| `src/sound.js` | Synthesized sounds |
| `src/scene.js` | three.js cube, animation, arrows, cameras, swipes |
| `src/ui/*.js` | Board, word stream, typed-word echo, HUD, panels, overlays, intro |
| `src/share/*.js` | Result cards: what a card says, the canvas drawing, and the share panel ([details](share-cards.md)) |
| `src/game.js` | Modes, typing and flow; the entry point |
| `qa/` | First-time-user QA clicker for the deployed site (not shipped to players) |
| `race/` | Standalone 1v1 cube race (`/race/`): same scramble, live WebRTC timer race, first to 3 wins |

The logic modules (`cube`, `picker`, `finesse`, `stats`, `typing`) don't touch the DOM, so they run under Node.

## How the cube model works

The cube is 54 stickers. Each has a position (a cubie at -1, 0 or 1 on each axis), an outward normal and a
color. A move picks the stickers in its layer and turns their position and normal a quarter turn
about the move's axis. Stage detection compares each sticker with the center of its face, so it
works in any orientation.

The last-layer planner rotates the cube so the unsolved layer is on top. Then it tries each
algorithm, with every U turn before it (and after it, for PLL), and keeps the shortest one that
reaches the goal. The tests run it on 2,000 random last-layer cases.

The player frame handles camera views. If you look from the back-right, the face on your left is
world R, so the game calls it F. `toWorld(move, k)` translates a move, where `k` is the number of
quarter turns about the vertical axis. A test checks that a translated move equals turning the whole
cube, making the move and turning back.

## 1v1 race network

Solo cube·type makes no network requests beyond Google Fonts. The optional 1v1 race at `/race/` links two browsers directly over WebRTC (PeerJS). PeerJS's public broker is used to find the other player by room code, and Google's STUN server to find each browser's public address. When a direct link can't be made, the link may be relayed through Cloudflare's TURN service (`country-race-turn.scriblesean.workers.dev`). Times, scores and display names go only between the two browsers; saved names and room state stay in the browser's localStorage.

## Deploy

GitHub Pages serves the repository root from `main`. Pushing to `main` updates the site.
