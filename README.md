# Game Review — free, offline chess analysis

A chess.com-style game review that runs entirely on your machine. No accounts, no subscriptions.

- **Stockfish 17.1** (WASM, multi-threaded) runs in your browser
- Every move is classified: **Brilliant, Great, Best, Excellent, Good, Book, Inaccuracy, Mistake, Miss, Blunder**
- **Opening book** of about 8,000 theory positions, with the opening named (ECO code + name)
- A **plain-English explanation** of *why*, built from the position in front of you: what the move does, what it allows or prevents, where the engine's line ends up compared with the better move, and what to aim for next
- **Play a bot** rated anywhere from 250 to 3200, with a live coach or a full review afterwards
- **Notes after each game**: which kinds of mistakes keep coming back, your weakest phase, the most costly move
- Accuracy per player, eval bar, eval graph, best-move arrows
- Game clocks: remaining time for both players, time spent per move, and a note on rushed mistakes (from the PGN clock data chess.com and lichess include)
- Material tracker: captured pieces and the material lead next to each player (hover for piece values)
- 9 piece styles + Unicode, 5 board colours
- Load games by **chess.com or lichess username**, or paste any PGN/FEN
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

Computers use the full engine (about 80 MB saved once). Phones and tablets use the 7 MB lite engine.

### Put it online (for phones)

Phones need the app served over HTTPS. `.github/workflows/pages.yml` publishes it to GitHub Pages on each push to `main`, after you set **Settings → Pages → Source** to **GitHub Actions**. `npm run build` makes the same static site in `dist/` for any other host.

## Using it

| Key / action | Does |
| --- | --- |
| ← → | Previous / next move |
| ↑ ↓ (Home/End) | Start / end of game |
| ⟪ ⟫ buttons | Jump to previous / next key moment (mistakes, brilliancies) |
| F | Flip board |
| Click the graph | Jump to that point in the game |
| Click a category in the summary | Jump to the next move of that type |
| "Best:" / "Opponent's reply:" | Step through that line on the board |
| Drag/click a piece | Explore a side line (Esc to return) |

Depth 16 takes about 10–30 seconds for a typical game. Use 20+ for more reliable results.

## Playing the bot

Press **Play**, pick an opponent, a rating, a colour and a clock, then choose how much help you want:

- **Coach me during the game**
  - Every move is rated and explained, and after a mistake the coach waits so you can try again
  - Challenges and warnings at critical moments, without giving the move away
  - Hints in three steps: the goal, then the piece, then the move
  - "What are you threatening?", unlimited takebacks, and optional suggestion arrows, threat arrows, evaluation bar, engine lines and voice. You can switch any of these during the game
- **Just play, review afterwards**: no help until the game is over

Beating the bot earns up to three crowns, fewer the more help you used. Finished games are saved under **Load game → Played here**, and an unfinished one can be resumed from the Play window. Both are stored in this browser only.

### How the rating works

From 1320 up, the bot uses Stockfish's own strength limiter. Stockfish can't go lower than that, so below 1320 the bot picks among all legal moves at random, favouring good and natural-looking ones. How random was set by comparing its average loss per contested move with that of real chess.com rapid players (278 games; see `scripts/calibrate-bot.mjs`). Treat the rating as approximate, especially above 1500, where the sample had few players.

## How it works

| File | Role |
| --- | --- |
| `server.js` | Zero-dependency local static server. Sends the cross-origin-isolation headers the multi-threaded engine needs |
| `public/sw.js`, `public/js/pwa.js` | Offline support and installing |
| `public/js/engine.js` | UCI wrapper around the Stockfish web worker |
| `public/js/analyzer.js` | Converts evals to win probability and classifies moves (win-% loss thresholds, sacrifice detection for Brilliant, only-move detection for Great) |
| `public/js/chessutil.js` | Chess heuristics: static exchange evaluation, hanging pieces, forks, pins, discovered checks, threats, material outcome of a line |
| `public/js/position.js` | Reads a position's long-term features (pawn structure, king safety, outposts, open files, piece activity), compares two positions, and suggests plans |
| `public/js/explain.js` | Turns the above into sentences, and writes hints |
| `public/js/bot.js` | Picks the bot's moves at a given rating |
| `public/js/play.js` | Games against the bot: turns, clocks, takebacks, the coach |
| `public/js/board.js` | Board rendering and input |
| `public/js/app.js` | UI glue: import, navigation, side lines, graph, summary |

Explanations are rule-based, not AI-written, so they're instant and free. For quiet moves they compare the position at the end of the engine's line with the one the better move leads to. `npm test` runs the tests.

### Why there's no "game rating"

I tried estimating the Elo level each player showed in a game, from centipawn loss on contested moves. Then I tested it against 740 player-games of real chess.com rapid; `scripts/calibrate-rating.mjs` reproduces it. The trend across rating bands is real: typical loss per contested move falls from about 146 below 600 to about 25 at 2400+. A single game is too noisy to use, though. Estimates landed within ±300 of the player's real level only 48% of the time, and players from about 900 to 1500 look nearly identical. So the app doesn't show one.

To rebuild the opening book: `node scripts/build-openings.mjs` (downloads the lichess database).

## Credits & licenses

- Engine: [Stockfish.js](https://github.com/nmrugg/stockfish.js) (GPL). Move logic: [chess.js](https://github.com/jhlywa/chess.js) (BSD-2)
- Opening names: [lichess-org/chess-openings](https://github.com/lichess-org/chess-openings) (CC0)
- Piece sets from [lichess](https://github.com/lichess-org/lila/blob/master/COPYING.md):
  - cburnett (Colin M.L. Burnett) and merida (Armando Hernandez Marroquin), GPLv2+
  - chessnut (Alexis Luengas), Apache 2.0
  - mpchess (Maxime Chupin), GPLv3+
  - fantasy, celtic and spatial (Maurizio Monge), MIT
  - rhosgfx (RhosGFX), CC0
  - shapes (flugsio), CC BY-SA 4.0

This project is GPL-3.0, to match Stockfish.
