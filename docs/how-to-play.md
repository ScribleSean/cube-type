# How to play

## Turning the cube

The first time you open the game, a short intro sets your name, your settings and a mode to start in.
You can replay it from the profile menu.

Each move has a word. Type the word and that layer turns, with no space needed. What you type shows
under the cube. The game doesn't delete or correct your typing. Wrong letters stay in red until you
backspace them, and a move happens only when what you typed is exactly its word.

- The first letter of a word is its face: `r` words turn R, `u` words turn U, and so on.
- Words about going forward turn clockwise, and words about going back turn counter-clockwise.
- **Enter** repeats your last turn, so a word then enter is a double: `rush` ⏎ is R2. Typing the word twice works too.
- Backspace removes a letter. Ctrl, alt or cmd + backspace clears the whole word.
- Wrong letters count against accuracy.

Notation is standard WCA. `U` turns the top face clockwise as you look straight at it, and `U'` turns it
counter-clockwise.

| Moves | What turns |
| --- | --- |
| R L U D F B | One face |
| M | Middle slice between L and R, turns like L |
| E | Middle slice between U and D, turns like D |
| S | Middle slice between F and B, turns like F |
| x y z | The whole cube, like R, U and F |

## Rotating the whole cube

| Input | Rotation |
| --- | --- |
| Swipe or drag left / right | y / y' |
| Swipe or drag up / down | x / x' |
| Shift + drag, or a two-finger swipe | z / z' |
| Arrow keys ← → ↑ ↓ | y, y', x, x' |
| Shift + ← → | z', z |

Rotation words such as `xray`, `yaw` and `zen` work too.

## Stages

The bar at the top tracks the four CFOP stages: cross (edges 0/4), F2L (pairs 0/4), OLL and PLL. A
finished stage shows its split time.

When F2L is done, a line of words for your last-layer algorithm replaces the board. The game
picks the algorithm and the U turns before and after it. Type the line like a Monkeytype test: type a
word, press space, type the next. Space moves on even if the word has a typo. The move still happens,
the typo stays in red, and it counts against accuracy. The last word finishes by itself. The second
half of a double shows as ⏎. In an algorithm line, enter does the same as space.
2-look OLL needs two lines and PLL needs one.

If you break a finished stage on purpose, for example opening the cross to insert a pair, the stage
shows `!` until you restore it. Nothing else changes.

## Sprint and zen

Sprint is one timed solve. The clock starts on your first key. When the cube is solved you see your time,
WPM, accuracy, finesse, the split for each stage, and your ao5, ao12 and best.

Zen gives you a new scramble each time you solve, until you press esc (or tap **zen** on a phone). Its
results show your time, solves, average per solve, WPM, accuracy and finesse. The board uses calm words
the whole time.

## Sharing a result

The results screen has a **share** button. It makes a picture of your result in two sizes, one for link
previews and one for stories, and sends it through your device's share sheet or saves it as a PNG.
A finished 1v1 race has the same button. See [Share cards](share-cards.md).

## Drill

Drill shows one move at a time in big notation, like `R'`, with what it means underneath. Type that
move's word on the board and the next move appears. The word lights up only if you take longer than
1.5 seconds to find it. Drill doesn't ask for the same move twice in a row, or for the move that
undoes the last one. Press esc (or tap **drill**) to see moves per minute, accuracy and your best streak.

The **drill** setting picks the moves: **faces** (R L U D F B) or **all moves** (plus M E S and x y z).

## Views

Open **view** to pick a camera. There are 8 corner views, named by the three faces they show
(`U F R` is the standard one). Words move to sit beside their faces, and notation follows the view:
the face on your left is F and the face on your right is R.

The small corner view is the **mirror**. Set it separately: the opposite corner of the main view
(the default), any of the 8 corners, or off.

## Settings

| Setting | Options |
| --- | --- |
| words | **steady**: words change only the first time you reach a new stage. **flux**: words reshuffle after every turn. |
| board | **full**: every word is visible. **focus**: type a face letter to show that face's words. |
| case names | **on**: type the OLL/PLL case name (`sune`, `tperm`) before its algorithm. **off** (default): just the algorithm. |
| sound | Key clicks, a rising note for each clean word, and a chord when you solve. |
| theme | **soft** (default), **frost**, **classic** (the original Monkeytype look), **arcade**, and two light themes: **daylight** and **studio**. |

Each profile keeps its own settings. The bar shows only the settings that apply to the current mode: drill has its own move setting, and words, board and case names appear in sprint and zen.

## Keys

| Key | Action |
| --- | --- |
| tab | New scramble |
| shift+tab | Move to the menu bar. There, tab and shift+tab move between buttons, enter or space presses one, and typing goes back to the game. |
| esc | Stop zen or drill and show results, or start over in sprint. Also closes panels. |
| enter | On the board, repeat the last turn (a double). In an algorithm line, same as space. Restarts from the results screen. |
| space | Next word in an algorithm line. On the board, picks a word that is also the start of a longer one. |
| backspace | Remove the last typed letter (with ctrl, alt or cmd: the whole word) |
