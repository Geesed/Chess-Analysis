// Chess helpers used to *explain* moves: material, exchanges, forks, pins, threats...
import { Chess } from '../vendor/chess.js';

export { Chess };

export const VAL = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
export const NAME = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };
const FILES = 'abcdefgh';

export const other = (c) => (c === 'w' ? 'b' : 'w');
export const colorName = (c) => (c === 'w' ? 'White' : 'Black');
export const turnOf = (fen) => fen.split(' ')[1];

export function uciToObj(uci) {
  return { from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] || undefined };
}

export function tryMove(chess, uci) {
  try {
    return chess.move(typeof uci === 'string' ? uciToObj(uci) : uci);
  } catch {
    return null;
  }
}

/** Convert a UCI PV into chess.js Move objects (stops at the first illegal move). */
export function pvMoves(fen, pv, max = Infinity) {
  const c = new Chess(fen);
  const out = [];
  for (const u of pv.slice(0, max)) {
    const m = tryMove(c, u);
    if (!m) break;
    out.push(m);
  }
  return out;
}

export function sanOf(fen, uci) {
  const m = pvMoves(fen, [uci], 1)[0];
  return m ? m.san : uci;
}

/** "12. Nf3 Nc6 13. Bb5" style line text. */
export function formatLine(fen, moves) {
  const parts = fen.split(' ');
  let num = +parts[5] || 1;
  let turn = parts[1];
  const out = [];
  moves.forEach((m, i) => {
    if (turn === 'w') out.push(`${num}. ${m.san}`);
    else out.push(i === 0 ? `${num}... ${m.san}` : m.san);
    if (turn === 'b') num++;
    turn = other(turn);
  });
  return out.join(' ');
}

export function materialBalance(chess, color) {
  let s = 0;
  for (const row of chess.board()) for (const p of row) if (p) s += (p.color === color ? 1 : -1) * VAL[p.type];
  return s;
}

/** Position with the same pieces but the other side to move (a "pass"). null if illegal. */
export function nullMove(fen) {
  const c = new Chess(fen);
  if (c.inCheck()) return null;
  const parts = fen.split(' ');
  parts[1] = other(parts[1]);
  parts[3] = '-';
  try {
    return new Chess(parts.join(' '));
  } catch {
    return null;
  }
}

/**
 * Static exchange evaluation: how much material the side to move wins by
 * starting a capture sequence on `sq` (0 if it shouldn't capture).
 * Uses real legal moves so pins and x-rays are handled.
 */
export function see(chess, sq, depth = 0) {
  const target = chess.get(sq);
  if (!target || target.color === chess.turn() || depth > 12) return 0;
  // The cheapest legal capture. Asking only the attackers for their moves is far quicker than listing every move.
  // A king capture is only legal if the square is not defended, so trying the cheapest is fine.
  const cost = (from) => VAL[chess.get(from).type] || 99;
  let m = null;
  for (const from of chess.attackers(sq, chess.turn()).sort((a, b) => cost(a) - cost(b))) {
    m = chess.moves({ square: from, verbose: true }).find((x) => x.to === sq);
    if (m) break;
  }
  if (!m) return 0;
  chess.move({ from: m.from, to: m.to, promotion: m.promotion ? 'q' : undefined });
  const v = (target.type === 'k' ? 100 : VAL[target.type]) + (m.promotion ? VAL.q - 1 : 0) - see(chess, sq, depth + 1);
  chess.undo();
  return Math.max(0, v);
}

function squaresOf(chess, color) {
  const out = [];
  chess.board().forEach((row, r) =>
    row.forEach((p, f) => {
      if (p && p.color === color) out.push({ sq: FILES[f] + (8 - r), type: p.type, color });
    })
  );
  return out;
}

/** Pieces of `color` the opponent can win right now (opponent must be to move or we pass). */
export function hangingPieces(fen, color) {
  let c = new Chess(fen);
  if (c.turn() === color) c = nullMove(fen);
  if (!c) return [];
  const out = [];
  for (const p of squaresOf(c, color)) {
    if (p.type === 'k') continue;
    const g = see(c, p.sq);
    if (g > 0) out.push({ ...p, gain: g, defended: c.attackers(p.sq, color).length > 0 });
  }
  return out.sort((a, b) => b.gain - a.gain);
}

/** Enemy pieces attacked by the piece on `sq`. */
function attackedBy(chess, sq) {
  const me = chess.get(sq);
  if (!me) return [];
  return squaresOf(chess, other(me.color)).filter((t) => chess.attackers(t.sq, me.color).includes(sq));
}

