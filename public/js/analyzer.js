// Turns raw engine output into per-move classifications (Best, Mistake, Blunder...).
import { Chess, turnOf, other, hangingPieces, legalMoveCount, nullMove, VAL } from './chessutil.js';

const BOOK_SVG =
  '<svg viewBox="0 0 24 24" width="62%" height="62%" fill="currentColor" aria-hidden="true"><path d="M4 4.5C4 3.7 4.7 3 5.5 3H11v16H5.5c-.5 0-1 .2-1.5.5V4.5zm16 0c0-.8-.7-1.5-1.5-1.5H13v16h5.5c.5 0 1 .2 1.5.5V4.5zM4 21h7v-1H5.5C4.7 20 4 20.4 4 21zm9 0h7c0-.6-.7-1-1.5-1H13v1z"/></svg>';

export const CLASSES = {
  brilliant:  { label: 'Brilliant',  sym: '!!', color: '#26c2a3' },
  great:      { label: 'Great',      sym: '!',  color: '#5c8bb0' },
  best:       { label: 'Best',       sym: '★',  color: '#81b64c' },
  excellent:  { label: 'Excellent',  sym: '✓',  color: '#96bc4b' },
  good:       { label: 'Good',       sym: '✓',  color: '#95b776' },
  book:       { label: 'Book',       sym: BOOK_SVG, color: '#a88865' },
  forced:     { label: 'Forced',     sym: '→',  color: '#97a2ad' },
  inaccuracy: { label: 'Inaccuracy', sym: '?!', color: '#f7c631' },
  mistake:    { label: 'Mistake',    sym: '?',  color: '#e58f2a' },
  miss:       { label: 'Miss',       sym: '✗',  color: '#ee6b55' },
  blunder:    { label: 'Blunder',    sym: '??', color: '#ca3431' },
};
export const CLASS_ORDER = ['brilliant', 'great', 'best', 'excellent', 'good', 'book', 'forced', 'inaccuracy', 'mistake', 'miss', 'blunder'];
export const BAD = new Set(['inaccuracy', 'mistake', 'miss', 'blunder']);

// ---------------------------------------------------------------- evals ---

/** Terminal positions don't need the engine. */
export function terminalResult(fen) {
  const c = new Chess(fen);
  if (c.isCheckmate()) return { lines: [], bestmove: null, terminal: other(c.turn()) + '-wins' };
  if (c.isStalemate() || c.isInsufficientMaterial() || c.isDraw()) return { lines: [], bestmove: null, terminal: 'draw' };
  return null;
}

/** Engine line (side-to-move POV) -> eval from White's POV. */
export function lineEval(line, fen) {
  const s = turnOf(fen) === 'w' ? 1 : -1;
  return { cp: line.cp == null ? null : line.cp * s, mate: line.mate == null ? null : line.mate * s };
}

/** Position eval (White POV) from an analysis result. */
export function positionEval(res, fen) {
  if (!res) return null;
  if (res.terminal === 'w-wins') return { mate: 0, cp: null, terminal: 'w' };
  if (res.terminal === 'b-wins') return { mate: 0, cp: null, terminal: 'b' };
  if (res.terminal === 'draw') return { cp: 0, mate: null, terminal: 'draw' };
  if (!res.lines.length) return null;
  return lineEval(res.lines[0], fen);
}

/** Win probability (0..100) for White, lichess-style logistic curve. */
export function winPct(ev) {
  if (!ev) return 50;
  if (ev.terminal === 'w') return 100;
  if (ev.terminal === 'b') return 0;
  if (ev.mate != null) return ev.mate > 0 ? 100 : ev.mate < 0 ? 0 : 50;
  const cp = Math.max(-1500, Math.min(1500, ev.cp));
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * cp)) - 1);
}

export const forColor = (wp, color) => (color === 'w' ? wp : 100 - wp);

/** Mate distance from `color`'s point of view (positive = color mates). */
export function mateFor(ev, color) {
  if (!ev) return null;
  if (ev.terminal === 'w' || ev.terminal === 'b') return ev.terminal === color ? 0.5 : -0.5;
  if (ev.mate == null) return null;
  return color === 'w' ? ev.mate : -ev.mate;
}

