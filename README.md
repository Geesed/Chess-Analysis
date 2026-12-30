# Game Review — free, offline chess analysis

A chess.com-style game review that runs entirely on your machine. No accounts, no subscriptions.

- **Stockfish 17.1** (WASM, multi-threaded) runs in your browser
- Every move is classified: **Brilliant, Great, Best, Excellent, Good, Book, Inaccuracy, Mistake, Miss, Blunder**
- **Opening book** of about 8,000 theory positions, with the opening named (ECO code + name); a known set-up (the London, say) still counts when the database doesn't list it against that particular reply, as long as the engine agrees
- **More detail** dropdown under each explanation: evaluation and winning chances, the main line, the best line and second choice, threats, and the strong and weak points of both sides (also in coach games, following the help settings)
- A **plain-English explanation** of *why*, built from the position in front of you: what the move does, what it allows or prevents, where the engine's line ends up compared with the better move, and what to aim for next
- **Play a bot** rated anywhere from 250 to 3200, with a live coach or a full review afterwards
- **Explore lines during a game** while it waits, clock stopped
- **Your own notes** on any game: text, !? marks, arrows, marked squares and side lines, saved as standard PGN
- **Report** over your last 20–100 games on chess.com or lichess: the mistakes you repeat, with examples and puzzles to match
- **Openings**: what people really play in every opening, how it scores and what Stockfish thinks, plus courses that teach you lines and test you on them at growing intervals
- **Puzzles**: about 12,000 from lichess, matched to your rating, by theme, working offline
- **Library** of annotated games and bookmarked positions
- **Notes after each game**: which kinds of mistakes keep coming back, your weakest phase, the most costly move
- Accuracy and an estimated Elo per player (how well this game was played, given the positions), eval bar, eval graph, best-move arrows
- Game clocks: remaining time for both players, time spent per move, and a note on rushed mistakes (from the PGN clock data chess.com and lichess include)
- Material tracker: captured pieces and the material lead next to each player (hover for piece values)
- **Phones and tablets**: a layout for small screens upright or on their side, moving and drawing by touch, installable, and fully offline
- 9 piece styles + Unicode, 5 board colours
- Load games by **chess.com or lichess username**, paste any PGN/FEN, or reopen your bot games, bookmarks and saved games
- Move pieces on the board to try your own ideas: your move gets classified and explained too

## Run it