function listNames(types) {
  const names = types.map((t) => NAME[t]);
  if (names.length <= 1) return `the ${names[0] || ''}`;
  return 'the ' + names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1];
}

const DIRS = {
  b: [[1, 1], [1, -1], [-1, 1], [-1, -1]],
  r: [[1, 0], [-1, 0], [0, 1], [0, -1]],
};
DIRS.q = [...DIRS.b, ...DIRS.r];

function findPin(chess, sq) {
  const me = chess.get(sq);
  if (!me || !DIRS[me.type]) return null;
  const f0 = FILES.indexOf(sq[0]);
  const r0 = +sq[1];
  for (const [df, dr] of DIRS[me.type]) {
    let first = null;
    for (let f = f0 + df, r = r0 + dr; f >= 0 && f < 8 && r >= 1 && r <= 8; f += df, r += dr) {
      const s = FILES[f] + r;
      const p = chess.get(s);
      if (!p) continue;
      if (p.color === me.color) break;
      if (!first) {
        if (p.type === 'k') break;
        first = { ...p, sq: s };
        continue;
      }
      if (p.type === 'k' || VAL[p.type] > VAL[first.type]) {
        if (VAL[first.type] < VAL[me.type] && p.type !== 'k' && chess.attackers(first.sq, first.color).length) break; // not a real gain
        return { pinned: first, behind: { ...p, sq: s }, absolute: p.type === 'k' };
      }
      break;
    }
  }
  return null;
}

function isPassed(chess, sq, color) {
  const f = FILES.indexOf(sq[0]);
  const r = +sq[1];
  const dir = color === 'w' ? 1 : -1;
  for (let ff = f - 1; ff <= f + 1; ff++) {
    if (ff < 0 || ff > 7) continue;
    for (let rr = r + dir; rr >= 1 && rr <= 8; rr += dir) {
      const p = chess.get(FILES[ff] + rr);
      if (p && p.type === 'p' && p.color !== color) return false;
    }
  }
  return true;
}

function fileIsOpen(chess, file) {
  for (let r = 1; r <= 8; r++) {
    const p = chess.get(file + r);
    if (p && p.type === 'p') return false;
  }
  return true;
}

/** Immediate threats the side that just moved would have if it could move again. */
function threatsAfter(fenAfter) {
  const c = nullMove(fenAfter);
  if (!c) return { mate: null, wins: [] };
  const me = c.turn();
  let mate = null;
  for (const m of c.moves({ verbose: true })) {
    c.move(m);
    const mated = c.isCheckmate();
    c.undo();
    if (mated) {
      mate = m;
      break;
    }
  }
  const wins = [];
  for (const t of squaresOf(c, other(me))) {
    if (t.type === 'k') continue;
    const g = see(c, t.sq);
    if (g >= 2 || (g >= 1 && t.type !== 'p')) wins.push({ ...t, gain: g });
  }
  wins.sort((a, b) => b.gain - a.gain);
  return { mate, wins };
}

/**
 * Describe what a move *does*: returns { san, move, motifs: [{key, text, weight}] }
 * text is a verb phrase, e.g. "forks the king and rook".
 */
