# Share cards

The results sheet (sprint, zen and drill) and the race summary each have a **share** button. It opens a
preview of a result card and lets you send it as a PNG.

<p align="center"><img src="images/share/solo-sprint-wide.png" width="600" alt="A sprint card: cube·type, sprint · new best, time 24.31, wpm 62, moves 58, acc 98%, a cube mark and cube.arackal.org"></p>
<p align="center"><sub>Every result in these pictures is made up.</sub></p>

## What is on a card

| Card | Shows |
| --- | --- |
| Sprint | Time, wpm, moves, accuracy, and "new best" when it is one |
| Zen | Time, solves, wpm, accuracy |
| Drill | Moves per minute, moves, wpm, accuracy |
| 1v1 race | Both names, the score, each player's best time, the number of rounds and ties |

Every card also carries the cube·type wordmark and the site address, `cube.arackal.org`.

A solo card uses your current theme. A race card always uses the default (soft) look, because the race page
has no themes.

<p align="center">
  <img src="images/share/race-wide.png" width="425" alt="A race card: Mira 3, Tobias 1, best times 13.37 and 13.95, 4 rounds">
  <img src="images/share/solo-sprint-daylight-wide.png" width="425" alt="The sprint card in the daylight theme">
</p>

## Sizes and safe areas

| Size | Pixels | Made for | Safe area |
| --- | --- | --- | --- |
| link preview | 1200 × 630 | Link previews, posts, chat | 72 px left and right, 56 px top and bottom |
| story | 1080 × 1920 | Stories and short-video overlays | 250 px top, 340 px bottom, 96 px left and right |

The background fills the whole picture. All text and the cube mark stay inside the safe area, so the
profile row at the top of a story and the caption and buttons at the bottom don't cover them. On the story
size that leaves a 888 × 1330 px area, from y = 250 to y = 1580.

<p align="center">
  <img src="images/share/solo-sprint-tall.png" width="250" alt="The sprint card at story size">
  <img src="images/share/race-tall.png" width="250" alt="The race card at story size: one row per player with the score at the right">
</p>

## Long names, DNFs and ties

- A name first shrinks to fit its space. If it is still too wide at the smallest size, it is cut with an
  ellipsis. Race names are at most 20 characters.
- A player whose solves were all DNFs gets `DNF` as their best time. A best time that carried a +2 keeps
  its `+`.
- Rounds that tied are counted on the card ("4 rounds · 1 tie"). If the score itself is level, nobody is
  marked as the winner.

<p align="center">
  <img src="images/share/race-long-names-wide.png" width="425" alt="A race card with a 20-letter name cut with an ellipsis">
  <img src="images/share/race-dnf-tie-wide.png" width="425" alt="A race card where one player's best is DNF and one round tied">
</p>

## Reading it small

The smallest text on a card is 30 px, and the time or score is drawn at about 200 px. At about 300 px wide, the
size of a link preview in a feed, the wordmark, names, score and times stay readable:

<p align="center"><img src="images/share/thumbnails.png" width="860" alt="Six cards shown at 300 px wide"></p>

Labels are drawn with at least 4.5:1 contrast against the background, and the accent numbers with at least
3:1. If a theme's grey is fainter than that (the classic theme's is), the card moves it toward the text
color until it passes.

## Sending it

If the browser can share files (most phones), **share image** opens the share sheet with the PNG.
Otherwise the button is **download png**, and **copy link** sits beside it.

The copied link is the plain site address (`https://cube.arackal.org/`, or `/race/` for a race card).
It has no name, room code or result in it.

The card is drawn in your browser on a canvas. Making or sending it loads nothing and stores nothing, and
it uses only fonts the page has already loaded.

The button is reachable from the keyboard: on the results sheet, shift+tab moves to **go again**, tab to
**share**, and enter or space presses it.

## For developers

| File | Job |
| --- | --- |
| `src/share/model.js` | Turns a run or a finished race into what the card says; fits text to a width |
| `src/share/card.js` | The two sizes and their safe areas, card colors, and the canvas drawing |
| `src/share/panel.js` | The panel: preview, size buttons, share, download, copy link |
| `race/share.js` | Adds the panel to the race summary |
| `test/helpers/share-samples.html` | Every sample card on one page, with made-up results |
| `test/helpers/share-shots.js` | Writes the pictures in `docs/images/share/` |

To redraw the pictures, with `CR_CHROME` set to a Chrome for Testing headless shell:

```bash
node test/helpers/share-shots.js
```
