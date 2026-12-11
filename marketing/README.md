# Demo capture

`capture.mjs` records a scripted demo of the game in a headless browser. It writes numbered PNG
frames and, when `ffmpeg` is installed, MP4s in two shapes. The same command with the same seed draws
the same frames every time.

![The last layer typed as a line of words, from the solve scenario](sample-poster.png)

The copy that goes with the clips is in [docs/launch-kit.md](../docs/launch-kit.md).

## Requirements

- Node.js 22 or newer.
- `CR_CHROME` set to a Chrome for Testing headless shell binary, the same browser the browser tests
  use. A regular desktop Chrome is refused.
- `ffmpeg` on your `PATH` with `libx264`, for the MP4s. Without it the capture still writes the frames
  and stills, and prints what it skipped.

There are no npm dependencies.

## Run it

```bash
CR_CHROME=/path/to/chrome-headless-shell npm run capture -- solve
```

| Scenario | What it shows | Length |
| --- | --- | --- |
| `solve` (default) | A sprint from a set position: one turn finishes the cross, two pairs go in on the board, the last layer is typed as a line of words, then the results card. | about 17 s |
| `drill` | Drill mode: one move at a time, then the drill results. | about 17 s |
| `race` | The 1v1 race on two pages: start a race, join with the code, one timed round, the result on both screens. | about 15 s |

Each run records both shapes unless you pass `--orient`.

| Option | What it does |
| --- | --- |
| `--orient portrait`, `landscape` or `both` | 1080x1920, 1920x1080, or both (default). |
| `--seed <number>` | Seed for the words, the room code and the typing rhythm. Default 7. |
| `--wpm <number>` | Typing speed. Default 95. |
| `--theme <name>` | `soft` (default), `frost`, `classic`, `arcade`, `daylight` or `studio`. For `solve` and `drill`. |
| `--captions <file>` | Caption file to burn in. Default `marketing/captions/<scenario>.json`. |
| `--no-captions` | Leave captions out. |
| `--no-video` | Frames and stills only. |
| `--fonts` | Load the game's web fonts from Google Fonts. See [Fonts](#fonts). |
| `--out <dir>` | Output folder. Default `marketing/out`. |
| `--check` | Check the caption files and the launch kit's post drafts, then exit. Needs no browser. |

A clip must be 12 to 20 seconds long. If a change to `--wpm` or a scenario puts it outside that, the
capture says so and exits with an error after writing the frames.

## What it writes

Everything goes to `marketing/out/`, which git ignores.

```
marketing/out/
  solve-portrait.mp4              1080x1920, 30 fps, H.264
  solve-landscape.mp4             1920x1080, 30 fps, H.264
  solve-portrait/frames/a/00000.png ...   the frame sequence
  solve-portrait/frames.sha256    one hash over every frame, to compare two runs
  solve-portrait/caption-01.png ...       the caption overlays
  stills/solve-portrait-board-1080x1920.png ...   named screenshots
```

The race has two pages, so it has two frame folders (`frames/a` and `frames/b`). The MP4 puts them
side by side in landscape and one above the other in portrait.

Every clip ends on the results screen, held for 2 seconds. A full run of one scenario writes roughly
100 to 250 MB of frames.

## Captions

A caption file is a JSON list. Times are seconds from the start of the clip.

```json
[
  { "text": "Every move is a word.", "start": 0.4, "end": 3.2 },
  { "text": "cube.arackal.org", "start": 12.5, "end": 20 }
]
```

- `text`: up to 80 characters. Long captions wrap onto two lines.
- `start`, `end`: `end` must be after `start`, and captions can't overlap.
- A caption that runs past the end of the clip is trimmed to it. One that starts after the end is left
  out, with a note.

Edit the file for a scenario in `marketing/captions/`, or keep your own and pass `--captions`. Run
`npm run capture -- --check` to check the files without recording anything. Captions are only added
to the MP4s. The frames and stills never have them.

Each caption is drawn by the browser as a transparent picture the size of the video, and `ffmpeg`
lays it over the frames. This works with `ffmpeg` builds that have no `drawtext` filter.

## How the run stays the same

- Before the page loads, the capture replaces `Math.random`, the clocks, the timers and animation
  frames with its own. Randomness comes from the seed. Time moves only when the capture moves it, one
  video frame at a time, so a slow machine draws the same frames as a fast one.
- CSS animations are paused and stepped by the same clock.
- Typing is real key events sent to the page, one key at a time. The scenario reads each word off the
  screen before typing it.
- The browser is pointed at the local copy of the site. Outside host names fail to resolve, unless
  you pass `--fonts`.

Frames match between runs on the same machine with the same browser. Different machines have
different fonts and graphics drivers, so their frames differ.

## What is staged

Say these plainly if you publish a clip.

- **The solve starts from a set position**, not from a full scramble. The capture loads it with the
  page's `cubeType.load` hook and shows the moves that lead to it where the scramble normally goes.
  The time on the results card is for that short solve.
- **The race is not using the network.** The real race links two browsers with WebRTC through a
  public broker. For the capture, `lib/page-peer.js` stands in for that link and passes messages
  between the two local pages. The race page itself is the real one. The times are scripted timer
  presses, not real solves.
- **The invite link reads `http://cube.arackal.org/...`.** The browser is told that name is the local
  server, so the link on screen looks like the real one, but over `http`. The real site is not
  contacted.
- **Text fields show no blinking caret.** The caret blinks on the browser's own clock, so the capture
  hides it to keep runs the same.
- **The profile name and player names are made up** (`alex`, `Ada`, `Kai`).

## Fonts

The game loads its fonts from Google Fonts. By default the capture blocks that, so it calls no
outside service, and the page falls back to fonts on your machine. The layout is the same but the
letters look different from the live site, and the menu bar can wrap onto a second line.

Pass `--fonts` to let the fonts load. The capture loads every font the page declares before the
first frame. This path depends on the network, so it is the one case where two runs may not match.

## Files

| File | Job |
| --- | --- |
| `capture.mjs` | The command: options, one recording per shape, stills, the video. |
| `lib/stage.mjs` | The capture loop: moves time, takes a screenshot per frame, sends keys and clicks. |
| `lib/page-clock.js` | Runs in the page: the seeded random numbers and the controlled clock. |
| `lib/page-peer.js` | Runs in the race page: the local stand-in for the network link. |
| `lib/browser.mjs` | Starts the headless browser and talks to it. |
| `lib/captions.mjs` | Reads, checks and draws captions. |
| `lib/encode.mjs` | The `ffmpeg` calls. |
| `lib/serve.mjs` | Serves the repository on a local port. |
| `scenarios/*.mjs` | One file per scenario. Copy one to make another, then add it to the list in `capture.mjs`. |
| `captions/*.json` | The default captions for each scenario. |
