// Picks moves at a chosen rating.
// - 1320 and up: Stockfish's own strength limiter (UCI_Elo)
// - below that:  Stockfish can't go lower, so we score every legal move with a very shallow
//   search and pick one at random, favouring good and natural-looking moves. SPREAD says how
//   random. Its values make the bot lose as much per move as real chess.com rapid players of
//   that rating do (scripts/calibrate-bot.mjs); the limiter already matches them from 1320 up.
import { Chess } from './chessutil.js';
import { winPct } from './analyzer.js';

export const MIN_ELO = 250;
export const MAX_ELO = 3200;
const LIMITER_MIN = 1320;
const LIMITER_MAX = 3190;

// [rating, spread]: measured points, interpolated in between
const SPREAD = [[250, 16], [400, 9], [600, 6.5], [800, 4.4], [1050, 3.6], [1320, 3.2]];

export function spreadFor(elo) {
  if (elo <= SPREAD[0][0]) return SPREAD[0][1];
  for (let i = 1; i < SPREAD.length; i++) {
    const [e0, s0] = SPREAD[i - 1];
    const [e1, s1] = SPREAD[i];
    if (elo <= e1) return Math.exp(Math.log(s0) + ((elo - e0) / (e1 - e0)) * (Math.log(s1) - Math.log(s0)));
  }
  return SPREAD[SPREAD.length - 1][1];
}

const epd = (fen) => fen.split(' ').slice(0, 4).join(' ');

/** How much more (or less) likely a person is to consider this move, whatever its strength. */
function naturalness(m, lastMove, moveNo) {
  let w = 1;
  if (m.captured) w *= lastMove && lastMove.captured && lastMove.to === m.to ? 4 : 1.8;
  if (/\+/.test(m.san)) w *= 1.3;
  if (/^O-O/.test(m.san)) w *= 3;
  else if (m.piece === 'k' && moveNo < 25) w *= 0.3;
  if (moveNo <= 10) {
    const home = m.color === 'w' ? '1' : '8';
    if ((m.piece === 'n' || m.piece === 'b') && m.from[1] === home) w *= 1.8;
    if (m.piece === 'p' && /^[de]/.test(m.to)) w *= 1.8;
    if (m.piece === 'p' && /^[agh]/.test(m.to)) w *= 0.5;
    if (m.piece === 'r') w *= 0.4;
  }
  return w;
}

const score = (l) => {
  // win chances decide most of it; the material term keeps the bot making progress when it's already winning
  const cp = l.mate != null ? (l.mate > 0 ? 2000 - 10 * l.mate : -2000 - 10 * l.mate) : Math.max(-1500, Math.min(1500, l.cp));
  return winPct({ cp, mate: null }) + cp / 100;
};

export async function samplerMove(analyse, fen, spread, lastMove, opts = {}) {
  const moves = new Chess(fen).moves({ verbose: true });
  if (moves.length <= 1) return moves[0]?.lan || null;
  const res = await analyse(fen, { ...opts, depth: 4, multipv: moves.length });
  if (res.cancelled || !res.lines.length) return null;
  const top = Math.max(...res.lines.map(score));
  const moveNo = +fen.split(' ')[5] || 1;
  const options = [];
  for (const l of res.lines) {
    const m = moves.find((x) => x.lan === l.pv[0]);
    if (m) options.push([m.lan, Math.exp((score(l) - top) / spread) * naturalness(m, lastMove, moveNo)]);
  }
  let r = Math.random() * options.reduce((s, o) => s + o[1], 0);
  for (const [lan, w] of options) if ((r -= w) <= 0) return lan;
  return options[0][0];
}

/** Vary the opening: a random book reply, as long as the engine doesn't think it's bad. */
async function bookMove(analyse, fen, book, opts) {
  if (!book || (+fen.split(' ')[5] || 1) > 6) return null;
  const known = new Chess(fen).moves({ verbose: true }).filter((m) => book[epd(m.after)]);
  if (!known.length) return null;
  const res = await analyse(fen, { ...opts, depth: 10, multipv: 8 });
  if (res.cancelled || !res.lines.length) return null;
  const top = score(res.lines[0]);
  const fine = res.lines.filter((l) => top - score(l) < 5 && known.some((m) => m.lan === l.pv[0]));
  return fine.length ? fine[Math.floor(Math.random() * fine.length)].pv[0] : null;
}

/**
 * Choose the bot's move (UCI), or null if cancelled.
 * analyse: Engine.analyse-compatible; opts: { cancelled, tag } passed through to it.
 */
export async function pickMove(analyse, fen, elo, { lastMove, book, ...opts } = {}) {
  const fromBook = await bookMove(analyse, fen, book, opts);
  if (fromBook) return fromBook;
  if (elo < LIMITER_MIN) return samplerMove(analyse, fen, spreadFor(elo), lastMove, opts);
  const limit = elo <= LIMITER_MAX ? { UCI_LimitStrength: true, UCI_Elo: elo } : null;
  const res = await analyse(fen, { ...opts, movetime: elo < 2000 ? 300 : elo < 2600 ? 700 : 1500, multipv: 1, options: limit });
  return res.cancelled ? null : res.bestmove;
}
