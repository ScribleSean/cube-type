# Launch kit

Copy and shot lists for showing cube·type to people. Nothing here has been posted. Every post is a
draft to edit before use.

The clips and screenshots come from the demo capture in [`marketing/`](../marketing/README.md). Read
[What is staged](../marketing/README.md#what-is-staged) before publishing one: the solve starts from
a set position, and the race clip runs on one machine with scripted times.

## Descriptions

**One line**

Solve a Rubik's cube by typing words. Each word turns one layer.

**Three lines**

cube·type is a browser game where you solve a Rubik's cube by typing.
Every move has a word, and the first letter is the face: `rush` turns R, `recoil` turns R'.
Sprint against the clock, keep solving in zen, or learn the words in drill.

## Short videos

Five scripts, each cut from a clip the capture makes. Times are seconds into the clip. On-screen
events come from the default run (`--seed 7`, `--wpm 95`); check them against your own render if you
change either. The caption lines are the ones in `marketing/captions/`.

### 1. Every move is a word

- **Clip:** `solve-portrait.mp4` (1080x1920, about 17 s). `npm run capture -- solve --orient portrait`
- **Hook (0 to 2 s):** a scrambled cube with a word beside each face, and the caption "Every move is
  a word."

| Time | On screen |
| --- | --- |
| 0 to 1 | The board. Timer at 0.00. A pair of words sits beside each face. |
| 1 to 1.5 | The first word is typed. The bottom layer turns and the cross stage fills in. |
| 1.5 to 7 | Six more words. Each one turns a layer. Two "pair" notes pop up as the pairs go in. |
| 7 to 14 | The board gives way to a line of words for the last layer. It is typed left to right. |
| 14 to 15 | A second, one-word line. The cube is solved and the screen flashes. |
| 15 to 17 | The results card: time, wpm, accuracy, finesse and the split for each stage. |

- **Captions:** "Every move is a word." (0.4 to 3.2) · "Type the word and that layer turns." (3.6 to
  7.0) · "The last layer is a line of words." (7.6 to 11.5) · "cube.arackal.org" (12.5 to the end)
- **Call to action:** Play it in your browser: cube.arackal.org
- **Say in the post:** scripted demo from a set position.

### 2. The last layer is a typing test

- **Clip:** `solve-landscape.mp4` (1920x1080, about 17 s), trimmed to start at 6 s and followed by a
  4 s end card of `solve-landscape-results-1920x1080.png`. About 15 s in all.
  `npm run capture -- solve --orient landscape --no-captions`
- **Hook (0 to 2 s):** the board is swapped for one line of words, and the on-screen text "This
  line solves the top of the cube."

| Time | On screen |
| --- | --- |
| 0 to 1 | The last pair goes in. The board clears and a line of words appears under the cube. |
| 1 to 8 | The line is typed like a typing test: word, space, word. Each word turns a layer. |
| 8 to 9 | One more short line, and the cube is solved. |
| 9 to 11 | The results card. |
| 11 to 15 | Hold on the results still. |

- **Captions (add in your editor; the clip is recorded without them):** "This line solves the top
  of the cube." (0 to 2.5) · "Type a word, press space, type the next." (3 to 7) · "The game picks
  the algorithm. You type it." (7.5 to 10.5) · "cube.arackal.org" (11 to the end)
- **Call to action:** Try a sprint: cube.arackal.org

### 3. Learn the words

- **Clip:** `drill-portrait.mp4` (1080x1920, about 17 s). `npm run capture -- drill --orient portrait`
- **Hook (0 to 2 s):** the drill button is clicked, and one move in big notation (such as `U'`) appears over the cube with what it means, like "top face
  · counter-clockwise" under it.

| Time | On screen |
| --- | --- |
| 0 to 1 | The sprint board. The drill button is clicked. |
| 1 to 2 | Drill starts: a solved cube and one move in big notation. |
| 2 to 14 | Fourteen moves, one at a time. Each word is typed, the layer turns, the next move appears. The streak counts up. |
| 14 to 15 | Esc ends the drill. |
| 15 to 17 | Drill results: moves per minute, moves, accuracy, best streak. |

- **Captions:** "Drill: one move at a time." (0.4 to 4.0) · "The first letter is the face." (4.5 to
  9.0) · "cube.arackal.org" (11 to the end)
- **Call to action:** Learn the words in drill: cube.arackal.org

### 4. Race a friend

- **Clip:** `race-portrait.mp4` (1080x1920) or `race-landscape.mp4` (1920x1080), about 15 s.
  `npm run capture -- race`
- **Hook (0 to 2 s):** two screens. On the first, a name is typed and "Start a race" is clicked. A
  room code appears.

| Time | On screen |
| --- | --- |
| 0 to 1.5 | First screen: name, then "Start a race". The room code and invite link show. |
| 1.5 to 4 | Second screen: name, the code, Join. |
| 4 to 5.5 | Both screens show the same scramble and a 0–0 score. |
| 5.5 to 6 | Both hold the timer pad and let go. Both timers start. |
| 6 to 13 | Timers run. The first player stops, then the second. Each screen shows the other's state: Solving, then Done. |
| 13 to 15 | The round result on both screens: both times, the faster one marked, and the score at 1–0. |

- **Captions:** "Start a race and send the code." (0.4 to 3.4) · "You both get the same scramble."
  (3.9 to 6.0) · "Hold, let go, solve." (6.3 to 11.0) · "First to 3 rounds wins.
  cube.arackal.org/race" (13.0 to the end)
- **Call to action:** Send a friend the code: cube.arackal.org/race
- **Say in the post:** the race is for real cubes. Both players scramble their own cube and time
  the solve. The times in this clip are a scripted demo.

### 5. One solve, six themes

- **Clips:** `solve-landscape.mp4` recorded six times, once per theme, without captions:

  ```bash
  for t in soft frost classic arcade daylight studio; do
    npm run capture -- solve --orient landscape --theme $t --no-captions --out marketing/out/$t
  done
  ```

  The six runs share a seed, so they type the same words at the same moments. You can cut from
  one to the next at any point and the typing carries on. About 17 s.
- **Hook (0 to 2 s):** the board in the default theme, then a hard cut to a light theme with the same
  word half typed.

| Time | On screen |
| --- | --- |
| 0 to 3 | `soft`. The first words are typed. |
| 3 to 6 | Cut to `daylight`. The solve carries on. |
| 6 to 9 | Cut to `arcade`. The last-layer line appears. |
| 9 to 12 | Cut to `frost`. |
| 12 to 15 | Cut to `studio`. The cube is solved. |
| 15 to 17 | Cut to `classic` for the results card. |

- **Captions (add in your editor):** "Six themes." (0.5 to 3) · "Two of them light." (3.5 to 6) ·
  "Same game underneath." (9.5 to 12) · "cube.arackal.org" (13 to the end)
- **Call to action:** Pick a theme: cube.arackal.org

## Text posts

All under 280 characters. Run `npm run capture -- --check` after editing to count them again.

1. **DRAFT** I made a game where you solve a Rubik's cube by typing. Every move has a word. Type the word and that layer turns. It runs in your browser: https://cube.arackal.org/
2. **DRAFT** The first letter is the face. "rush" turns R. "recoil" turns R'. Words about going forward turn clockwise, words about going back turn the other way. That's how you solve a cube from a keyboard. https://cube.arackal.org/
3. **DRAFT** When you reach the last layer, cube·type picks the algorithm and shows it as a line of words. You type it like a typing test: word, space, word. https://cube.arackal.org/
4. **DRAFT** cube·type has three modes. Sprint: one timed solve with a split for each stage. Zen: cubes keep coming until you stop. Drill: one move at a time, to learn the words. https://cube.arackal.org/
5. **DRAFT** New to it? Start in drill. It shows one move, like R', and you type its word. The word only lights up if you take more than 1.5 seconds to find it. https://cube.arackal.org/
6. **DRAFT** cube·type scores finesse: the turns you wasted. Type R, then L, then R' and you've done the same as L, with two turns thrown away. The results card shows it next to your time, wpm and accuracy. https://cube.arackal.org/
7. **DRAFT** There's also a 1v1 race for real cubes. Start a race, send the code, and you both get the same scramble and a timer. First to 3 rounds wins. https://cube.arackal.org/race/
8. **DRAFT** Nothing to install. cube·type runs in the browser, and your stats and profiles stay in your browser's storage. On a phone you can add it to your home screen. https://cube.arackal.org/
9. **DRAFT** Six themes, two of them light. Eight camera angles, plus a small mirror view of the far corner so you can see the faces behind. https://cube.arackal.org/
10. **DRAFT** cube·type is open source under the MIT license. Plain HTML, CSS and JavaScript, with no build step. Clone it, serve the folder, and it runs. https://github.com/ScribleSean/cube-type

## Screenshots

The capture saves these to `marketing/out/stills/` as it records. File names end with the size.
Each still also comes in the other shape; the table lists the one that fits best.

| Still | Command | Size | Shows |
| --- | --- | --- | --- |
| `solve-landscape-board` | `solve` | 1920x1080 | The board before the first key |
| `solve-landscape-line` | `solve` | 1920x1080 | The last layer as a line of words |
| `solve-landscape-results` | `solve` | 1920x1080 | The sprint results card |
| `solve-portrait-board` | `solve` | 1080x1920 | The board on a phone-shaped screen |
| `solve-portrait-line` | `solve` | 1080x1920 | The word line on a phone-shaped screen |
| `solve-portrait-results` | `solve` | 1080x1920 | The results card on a phone-shaped screen |
| `drill-landscape-prompt` | `drill` | 1920x1080 | Drill asking for a move |
| `drill-landscape-results` | `drill` | 1920x1080 | The drill results card |
| `race-landscape-lobby` | `race` | 1920x1080 | Room code on one screen, the join form on the other |
| `race-landscape-racing` | `race` | 1920x1080 | Both timers running |
| `race-landscape-result` | `race` | 1920x1080 | The round result on both screens |
| `race-portrait-result` | `race` | 1080x1920 | The round result, one screen above the other |

For a light-theme set, add `--theme daylight --out marketing/out/daylight` to the `solve` and
`drill` commands. The joined race stills need `ffmpeg`; without it you get one 960x1080 or 1080x960
file per screen.

### Alt text

| Still | Alt text |
| --- | --- |
| `solve-landscape-board` | The cube·type board: a scrambled Rubik's cube in the middle with a pair of words beside each face, a timer at 0.00 and four stage markers for cross, F2L, OLL and PLL. |
| `solve-landscape-line` | A Rubik's cube with its first two layers solved. Under it, a line of words labelled OLL, each with its move above it. The first words are typed and a caret sits on the next. |
| `solve-landscape-results` | Sprint results: time, words per minute, accuracy and finesse in large numbers, then a split for each of the four stages, turns, faults, and a graph of wpm over time. |
| `solve-portrait-board` | The cube·type board on a tall screen: the cube in the middle, word pairs around it, and rows of words for slice moves and rotations along the bottom. |
| `solve-portrait-line` | A tall screen with a partly solved cube and, under it, the last-layer algorithm wrapped onto two lines of words. |
| `solve-portrait-results` | Sprint results on a tall screen: time, wpm, accuracy and finesse, the stage splits, and a wpm graph. |
| `drill-landscape-prompt` | Drill mode: a large move in cube notation over a solved cube, with what it means written under it, and the word board around the cube. |
| `drill-landscape-results` | Drill results: moves per minute, moves done and accuracy in large numbers, then best streak, misses, time and wpm. |
| `race-landscape-lobby` | Two screens side by side. The left shows a five-character room code and an invite link, waiting for an opponent. The right shows the start screen with fields for a name and a code. |
| `race-landscape-racing` | Two screens side by side, each showing the same scramble, a small picture of the scrambled cube, a 0–0 score and a large running timer. |
| `race-landscape-result` | Two screens side by side showing the result of round 1: both players' times with the faster one in green, the score at 1–0, and a button for the next scramble. |
| `race-portrait-result` | Two screens, one above the other, showing the result of round 1 from each player's side. |

## Press blurb

cube·type is a browser game where you solve a Rubik's cube by typing words. Every move has a
word whose first letter is the face it turns, so `rush` turns the right face and `recoil` turns it
back. Once the first two layers are done, the game picks the last-layer algorithms and shows them as
a line of words to type like a typing test. There are three modes (a timed sprint with a split for
each stage, an endless zen mode, and a drill for learning the words), six themes, and stats that stay
in the browser. A separate 1v1 race gives two people the same scramble and a timer for their own
cubes, first to 3 rounds. It is open source under the MIT license and plays at
https://cube.arackal.org/.

## Claims the product supports today

Each one points to where the repo shows it. Check again before a launch, because the game changes.

| Claim | Where it shows |
| --- | --- |
| You solve the cube by typing words. One word turns one layer. | `README.md`, `docs/how-to-play.md` |
| The first letter of a word is its face. Forward words turn clockwise, back words counter-clockwise. | `docs/how-to-play.md`, `src/words.js` |
| Enter repeats the last turn, so a word then Enter is a double turn. | `docs/how-to-play.md` |
| The game picks the OLL and PLL algorithms and shows them as a line of words. | `docs/how-to-play.md`, `src/cube.js` |
| Three modes: sprint, zen and drill. | `README.md` |
| Sprint results show time, wpm, accuracy, finesse and a split for each stage. | `src/ui/overlays.js` |
| Finesse counts wasted turns. | `docs/finesse.md` |
| Words are picked to be easy to type in a row. | `docs/word-picker.md` |
| Six themes, two of them light. | `README.md`, `src/profiles.js` |
| Eight camera views and a mirror view. | `docs/how-to-play.md` |
| Stats and profiles stay in the browser's localStorage. | `README.md`, `src/profiles.js` |
| It runs in the browser with no install. On a phone it can be added to the home screen. | `README.md`, `site.webmanifest` |
| The 1v1 race gives both players the same scramble and a timer. First to 3 rounds wins. | `race/index.html`, `race/race-core.js` |
| The race links two browsers directly when it can, and through a relay when it can't. Times, scores and names go only between the two players. | `docs/development.md` |
| Open source under the MIT license, with no build step. | `LICENSE`, `README.md` |

### Don't claim

- **A solve time or typing speed as a record or a typical result.** The clips are scripted, from a
  set position.
- **That it teaches you to solve a real cube.** The repo doesn't say so. It follows the CFOP stages
  and picks the last-layer algorithms for you.
- **That the race is a typing race.** The race is a timer for real cubes.
- **Player counts, ratings or press.** The repo has none.
- **"No tracking" or "no network" as a promise.** Say what it does: the solo game loads fonts from
  Google Fonts and makes no other network requests, and the race uses a public broker and may use a
  relay (`docs/development.md`).
