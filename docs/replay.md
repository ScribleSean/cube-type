# Replay

After a sprint, **watch replay** on the results screen plays the solve back, full screen, on the same
cube. **copy replay link** in the replay copies a link to it. Whoever opens the link sees the same
replay, and their browser checks the solve for itself.

<p align="center"><img src="images/replay/theatre-1280.png" width="860" alt="The replay mid-solve: the cube between two dark bars, the typed words on chips under it, a large clock in the corner and a timeline along the bottom"></p>
<p align="center"><sub>A made-up solve. Every image on this page uses it.</sub></p>

## Watching

| Do | Result |
| --- | --- |
| <kbd>space</kbd>, or click the cube | play or pause |
| <kbd>←</kbd> <kbd>→</kbd> | one move back or forward |
| <kbd>shift</kbd> + <kbd>←</kbd> <kbd>→</kbd> | the start of the previous or next stage |
| <kbd>home</kbd> <kbd>end</kbd> | the scramble, or the last move |
| drag the timeline | scrub |
| 0.5× 1× 2× 4× | speed |
| <kbd>esc</kbd>, or close | back to the game |

The timeline has one tick for each move, placed at the moment it happened. Under the ticks, a band shows
each stage in the theme's stage colours (PLL shares OLL's colour, lighter). Above them, a line shows
typing pace over a rolling three seconds.

The replay follows your theme.

<p align="center">
  <img src="images/replay/theme-classic.png" width="280" alt="The replay in the classic theme">
  <img src="images/replay/theme-frost.png" width="280" alt="The replay in the frost theme">
  <img src="images/replay/theme-arcade.png" width="280" alt="The replay in the arcade theme">
  <img src="images/replay/theme-daylight.png" width="280" alt="The replay in the daylight theme">
  <img src="images/replay/theme-studio.png" width="280" alt="The replay in the studio theme">
  <img src="images/replay/theme-soft.png" width="280" alt="The replay in the soft theme">
</p>

When the solve reaches a new stage, the bars close in, the picture holds and a card names the stage with
the time the last one took.

<p align="center">
  <img src="images/replay/stage-beat-1280.png" width="560" alt="The stage card: the cube dimmed behind the word oll, with the f2l time under it">
  <img src="images/replay/stage-beat-390.png" width="180" alt="The same stage card on a phone">
</p>

The replay is always shown from the front-right, white on top, so the notation on each chip matches the
face that turns. A word keeps the letter of the face its player saw, which differs from the chip's
notation if they were playing from another view.

## Verified

A replay holds no result. The page takes the scramble and the moves from the link, plays them on its own
cube model, and works out from that model where each stage ended and whether the cube is solved.

- If it ends solved, the last move brings up **verified solved in your browser**.
- If it does not, the replay says **this replay does not end solved** from the start, and still plays.

Editing a link can change what it shows, but it cannot make an unsolved cube read as solved. The times
are the sender's: the check covers the moves, not how fast they were typed.

<p align="center">
  <img src="images/replay/verified-1280.png" width="430" alt="The end of the replay: a solved cube, the final time, and the mark verified solved in your browser">
  <img src="images/replay/unsolved-1280.png" width="430" alt="A replay with one move changed: the cube is not solved and the note says this replay does not end solved">
</p>

## What is recorded

Only sprints are recorded. Zen and drill record nothing.

For one sprint, the game keeps:

- the scramble
- each turn, in order, including whole-cube rotations
- the time of each turn, in milliseconds since the first key
- the word the turn was typed with, when there was one (a swipe, an arrow key or a repeat with
  <kbd>enter</kbd> has none; neither does a word in the last-layer line that was typed with a slip)

It keeps the last sprint only: in memory, and in the browser's localStorage under `cubetype:replay`, as
the same text a link carries. A new sprint replaces it. It is separate from your profiles and stats.

## What a link contains

A link is the page address followed by `#replay=v1.` and a block of letters and digits. The part after
`#` stays in the browser. Browsers do not send it to the server.

Inside, in order:

| Field | Size |
| --- | --- |
| scramble length, then one byte for each scramble move | up to 40 moves |
| number of moves | up to 500 |
| a two-byte check of the game's word list | |
| for each move: the move (one byte), the time since the move before in 10 ms steps, and the word's number in the game's word list (0 for none) | |

A 150-move solve makes a link of about 800 characters; the longest replay a link can hold, 500 moves, about 2,500.

Times are rounded to 10 ms, so a replay's final time can differ from the results screen by 0.01 s.

## What a link does not contain

- No name, profile, settings, theme, stats or history.
- No date or time of day, and nothing about the device or browser.
- No text. Words travel as numbers into the game's own list, so a link can only show words the game
  already has. If the word list has changed since the link was made, the replay plays without words.
- No stage splits and no "solved" flag. Both are worked out when the link is opened.
- Not the letters you mistyped, your accuracy, or your finesse score.

## Opening a link

Opening a replay link reads it and shows it. It adds nothing to the viewer's stats or history and does
not replace their own last replay. It loads nothing from anywhere else. Closing a replay that was opened
from a link removes it from the address bar and starts a new game.

A link is read strictly. It is refused, with the reason on screen, if it is from an unknown version, has
more than 500 moves, a scramble longer than 40 moves, a move the cube does not have, more than 30
minutes of play, anything after its last move, or characters that are not part of the format.

<p align="center"><img src="images/replay/bad-link-390.png" width="240" alt="A damaged link: the page says this replay can't be played and why"></p>

## Small screens and reduced motion

The replay works from 320 px wide and on a phone held sideways.

With the system's reduce-motion setting on, a replay waits for you to press play, and there are no
closing bars or stage cards: the stage name beside the clock changes instead. The cube still turns, at
the speed you pick.

<p align="center">
  <img src="images/replay/theatre-320.png" width="200" alt="The replay at 320 px wide: cube, clock, word chips, timeline and controls all fit">
  <img src="images/replay/verified-320.png" width="200" alt="The verified mark at 320 px wide, above the cube">
  <img src="images/replay/reduced-motion-1280.png" width="430" alt="With reduced motion: the replay has just passed into f2l and shows no stage card; only the stage label beside the clock has changed">
</p>

## In the code

| File | Job |
| --- | --- |
| `src/replay.js` | The link format (`encode`, `decode`), and `timeline`, which replays a trace on the cube model. No DOM. |
| `src/recorder.js` | Records a sprint as it is played |
| `src/replay-wire.js` | Connects the game to the recorder and the replay screen, and opens `#replay=` links |
| `src/ui/theatre.js`, `theatre.css` | The replay screen |
