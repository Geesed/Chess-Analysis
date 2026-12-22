# Game Review — free, local chess analysis

A chess.com-style game review that runs entirely on your machine. No accounts, no subscriptions.

- **Stockfish 17.1** (WASM, multi-threaded) runs in your browser
- Every move is classified: **Brilliant, Great, Best, Excellent, Good, Book, Inaccuracy, Mistake, Miss, Blunder**
- **Opening book** of about 8,000 theory positions, with the opening named (ECO code + name)
- A **plain-English explanation** of *why*: hanging pieces, forks, pins, missed tactics, mate threats, ignored threats, positional hints, and what the better move achieves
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

## How it works

| File | Role |
| --- | --- |
| `server.js` | Zero-dependency static server. Sends the cross-origin-isolation headers the multi-threaded engine needs and proxies the public chess.com / lichess APIs |
| `public/js/engine.js` | UCI wrapper around the Stockfish web worker |
| `public/js/analyzer.js` | Converts evals to win probability and classifies moves (win-% loss thresholds, sacrifice detection for Brilliant, only-move detection for Great) |
| `public/js/chessutil.js` | Chess heuristics: static exchange evaluation, hanging pieces, forks, pins, discovered checks, threats, material outcome of a line |
| `public/js/explain.js` | Turns the above into sentences |
| `public/js/board.js` | Board rendering and input |
| `public/js/app.js` | UI glue: import, navigation, side lines, graph, summary |

Explanations are rule-based, not AI-written, so they're instant and free. They cover concrete tactics well. For purely positional moves they fall back to comparing the engine lines.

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