export function describeMove(fen, uci) {
  const c = new Chess(fen);
  const m = tryMove(c, uci);
  if (!m) return null;
  const me = m.color;
  const motifs = [];
  const add = (key, text, weight) => motifs.push({ key, text, weight });
  const moveNo = +fen.split(' ')[5] || 1;

  if (c.isCheckmate()) {
    add('mate', 'delivers checkmate', 100);
    return { san: m.san, move: m, motifs };
  }
  if (m.promotion) add('promo', `promotes to a ${NAME[m.promotion]}`, 60);

  // Checks (direct / discovered / double)
  if (c.inCheck()) {
    const kSq = squaresOf(c, other(me)).find((p) => p.type === 'k').sq;
    const checkers = c.attackers(kSq, me);
    if (checkers.length > 1) add('dblcheck', 'gives a double check', 55);
    else if (!checkers.includes(m.to)) add('discheck', 'gives a discovered check', 55);
    else add('check', 'gives check', 10);
  }

  // Fork: the moved piece attacks two or more valuable / undefended targets and can't simply be taken
  const safeFromCapture = see(c, m.to) === 0;
  if (safeFromCapture && m.piece !== 'k') {
    const targets = attackedBy(c, m.to).filter(
      (t) => t.type === 'k' || VAL[t.type] > VAL[m.piece] || (t.type !== 'p' && c.attackers(t.sq, t.color).length === 0)
    );
    if (targets.length >= 2) {
      targets.sort((a, b) => (b.type === 'k') - (a.type === 'k') || VAL[b.type] - VAL[a.type]);
      add('fork', `forks ${listNames(targets.slice(0, 3).map((t) => t.type))}`, 70);
    }
  }

  // Pin by the moved piece
  const pin = findPin(c, m.to);
  if (pin && safeFromCapture && (pin.absolute || pin.pinned.type !== 'p')) {
    add('pin', `pins the ${NAME[pin.pinned.type]} on ${pin.pinned.sq} to the ${NAME[pin.behind.type]}`, pin.absolute ? 45 : 35);
  }

  // New threats (what it attacks next)
  if (!c.isGameOver() && safeFromCapture) {
    const th = threatsAfter(c.fen());
    const mineBefore = myThreats(fen);
    if (th.mate && !mineBefore.mate) add('threatmate', `threatens mate with ${th.mate.san}`, 65);
    const newWins = th.wins.filter((w) => !mineBefore.wins.some((b) => b.sq === w.sq && b.gain >= w.gain));
    if (newWins.length >= 2 && !motifs.some((x) => x.key === 'fork'))
      add('double', `creates a double attack on the ${NAME[newWins[0].type]} on ${newWins[0].sq} and the ${NAME[newWins[1].type]} on ${newWins[1].sq}`, 50);
    else if (newWins.length) {
      const w = newWins[0];
      const undefended = c.attackers(w.sq, w.color).length === 0;
      add('threat', `attacks ${undefended ? 'the undefended' : 'the'} ${NAME[w.type]} on ${w.sq}`, 30 + w.gain);
    }
  }

  // Captures
  if (m.captured) {
    const recapture = see(c, m.to);
    if (recapture === 0) add('capture', `wins a ${NAME[m.captured]} for free`, 20 + VAL[m.captured] * 4);
    else if (VAL[m.captured] - recapture >= 1) add('capture', `takes the ${NAME[m.captured]} on ${m.to} with a ${NAME[m.piece]}`, 20 + 4 * (VAL[m.captured] - recapture));
    else if (VAL[m.captured] >= VAL[m.piece]) add('trade', `captures the ${NAME[m.captured]}`, 12);
    else add('capture', `takes the ${NAME[m.captured]} on ${m.to}`, 8);
  }

  // Quieter positional ideas
  if (m.isKingsideCastle?.() || m.isQueensideCastle?.() || /^O-O/.test(m.san))
    add('castle', 'castles, tucking the king into safety and connecting the rooks', 25);
  const homeRank = me === 'w' ? '1' : '8';
  if ((m.piece === 'n' || m.piece === 'b') && m.from[1] === homeRank && moveNo <= 25)
    add('develop', `develops the ${NAME[m.piece]}`, 18);
  if (m.piece === 'p' && ['d4', 'e4', 'd5', 'e5'].includes(m.to) && moveNo <= 10)
    add('center', 'stakes a claim in the center', 15);
  if (m.piece === 'r' && m.from[0] !== m.to[0] && fileIsOpen(c, m.to[0]))
    add('openfile', `puts the rook on the open ${m.to[0]}-file`, 14);
  if (m.piece === 'p' && isPassed(c, m.to, me) && +fen.split(' ')[5] > 15)
    add('passer', 'pushes a passed pawn', 16 + (me === 'w' ? +m.to[1] : 9 - +m.to[1]));

  motifs.sort((a, b) => b.weight - a.weight);
  return { san: m.san, move: m, motifs };
}

function myThreats(fen) {
  // Threats the side to move *already* has in this position.
  const c = new Chess(fen);
  const me = c.turn();
  let mate = null;
  for (const m of c.moves({ verbose: true })) {
    c.move(m);
    const mated = c.isCheckmate();
    c.undo();
    if (mated) {
      mate = m;
      break;
    }
  }
  const wins = [];
  for (const t of squaresOf(c, other(me))) {
    if (t.type === 'k') continue;
    const g = see(c, t.sq);
    if (g >= 1) wins.push({ ...t, gain: g });
  }
  return { mate, wins };
}

/**
 * Play a line and measure the material outcome for `mover` once the
 * captures have settled. Returns { delta, gained[], lost[], moves[] }.
 */
