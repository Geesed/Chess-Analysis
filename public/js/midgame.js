// From the opening into the middlegame: which pawn breaks a position offers and how to get them in,
// and what a side should be working on right now. Read off the board, so it fits any position.
import { Chess, NAME, VAL, colorName, hangingPieces, other, see } from './chessutil.js';

const FILES = 'abcdefgh';
const ahead = (sq, color, n = 1) => sq[0] + (+sq[1] + (color === 'w' ? n : -n));
const beside = (sq, color) => [-1, 1].map((d) => FILES[FILES.indexOf(sq[0]) + d]).filter(Boolean).map((f) => f + (+sq[1] + (color === 'w' ? 1 : -1)));
const WORTH = { d: 6, e: 6, c: 5, f: 4, b: 3, g: 2, a: 1, h: 1 };
const join = (list) => (list.length < 2 ? list.join('') : `${list.slice(0, -1).join(', ')} and ${list.at(-1)}`);
const orJoin = (list) => (list.length < 2 ? list.join('') : `${list.slice(0, -1).join(', ')} or ${list.at(-1)}`);

/** The same position with `color` to move, or null when that is impossible. */
function withTurn(fen, color) {
  const p = fen.split(' ');
  if (p[1] === color) return new Chess(fen);
  if (new Chess(fen).inCheck()) return null;
  p[1] = color;
  p[3] = '-';
  try {
    return new Chess(p.join(' '));
  } catch {
    return null;
  }
}

const piecesOf = (chess, color) => chess.board().flat().filter((p) => p && p.color === color);

/**
 * Pawn moves of `color` that would hit an enemy pawn, best first:
 * [{ san, to, hits: [squares], ready, support: [san] }]
 * ready: the pawn wouldn't simply be lost there. support: quiet moves that would add a defender of the square.
 */