Requires [Node.js](https://nodejs.org) 18+.

```bash
npm install      # first time only
npm start        # opens http://localhost:8080
```

On Windows you can just double-click **`start.bat`**.

## Use it offline (and install it)

Open the app once while online and wait until the bottom of the page says **ready offline ✓**. After that it works with no internet, and with the local server stopped.

To install it as an app:

- **Chrome / Edge:** the install icon in the address bar
- **Safari on Mac:** File → Add to Dock
- **iPhone / iPad:** Share → Add to Home Screen, then open it from there once while online
- **Android:** menu → Install app

Fetching new games from chess.com or lichess still needs internet. The last list you fetched for a username is saved, and pasting a PGN always works.

Computers use the full engine (about 80 MB saved once). Phones and tablets use the 7 MB lite engine. Another 7 MB engine is saved for the report.

## On a phone or tablet

Phones only allow offline apps from a secure (HTTPS) address, so the app has to be online somewhere once. `.github/workflows/pages.yml` publishes it to GitHub Pages on each push to `main`, after you set **Settings → Pages → Source** to **GitHub Actions**. `npm run build` makes the same static site in `dist/` for any other host.

1. Open the site on the phone and add it to the home screen as above.
2. Open it from the home screen while online, and wait for **ready offline ✓** at the bottom. That is about 20 MB.
3. From then on it needs no internet. When a new version is out, it is fetched in the background and used the next time you start the app, or at once if you press **Update** at the top. The button turns green when one is ready; until then, pressing it looks for one right away. In the copy that runs from this folder (`npm start`) it only reloads, as that always has what is in the folder.

- The buttons to step through a game are at the bottom, everything else is under ☰.
- To draw, open the notes under the board, pick a colour, then drag for an arrow or tap a square to mark it.
- **Download PGN** opens the share sheet.
- Games, bookmarks and progress are kept on each device separately. On an iPhone the app on the home screen is also separate from Safari.
- If a phone can't run the multi-threaded engine, the app switches to a single-threaded one.

## Using it

| Key / action | Does |
| --- | --- |
| ← → | Previous / next move |
| ↑ ↓ (Home/End) | Start / end of game |
| ⟪ ⟫ buttons | Jump to previous / next key moment (mistakes, brilliancies) |
| F | Flip board |
| B | Bookmark the position |
| Right-click (drag) | Mark a square (draw an arrow); Shift, Ctrl or Alt change the colour |
| Click the graph | Jump to that point in the game |
| Click a category in the summary | Jump to the next move of that type |
| "Best:" / "Opponent's reply:" | Step through that line on the board |
| Drag/click a piece | Explore a side line (Esc to return) |

Depth 16 takes about 10–30 seconds for a typical game. Use 20+ for more reliable results.

## Explore board

**Explore** opens a free board at the starting position, where you move both sides.

- The engine's three best lines, updated as it searches, with its choice as a blue arrow and the evaluation bar. Click a line to preview it, then keep it or go back.
- Every move is rated and explained as in a review.
- Every line you try is kept. Step back and play something else to start a branch; make any branch the main line, or delete it.
- What other players do in the position, with results, and what the opening is about, for as long as the database goes.
- Notes, drawings, bookmarks, saving to the library, copying the PGN or FEN, setting up any position, and playing on against the bot.

The last board you worked on is kept in the browser: open Explore again and choose "Pick up where you left off". A bare FEN under Load game opens here too.

## Notes, bookmarks and the library

Write in **Your notes** next to the board. **Save annotated game** puts the game in the **Library**, and later changes save by themselves. To keep a side line, press **Add to notes** while looking at it. ☆ under the board bookmarks a position. All of this lives in this browser only, so use **Download PGN** for games you want to be sure of; pasting that PGN back in restores the notes.

## Puzzles

Press **Puzzles**. They follow your puzzle rating, or pick a theme such as forks or mate in 2, and easier or harder ones. After a wrong move the engine shows what is wrong with it and you can try again. Only your first try is rated, and a hint counts as a miss. Missed puzzles are kept under **Theme → Puzzles you missed** until you solve them without help.

`node scripts/build-puzzles.mjs` picks a fresh set from the lichess database (Node 22.15+, downloads about 60 MB). It keeps puzzles that many people have played and liked, spread over all ratings.

## Openings

Press **Openings**. About 3,200 named openings are sorted into folders by kind of game, opening and variation; systems that go by several names, such as the London, have one folder. You can also search. **Study this opening** above a game under review, and in the report, comes to the same place.

- **Explore** shows the moves played in each position: how often, how they score, the evaluation and the name. Play any move on the board; one that isn't in the database gets checked by the engine.
- **Learn** builds a course: one sound answer for you against each reply you are likely to meet, most common first. Before each new move you read what the situation asks for, then the move and what it does, then you play the line from memory. Lines you know come back after 1, 3, 7, 16, 35 and 90 days; a slip starts a line over. The number on the button is how many are due.
- Lines run to 8, 12 or 18 moves: choose per course in the Openings window. Longer lines build on what you already know. A line stops earlier where too few games go on.
- **Learn the whole folder**, on top of every folder, makes one course of all the variations in it that people really play, for either side. It starts with a line for each and can go deeper afterwards. Variations in which your own side has already gone clearly wrong are left out.
- **Bundles** do the same for openings that belong together, such as the Anti-Sicilians, gambits for White or defenses with …Bg7. They are listed in `bundles.js`.
- In these courses the variation being trained is named above each line, and **Openings in this set** shows how far you are with each; press one to train it now. Progress is shared with the ordinary courses.
- The London folder has one course for the whole system, whatever Black plays.
- **After the opening: plans and pawn breaks** and **Weak points and what to look out for** open under each position and finished line. The general advice for 39 main openings is written by hand (`openingguide.js`). The breaks and weak points of the position on the board are worked out from it, and the common mistakes and hardest replies come from the games.
- ★ marks the move courses teach. Press ☆ next to another move to learn that one instead.

How often a move is played comes from rated lichess games (not bullet) between players of 1600 and up, so it shows what you will meet. Which move you learn goes by what strong players choose (2500+ against 2300+), if Stockfish agrees. Evaluations are at depth 16, so differences of a tenth or two mean nothing. Progress is kept in this browser only.

## Report

Press **Report**, enter a chess.com or lichess username (or choose **Played here** for your games against the bot) and choose how many games. Several small engines analyse them side by side. The report ranks repeated habits by the winning chances they cost: unprotected pieces, missed or allowed tactics, weakest phase, time trouble, rushed moves, opponent's mistakes not used, winning positions not won, and openings that go badly. Each comes with examples that open the game at that move, and puzzles to practise. Results are kept, so running it again only analyses new games.

## Playing the bot

Press **Play**, pick an opponent, a rating, a colour and a clock, then choose how much help you want:

- **Coach me during the game**
  - Every move is rated and explained, and after a mistake the coach waits so you can try again
  - Challenges and warnings at critical moments, without giving the move away
  - Hints in three steps: the goal, then the piece, then the move
  - "What are you threatening?", unlimited takebacks, and optional suggestion arrows, threat arrows, evaluation bar, engine lines and voice. You can switch any of these during the game. The voice comes from your system, so pick one you like and press Listen; on a Mac, the downloadable Premium and Enhanced voices should sound best
- **Just play, review afterwards**: no help until the game is over

**Start from** lets you begin at any of about 3,200 named openings, a bookmark, the position on the board, or one you set up yourself. "Play from here" under a reviewed game does the same.

**Explore lines** sets the game aside so you can move the pieces for both sides. Lines are rated only as far as your help settings allow, and in that case it counts as a hint. Without a coach it is a plain board, and free.

Beating the bot earns up to three crowns, fewer the more help you used. Finished games are saved under **Load game → Played here**, and an unfinished one can be resumed from the Play window. Both are stored in this browser only.

### How the rating works

From 1320 up, the bot uses Stockfish's own strength limiter. Stockfish can't go lower than that, so below 1320 the bot picks among all legal moves at random, favouring good and natural-looking ones. How random was set by comparing its average loss per contested move with that of real chess.com rapid players (278 games; see `scripts/calibrate-bot.mjs`). Treat the rating as approximate, especially above 1500, where the sample had few players.

## How it works

| File | Role |
| --- | --- |
| `server.js` | Zero-dependency local static server. Sends the cross-origin-isolation headers the multi-threaded engine needs |
| `public/sw.js`, `public/js/pwa.js` | Offline support and updates. `scripts/build-site.mjs` numbers each build, so phones notice a new one |
| `public/js/mobile.js` | Phones: the menu, layout, sharing, installing, keeping the screen on |
| `public/js/engine.js` | UCI wrapper around the Stockfish web worker |
| `public/js/analyzer.js` | Converts evals to win probability and classifies moves (win-% loss thresholds, sacrifice detection for Brilliant, only-move detection for Great) |
| `public/js/chessutil.js` | Chess heuristics: static exchange evaluation, hanging pieces, forks, pins, discovered checks, threats, material outcome of a line |
| `public/js/position.js` | Reads a position's long-term features (pawn structure, king safety, outposts, open files, piece activity), compares two positions, and suggests plans |
| `public/js/explain.js` | Turns the above into sentences, and writes hints |
| `public/js/bot.js` | Picks the bot's moves at a given rating |
| `public/js/play.js` | Games against the bot: turns, clocks, takebacks, the coach |
| `public/js/report.js`, `reportworker.js`, `reportui.js` | The report: summing up games, analysing them in the background, showing the result |
| `public/js/movetree.js`, `explorer.js` | The explore board: moves with branches, and the screen |
| `public/js/repertoire.js`, `openings.js` | Openings: the move tree and which lines to learn, and the screen |
| `public/js/families.js` | Sorts the openings into folders |
| `public/js/bundles.js` | Openings to train together |
| `public/js/openinginfo.js`, `openingguide.js` | What each opening is about, its plans, problems and typical moves |
| `public/js/midgame.js` | Finds pawn breaks and how to support them, and what a side should be working on |
| `public/js/voice.js` | Picks a decent system voice and reads comments out loud |
| `public/js/rating.js` | The estimated Elo: what it looks at in a position, and the level that fits the moves |
| `public/js/board.js` | Board rendering and input |
| `public/js/app.js` | UI glue: import, navigation, side lines, graph, summary |

Explanations are rule-based, not AI-written, so they're instant and free. For quiet moves they compare the position at the end of the engine's line with the one the better move leads to. `npm test` runs the tests.

### How the estimated Elo works

The estimate is a performance rating for one game: how well the moves were played, not a guess at who played them. It uses the position in two steps:

1. A small model (`public/data/rating-model.json`, 26 KB) has learned from about 69,000 evaluated lichess games how much players of each level give away in a given kind of position. It looks at how the game stands, how many moves there are, what is hanging, how exposed the kings are, what the opponent just did and so on.
2. The estimate is the level that would be expected to give away as much, in the positions of this game, as the player did. So a slip in a hard position costs less than the same slip in an easy one, and a better move can only raise the estimate, never lower it.

Checked on 2,779 games between players the model hadn't seen: in decided games the winner gets the higher estimate 92% of the time, and the typical estimate follows real ratings (about 800 for players rated 600-800, 1540 for 1400-1600, 2450 for 2400-2600). One game says little about a player's real strength (r = 0.49), and it isn't meant to: a 1200 who plays a great game gets a high number. The engine's evaluations vary a little from run to run, so analysing a game again can move the estimate by 100 points or so.

lichess games are shown on the lichess scale, everything else on the lower chess.com scale. To train the model again: `node scripts/build-rating.mjs`, then `python3 scripts/train-rating.py` (needs PyTorch, and the games `build-opening-tree.mjs` downloads).

To rebuild the opening book: `node scripts/build-openings.mjs` (downloads the lichess database), then `node scripts/build-opening-tree.mjs` for the moves people play (Node 22.15+, downloads about 540 MB of games and runs Stockfish for some 30 minutes), then `node scripts/build-lines.mjs` for the list of openings.

## Credits & licenses

- Engine: [Stockfish.js](https://github.com/nmrugg/stockfish.js) (GPL). Move logic: [chess.js](https://github.com/jhlywa/chess.js) (BSD-2)
- Puzzles: [lichess puzzle database](https://database.lichess.org/#puzzles) (CC0)
- Opening statistics: [lichess games database](https://database.lichess.org/) (CC0) and, for strong players, the [Lichess Elite Database](https://database.nikonoel.fr/) by nikonoel, selected from it
- Opening names: [lichess-org/chess-openings](https://github.com/lichess-org/chess-openings) (CC0)
- Piece sets from [lichess](https://github.com/lichess-org/lila/blob/master/COPYING.md):
  - cburnett (Colin M.L. Burnett) and merida (Armando Hernandez Marroquin), GPLv2+
  - chessnut (Alexis Luengas), Apache 2.0
  - mpchess (Maxime Chupin), GPLv3+
  - fantasy, celtic and spatial (Maurizio Monge), MIT
  - rhosgfx (RhosGFX), CC0
  - shapes (flugsio), CC BY-SA 4.0

This project is GPL-3.0, to match Stockfish.