export function lineOutcome(fen, ucis, mover, maxPlies = 10) {
  const c = new Chess(fen);
  const start = materialBalance(c, mover);
  const gained = [];
  const lost = [];
  const moves = [];
  let delta = 0;
  for (let i = 0; i < Math.min(ucis.length, maxPlies); i++) {
    const m = tryMove(c, ucis[i]);
    if (!m) break;
    moves.push(m);
    if (m.captured) (m.color === mover ? gained : lost).push(m.captured);
    delta = materialBalance(c, mover) - start;
    // stop once things are quiet: no capture in the last two plies, no check, next move not a capture
    const next = ucis[i + 1];
    const nextCaptures = next && c.get(next.slice(2, 4));
    const recentCapture = m.captured || (moves[i - 1] && moves[i - 1].captured);
    if (i >= 1 && !c.inCheck() && !nextCaptures && !recentCapture) break;
  }
  cancelTrades(gained, lost);
  return { delta, gained, lost, moves };
}

/** Cancel out like-for-like trades, in place. */
function cancelTrades(gained, lost) {
  for (let i = gained.length - 1; i >= 0; i--) {
    const j = lost.indexOf(gained[i]);
    if (j >= 0) {
      gained.splice(i, 1);
      lost.splice(j, 1);
    }
  }
}

/**
 * Like lineOutcome, but follows the line past the first quiet moment, to its last one: material that is won back,
 * or only falls a few moves later, counts. moves ends where the balance last changed.
 */
export function settledOutcome(fen, ucis, mover, maxPlies = 13) {
  const line = pvMoves(fen, ucis, maxPlies);
  let end = 0;
  line.forEach((m, i) => {
    const next = line[i + 1];
    // the last move of a line never counts: what it leaves hanging can't be seen
    if (next && !m.captured && !m.promotion && !/[+#]/.test(m.san) && !next.captured && !next.promotion) end = i + 1;
  });
  const at = (f) => materialBalance(new Chess(f), mover);
  const start = at(fen);
  const moves = line.slice(0, end);
  const delta = end ? at(moves[end - 1].after) - start : 0;
  while (moves.length > 1 && at(moves[moves.length - 2].after) - start === delta) moves.pop();
  const gained = [];
  const lost = [];
  for (const m of moves) if (m.captured) (m.color === mover ? gained : lost).push(m.captured);
  cancelTrades(gained, lost);
  return { delta, gained, lost, moves, settled: end > 0 };
}

function pieceList(types) {
  const counts = {};
  types.forEach((t) => (counts[t] = (counts[t] || 0) + 1));
  const words = ['', 'a', 'two', 'three', 'four', 'five'];
  const parts = Object.entries(counts)
    .sort((a, b) => VAL[b[0]] - VAL[a[0]])
    .map(([t, n]) => (n === 1 ? `a ${NAME[t]}` : `${words[n] || n} ${NAME[t]}s`));
  if (parts.length <= 1) return parts[0] || '';
  return parts.slice(0, -1).join(', ') + ' and ' + parts[parts.length - 1];
}

/** "a knight", "the exchange", "a bishop for a pawn", or "material" */
export function materialPhrase(gained, lost, delta) {
  const g = [...gained];
  const l = [...lost];
  if (g.length === 1 && g[0] === 'r' && l.length === 1 && (l[0] === 'n' || l[0] === 'b')) return 'the exchange';
  if (!g.length) return delta >= 1 ? 'material' : '';
  return pieceList(g) + (l.length ? ` for ${pieceList(l)}` : '');
}

/** Queen leaves its home rank into the middle of the board in the first few moves. */
export function isEarlyQueenMove(move, fen) {
  if (move.piece !== 'q' || (+fen.split(' ')[5] || 1) > 7) return false;
  const home = move.color === 'w' ? '1' : '8';
  const forward = move.color === 'w' ? +move.to[1] >= 3 : +move.to[1] <= 6;
  return move.from[1] === home && forward;
}

export function kingShieldPawnMove(move, fen) {
  if (move.piece !== 'p') return false;
  if ('ah'.includes(move.from[0]) && '36'.includes(move.to[1])) return false; // h3 and the like are routine
  const c = new Chess(fen);
  const k = squaresOf(c, move.color).find((p) => p.type === 'k');
  if (!k) return false;
  const kf = FILES.indexOf(k.sq[0]);
  const pf = FILES.indexOf(move.from[0]);
  const castledRank = move.color === 'w' ? '1' : '8';
  return k.sq[1] === castledRank && (kf >= 6 || kf <= 2) && Math.abs(kf - pf) <= 1;
}

export function legalMoveCount(fen) {
  return new Chess(fen).moves().length;
}