export function pawnBreaks(fen, color) {
  const chess = withTurn(fen, color);
  if (!chess) return [];
  const them = other(color);
  const out = [];
  const legal = chess.moves({ verbose: true });
  const early = +fen.split(' ')[5] < 14;
  for (const m of legal) {
    if (m.piece !== 'p' || m.captured || m.promotion) continue;
    const hits = beside(m.to, color).filter((s) => {
      const p = chess.get(s);
      return p?.type === 'p' && p.color === them;
    });
    if (!hits.length) continue;
    const after = new Chess(m.after);
    // hitting a pawn that a colleague already hits changes little
    const fresh = hits.filter((s) => !chess.attackers(s, color).some((a) => chess.get(a).type === 'p'));
    if (!fresh.length) continue;
    const lost = see(after, m.to) > 0;
    // pushing the pawns in front of the castled king is not a "break" to recommend
    const king = piecesOf(chess, color).find((p) => p.type === 'k').square;
    const shield = Math.abs(FILES.indexOf(king[0]) - FILES.indexOf(m.to[0])) <= 1 && !'de'.includes(m.to[0]) && !'de'.includes(king[0]);
    let support = [];
    if (lost) {
      const now = chess.attackers(m.to, color).length;
      support = legal
        .filter((x) => x.from !== m.from && x.piece !== 'k' && !x.captured && x.to !== m.to && !(x.piece === 'q' && early))
        .filter((x) => {
          const c = new Chess(x.after);
          return c.attackers(m.to, color).length > now && !see(c, x.to);
        })
        .sort((a, b) => 'nrbpq'.indexOf(a.piece) - 'nrbpq'.indexOf(b.piece))
        .map((x) => x.san.replace(/[+#]/, ''))
        .slice(0, 3);
    }
    const score = fresh.reduce((n, s) => n + WORTH[s[0]], 0) + WORTH[m.to[0]] / 2 + (lost ? 0 : 2) - (shield ? 7 : 0);
    if (score > 3) out.push({ san: m.san, to: m.to, hits: fresh, ready: !lost, support, score });
  }
  return out.sort((a, b) => b.score - a.score).slice(0, 3);
}

/** A break in words. */
export function breakText(b) {
  const hits = `${b.san} hits the pawn${b.hits.length > 1 ? 's' : ''} on ${join(b.hits)}`;
  if (b.ready) return `${hits}. The square is covered, so look for the right moment.`;
  return `${hits}. ${b.support.length ? `The pawn would be lost right now, so support it first, for example with ${orJoin(b.support)}.` : 'The pawn would be lost right now: it needs more support.'}`;
}

/** Pawns that already face each other: [["c4", "d5"]], own pawn first. */
export function tension(fen, color) {
  const c = new Chess(fen);
  return piecesOf(c, color)
    .filter((p) => p.type === 'p')
    .flatMap((p) => beside(p.square, color).filter((s) => c.get(s)?.type === 'p' && c.get(s).color !== color).map((s) => [p.square, s]));
}

const HOME = { w: { n: ['b1', 'g1'], b: ['c1', 'f1'] }, b: { n: ['b8', 'g8'], b: ['c8', 'f8'] } };

/** What the side to move should be working on, given the move it is about to learn (m) and the one before (prev). */
export function goalNow(fen, m, prev) {
  const c = new Chess(fen);
  const me = c.turn();
  const [, , castling, , , no] = fen.split(' ');
  if (c.inCheck()) return 'You are in check. Answer it without losing time or damaging your position.';
  if (m?.captured && prev?.captured && prev.to === m.to) return 'Take back, in the way that helps your position most.';
  const loose = hangingPieces(fen, me).sort((a, b) => b.gain - a.gain)[0];
  const mine = piecesOf(c, me);
  const asleep = mine.filter((p) => HOME[me][p.type]?.includes(p.square));
  const rank = me === 'w' ? '1' : '8';
  const short = (me === 'w' ? /K/ : /k/).test(castling);
  const canCastle = c.moves().some((s) => s.startsWith('O-O'));
  if (loose && (loose.type !== 'p' || +no > 2)) return `Your ${NAME[loose.type]} on ${loose.sq} is under attack. Save it, defend it, or make a bigger threat.`;
  if (m && see(c, m.to) >= VAL.n) return `Your opponent has left the ${NAME[c.get(m.to).type]} on ${m.to} to be won.`;
  if (+no <= 2) return 'Claim your share of the center and open the way for your pieces.';
  const facing = tension(fen, me);
  if (m?.piece === 'p' && m.captured) return `The pawns on ${m.from} and ${m.to} face each other. Decide whether to take, hold or push past.`;
  if (canCastle && /^O-O/.test(m?.san || '')) return 'Your king is still in the center. Get it safe before lines open.';
  if (asleep.length >= 2) {
    const kingside = asleep.filter((p) => p.square === `f${rank}` || p.square === `g${rank}`);
    return `Development: your ${join(asleep.slice(0, 3).map((p) => `${NAME[p.type]} on ${p.square}`))} ${asleep.length > 1 ? 'are' : 'is'} still at home${short && kingside.length ? ', and you can’t castle yet' : ''}.`;
  }
  if (/[kq]/i.test(me === 'w' ? castling.replace(/[a-z]/g, '') : castling.replace(/[A-Z]/g, '')) && !canCastle) return 'Clear the way to castle and finish your development.';
  if (canCastle) return 'You can castle now. Do it unless there is something more urgent.';
  const plan = pawnBreaks(fen, me)[0];
  const rest = asleep.length ? `Your ${NAME[asleep[0].type]} on ${asleep[0].square} still needs a job. ` : 'Your pieces are out. ';
  if (plan) return `${rest}Work toward the pawn break ${plan.san}, against ${join(plan.hits)}.`;
  if (facing.length) return `${rest}Keep an eye on the tension between ${facing[0][0]} and ${facing[0][1]}: only release it when that helps you.`;
  return `${rest}Improve your least active piece and stop what ${colorName(other(me))} wants to do.`;
}

/**
 * Is a written reason true on this board? The reasons in openingguide.js are written for the main lines,
 * and the same move can turn up where, say, the knight it "pins" is gone. Checks what the text claims to
 * attack, pin, guard or take; anything it can't check counts as true.
 */
export function reasonHolds(m, why) {
  const was = new Chess(m.before);
  const now = new Chess(m.before);
  now.move(m.san);
  const them = m.color === 'w' ? 'b' : 'w';
  // reached by the piece that moved, or by one whose line it opened
  const reach = (sq) => now.attackers(sq, m.color).some((a) => a === m.to || !was.attackers(sq, m.color).includes(a));
  // the same, also through a piece in between
  const line = (sq) => {
    if (reach(sq)) return true;
    const f = Math.abs(sq.charCodeAt(0) - m.to.charCodeAt(0));
    const r = Math.abs(sq[1] - m.to[1]);
    return (m.piece !== 'r' && 'bq'.includes(m.piece) && f === r) || ('rq'.includes(m.piece) && (!f || !r));
  };
  const theirs = (type) => now.board().flat().filter((p) => p && p.color === them && p.type === type && reach(p.square));

  for (const [, sq] of why.matchAll(/\b(?:attacks|hits|aims at|points at|pins|presses on|looks at|eyes|takes aim at) (?:the )?([a-h][1-8])\b/g)) if (!line(sq)) return false;
  if (/\b(hits the .*bishop|on the bishop|chases the bishop|at the bishop)\b/.test(why) && !theirs('b').length) return false;
  if (/\b(hits? the .*knight|(chases|attacks|drives) the .*knight|drives the knight)\b/.test(why) && !theirs('n').length) return false;
  if (/\b(attacks|chases|hits) the queen\b|\btime on the queen\b/.test(why) && !theirs('q').length) return false;
  if (/^pins /.test(why) && !theirs('n').length) return false;
  if (/takes back|wins? the pawn back|takes the pawn/.test(why) && !m.captured && !/preven|so |can/.test(why)) return false;
  const target = why.match(/\b(?:pins|pressures?|pressure on) the (?:[a-h][1-8] )?knight,? (?:that|which) (guards|defends) ([a-h][1-8])\b/);
  if (target) {
    const [, how, sq] = target;
    if (!theirs('n').some((p) => now.attackers(sq, them).includes(p.square))) return false;
    if (how === 'defends' && now.get(sq)?.color !== them) return false;
  } else if (!/^O-O/.test(m.san)) {
    for (const [, sq] of why.matchAll(/^(?:defends|protects|supports|guards|holds) ([a-h][1-8])\b/g)) if (!reach(sq)) return false;
  }
  return true;
}