export function formatEval(ev) {
  if (!ev) return '…';
  if (ev.terminal === 'draw') return '½-½';
  if (ev.terminal) return ev.terminal === 'w' ? '1-0' : '0-1';
  if (ev.mate != null) return (ev.mate > 0 ? '' : '-') + 'M' + Math.abs(ev.mate);
  const v = ev.cp / 100;
  return (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(2);
}

// --------------------------------------------------------- classification --

/**
 * Evaluate one played move.
 * resBefore/resAfter: engine results for the positions before/after the move (multipv >= 2 for before).
 * prev: the record of the opponent's previous move (to detect "Miss").
 */
export function evaluateMove({ fenBefore, move, resBefore, resAfter, prev, book }) {
  const mover = move.color;
  const played = move.from + move.to + (move.promotion || '');
  const fenAfter = move.after;

  const bestLine = resBefore.lines[0];
  const bestUci = bestLine ? bestLine.pv[0] : null;
  const bestEval = bestLine ? lineEval(bestLine, fenBefore) : positionEval(resBefore, fenBefore);
  const second = resBefore.lines[1] ? lineEval(resBefore.lines[1], fenBefore) : null;

  // Eval after the played move: prefer the same search's line for consistency.
  const k = resBefore.lines.findIndex((l) => l.pv[0] === played);
  const afterEval = k >= 0 ? lineEval(resBefore.lines[k], fenBefore) : positionEval(resAfter, fenAfter);

  const wpBefore = forColor(winPct(bestEval), mover);
  const wpAfter = forColor(winPct(afterEval), mover);
  const loss = played === bestUci ? 0 : Math.max(0, wpBefore - wpAfter);
  const accuracy = Math.max(0, Math.min(100, 103.1668 * Math.exp(-0.04354 * loss) - 3.1669));

  let cls;
  if (legalMoveCount(fenBefore) === 1) cls = 'forced';
  else if (played === bestUci) cls = 'best';
  else if (loss < 2) cls = 'excellent';
  else if (loss < 5) cls = 'good';
  else if (loss < 10) cls = 'inaccuracy';
  else if (loss < 20) cls = 'mistake';
  else cls = 'blunder';

  // Keep mate-finding honest: a move that throws away a forced mate is at least a mistake.
  const mBefore = mateFor(bestEval, mover);
  const mAfter = mateFor(afterEval, mover);
  if (mBefore > 0 && !(mAfter > 0) && !BAD.has(cls)) cls = wpAfter > 90 ? 'inaccuracy' : 'mistake';
  // Allowing a mate when you weren't already getting mated is a blunder.
  if (mAfter < 0 && !(mBefore < 0) && cls !== 'forced') cls = 'blunder';

  // Sacrifice detection (for Brilliant).
  const sac = cls !== 'forced' && loss < 2 ? findSacrifice(fenAfter, move) : null;

  if (cls === 'best' || cls === 'excellent') {
    if (sac && wpAfter >= 50 && (wpBefore < 97 || (mAfter > 0 && sac.type !== 'n' && sac.type !== 'b'))) cls = 'brilliant';
    else if (
      cls === 'best' &&
      second &&
      forColor(winPct(second), mover) < wpBefore - 15 &&
      wpAfter > 30 &&
      wpBefore < 97
    )
      cls = 'great';
  }

  // "Miss": opponent just erred and we failed to punish it.
  if (prev && (prev.cls === 'mistake' || prev.cls === 'blunder') && loss >= 10 && wpAfter >= 35 && cls !== 'blunder')
    cls = 'miss';

  // Known opening theory (unless it's an outright mistake).
  // A set-up the database only knows against other replies needs the engine's approval,
  // and can't bring a game back into theory once a move has left it.
  const theory = book && (!book.bySetup || (loss < 5 && (!prev || prev.cls === 'book' || prev.cls === 'forced')));
  if (theory && loss < 10 && cls !== 'forced') cls = 'book';

  // Centipawn loss (lichess-style: evals capped at ±1000, mates count as ±1000).
  const cpLoss = played === bestUci ? 0 : Math.max(0, cpFor(bestEval, mover) - cpFor(afterEval, mover));

  return {
    cpLoss,
    color: mover,
    book: theory ? book : null,
    played,
    bestUci,
    bestEval,
    afterEval,
    second,
    wpBefore,
    wpAfter,
    loss,
    accuracy,
    cls,
    sac,
    bestPv: bestLine ? bestLine.pv : [],
    secondPv: resBefore.lines[1] ? resBefore.lines[1].pv : [],
    replyPv: resAfter && resAfter.lines[0] ? resAfter.lines[0].pv : [],
    depth: bestLine ? bestLine.depth : 0,
  };
}

function findSacrifice(fenAfter, move) {
  const hang = hangingPieces(fenAfter, move.color);
  const before = hangingPieces(move.before, move.color);
  for (const h of hang) {
    if (h.type === 'p') continue;
    // only pieces this move puts (more) en prise count as a sacrifice
    if (h.sq !== move.to && before.some((b) => b.sq === h.sq && b.gain >= h.gain)) continue;
    const net = h.gain - (h.sq === move.to && move.captured ? VAL[move.captured] : 0);
    if (net >= 2) return { ...h, net };
  }
  return null;
}

/**
 * Arrows for what the opponent could do to `color` right now: capture something loose, or mate.
 * Returns [{ from, to }]
 */
export function threatsAgainst(fen, color) {
  const c = turnOf(fen) === color ? nullMove(fen) : new Chess(fen);
  if (!c) return [];
  const moves = c.moves({ verbose: true });
  const mate = moves.find((m) => m.san.endsWith('#'));
  const arrows = mate ? [{ from: mate.from, to: mate.to }] : [];
  for (const h of hangingPieces(fen, color).slice(0, 3)) {
    const taker = moves.filter((m) => m.to === h.sq).sort((a, b) => (VAL[a.piece] || 99) - (VAL[b.piece] || 99))[0];
    if (taker && !(mate && taker.from === mate.from && taker.to === mate.to)) arrows.push({ from: taker.from, to: taker.to });
  }
  return arrows;
}

export function gameAccuracy(records, color) {
  const accs = records.filter((r) => r && r.color === color).map((r) => r.accuracy);
  if (!accs.length) return null;
  const mean = accs.reduce((a, b) => a + b, 0) / accs.length;
  const harmonic = accs.length / accs.reduce((a, b) => a + 1 / Math.max(b, 5), 0);
  return (mean + harmonic) / 2;
}

function cpFor(ev, color) {
  if (!ev) return 0;
  let v;
  if (ev.terminal === 'w' || ev.terminal === 'b') v = ev.terminal === 'w' ? 1000 : -1000;
  else if (ev.terminal === 'draw') v = 0;
  else if (ev.mate != null) v = ev.mate > 0 ? 1000 : -1000;
  else v = Math.max(-1000, Math.min(1000, ev.cp));
  return color === 'w' ? v : -v;
}

