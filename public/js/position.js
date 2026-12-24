// Reads the long-term features of a position (pawns, king safety, piece activity...), so the
// explanations can say what a move changes *here* instead of quoting general advice.
import { Chess, NAME, VAL, other, colorName, hangingPieces, see } from './chessutil.js';

const FILES = 'abcdefgh';
const sqName = (i) => FILES[i % 8] + (Math.floor(i / 8) + 1);
const sqIndex = (s) => FILES.indexOf(s[0]) + 8 * (+s[1] - 1);
const onBoard = (f, r) => f >= 0 && f < 8 && r >= 0 && r < 8;

const DIAG = [[1, 1], [1, -1], [-1, 1], [-1, -1]];
const STRAIGHT = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const KNIGHT = [[1, 2], [2, 1], [-1, 2], [-2, 1], [1, -2], [2, -1], [-1, -2], [-2, -1]];
const SLIDES = { b: DIAG, r: STRAIGHT, q: [...DIAG, ...STRAIGHT] };

function parse(fen) {
  const [rows, turn, castling, , , num] = fen.split(' ');
  const b = Array(64).fill(null);
  rows.split('/').forEach((row, i) => {
    let f = 0;
    for (const ch of row) {
      if (ch >= '1' && ch <= '8') f += +ch;
      else {
        const type = ch.toLowerCase();
        b[(7 - i) * 8 + f++] = { type, color: ch === type ? 'b' : 'w' };
      }
    }
  });
  return { b, turn, castling, moveNo: +num || 1 };
}

/** Squares the piece on i attacks. */
function attacks(b, i) {
  const p = b[i];
  const f = i % 8;
  const r = Math.floor(i / 8);
  const out = [];
  if (p.type === 'p') {
    const dr = p.color === 'w' ? 1 : -1;
    for (const df of [-1, 1]) if (onBoard(f + df, r + dr)) out.push((r + dr) * 8 + f + df);
  } else if (SLIDES[p.type]) {
    for (const [df, dr] of SLIDES[p.type])
      for (let x = f + df, y = r + dr; onBoard(x, y); x += df, y += dr) {
        out.push(y * 8 + x);
        if (b[y * 8 + x]) break;
      }
  } else for (const [df, dr] of p.type === 'n' ? KNIGHT : SLIDES.q) if (onBoard(f + df, r + dr)) out.push((r + dr) * 8 + f + df);
  return out;
}

/** Squares a piece can usefully go to: not its own men, not covered by an enemy pawn. */
function mobility(b, i) {
  const p = b[i];
  const pawnCover = new Set();
  b.forEach((q, j) => q && q.type === 'p' && q.color !== p.color && attacks(b, j).forEach((s) => pawnCover.add(s)));
  return attacks(b, i).filter((s) => b[s]?.color !== p.color && !pawnCover.has(s)).length;
}

const relRank = (r, c) => (c === 'w' ? r + 1 : 8 - r); // 1..8 from c's side

function summary(fen) {
  const pos = parse(fen);
  const { b } = pos;
  const side = { w: { pawns: [], pieces: [], king: 0 }, b: { pawns: [], pieces: [], king: 0 } };
  b.forEach((p, i) => {
    if (!p) return;
    const s = side[p.color];
    if (p.type === 'k') s.king = i;
    else (p.type === 'p' ? s.pawns : s.pieces).push({ ...p, i, f: i % 8, r: Math.floor(i / 8), sq: sqName(i) });
  });
  const heavy = (c) => side[c].pieces.reduce((n, p) => n + VAL[p.type], 0);
  const total = (c) => heavy(c) + side[c].pawns.length;
  return { ...pos, side, heavy, material: { w: total('w'), b: total('b') }, endgame: heavy('w') <= 13 && heavy('b') <= 13 };
}

/**
 * Features of a position: [{ type, owner, good, weight, text, sq }].
 * text is a noun phrase ("an isolated pawn on d4"); good = good for its owner; weight is roughly centipawns.
 */
export function facts(fen) {
  const s = summary(fen);
  const { b, side, moveNo } = s;
  const out = [];
  for (const c of ['w', 'b']) {
    const e = other(c);
    const me = side[c];
    const op = side[e];
    const add = (type, good, weight, text, sq = '') => out.push({ type, owner: c, good, weight, text, sq });
    const mine = (f) => me.pawns.filter((p) => p.f === f);
    const theirs = (f) => op.pawns.filter((p) => p.f === f);
    const ahead = (p, q) => relRank(q.r, c) > relRank(p.r, c);

    // pawns
    for (const p of me.pawns) {
      const passed = !op.pawns.some((q) => Math.abs(q.f - p.f) <= 1 && ahead(p, q)) && !mine(p.f).some((q) => ahead(p, q));
      const rr = relRank(p.r, c);
      if (passed && rr >= 4) {
        const guarded = me.pawns.some((q) => attacks(b, q.i).includes(p.i));
        add('passed', true, 10 + (rr - 2) ** 2 * (s.endgame ? 3 : 2), `a ${guarded ? 'protected ' : ''}passed pawn on ${p.sq}`, p.sq);
      } else if (!passed && !mine(p.f - 1).length && !mine(p.f + 1).length && p.f > 0 && p.f < 7)
        add('isolated', false, theirs(p.f).length ? 12 : 18, `an isolated pawn on ${p.sq}`, p.sq);
    }
    for (let f = 0; f < 8; f++) if (mine(f).length > 1) add('doubled', false, 13, `doubled pawns on the ${FILES[f]}-file`, FILES[f]);
    const inCentre = (list, col) => list.filter((p) => (p.f === 3 || p.f === 4) && relRank(p.r, col) >= 4 && relRank(p.r, col) <= 5).length;
    if (inCentre(me.pawns, c) === 2 && inCentre(op.pawns, e) === 0) add('centre', true, 16, 'a strong pair of pawns in the center');

    // king (only matters while there are attackers around)
    const kf = me.king % 8;
    const kr = relRank(Math.floor(me.king / 8), c);
    if (s.heavy(e) >= 14 && op.pieces.some((p) => p.type === 'q')) {
      const canCastle = (c === 'w' ? /[KQ]/ : /[kq]/).test(s.castling);
      if (!canCastle && kf >= 3 && kf <= 5) add('kingstuck', false, 28, `a king stuck on ${sqName(me.king)}, unable to castle`, sqName(me.king));
      else if (!canCastle || kf >= 6 || kf <= 2)
        for (let f = Math.max(0, kf - 1); f <= Math.min(7, kf + 1); f++)
          if (!mine(f).length) add('kingfile', false, theirs(f).length ? 14 : 20, `no pawn shielding the king on the ${FILES[f]}-file`, FILES[f]);
      const ring = new Set([me.king, ...attacks(b, me.king)]);
      const n = op.pieces.filter((p) => attacks(b, p.i).some((x) => ring.has(x))).length;
      if (n >= 3) add('kingattack', false, 9 * n, `${n} enemy pieces aimed at the king`);
    } else if (s.endgame && kf >= 2 && kf <= 5 && kr >= 3 && kr <= 6) add('kingactive', true, 14, `an active king on ${sqName(me.king)}`, sqName(me.king));

    // pieces
    const bishops = me.pieces.filter((p) => p.type === 'b').length;
    if (bishops === 2 && op.pieces.filter((p) => p.type === 'b').length < 2) add('bishoppair', true, 14, 'the bishop pair');
    for (const p of me.pieces) {
      const rr = relRank(p.r, c);
      const minor = p.type === 'n' || p.type === 'b';
      const home = minor && rr === 1 && (p.type === 'n' ? [1, 6] : [2, 5]).includes(p.f);
      if (minor && rr >= 4 && rr <= 6 && p.f > 0 && p.f < 7) {
        const guarded = me.pawns.some((q) => attacks(b, q.i).includes(p.i));
        const chaseable = op.pawns.some((q) => Math.abs(q.f - p.f) === 1 && ahead(p, q));
        if (guarded && !chaseable) add('outpost', true, p.type === 'n' ? 26 : 15, `a ${NAME[p.type]} on ${p.sq} that no pawn can chase away`, p.sq);
      }
      if (home && moveNo >= 7) add('undeveloped', false, 12, `an undeveloped ${NAME[p.type]} on ${p.sq}`, p.sq);
      else if (minor && !home) {
        const n = mobility(b, p.i);
        if (n <= 2) add('passive', false, 18 - 3 * n, `a ${NAME[p.type]} on ${p.sq} with ${n === 0 ? 'nowhere safe to go' : `only ${n} safe square${n > 1 ? 's' : ''}`}`, p.sq);
      }
      if (p.type === 'r') {
        if (rr === 7 && (relRank(Math.floor(op.king / 8), c) === 8 || op.pawns.filter((q) => q.r === p.r).length > 1)) add('seventh', true, 22, `a rook on ${p.sq}, deep in ${colorName(e)}'s position`, p.sq);
        else if (!mine(p.f).length && moveNo > 6) add('rookfile', true, theirs(p.f).length ? 8 : 15, `a rook on the ${theirs(p.f).length ? 'half-open' : 'open'} ${FILES[p.f]}-file`, FILES[p.f]);
      }
    }
  }
  return out;
}

/**
 * What is different in position B compared with position A, for `color`?
 * Returns [{ ...fact, appeared, effect }], biggest first; effect > 0 means B is better for `color` in that respect.
 */
export function compareFacts(fenA, fenB, color) {
  const A = facts(fenA);
  const B = facts(fenB);
  const id = (x) => x.type + x.owner + x.sq;
  let gone = A.filter((x) => !B.some((y) => id(y) === id(x)));
  let fresh = B.filter((x) => !A.some((y) => id(y) === id(x)));
  // The same feature that only moved (a passed pawn stepping forward, say) isn't a real change.
  for (const x of [...gone]) {
    const y = fresh.find((q) => q.type === x.type && q.owner === x.owner && (x.type === 'passed' || Math.abs(q.weight - x.weight) < 14));
    if (y) {
      gone = gone.filter((q) => q !== x);
      fresh = fresh.filter((q) => q !== y);
    }
  }
  const effect = (x, appeared) => ((x.owner === color) === x.good ? 1 : -1) * (appeared ? 1 : -1) * x.weight;
  return [...fresh.map((x) => ({ ...x, appeared: true, effect: effect(x, true) })), ...gone.map((x) => ({ ...x, appeared: false, effect: effect(x, false) }))].sort(
    (p, q) => Math.abs(q.effect) - Math.abs(p.effect)
  );
}

/**
 * The quieter things a move does, as verb phrases: { ideas, costs }, each [{ key, text, weight }].
 * Everything here is read off the board before and after the move, so it is true by construction.
 */
export function moveIdeas(fenBefore, move, prevMove) {
  const ideas = [];
  const costs = [];
  const me = move.color;
  const A = parse(fenBefore).b;
  const after = parse(move.after);
  const B = after.b;
  const from = sqIndex(move.from);
  const to = sqIndex(move.to);
  const idea = (key, weight, text) => ideas.push({ key, weight, text });
  const cost = (key, weight, text) => costs.push({ key, weight, text });
  const castled = /^O-O/.test(move.san);

  if (move.captured && prevMove?.captured && prevMove.to === move.to) idea('recapture', 32, `takes back on ${move.to}`);

  // safety of my own pieces
  const hungBefore = hangingPieces(fenBefore, me);
  const hungAfter = hangingPieces(move.after, me);
  for (const h of hungBefore.slice(0, 2)) {
    if (h.sq === move.from) {
      if (!hungAfter.some((x) => x.sq === move.to)) idea('escape', 26 + h.gain, `moves the ${NAME[h.type]} out of danger`);
    } else if (!hungAfter.some((x) => x.sq === h.sq) && B[sqIndex(h.sq)]?.color === me) idea('protect', 25 + h.gain, `protects the ${NAME[h.type]} on ${h.sq}`);
  }

  // activity of the moved piece, and lines opened or closed for the others
  if (move.piece !== 'p' && move.piece !== 'k' && !move.promotion) {
    const [a, b] = [mobility(A, from), mobility(B, to)];
    if (b - a >= 3) idea('active', 12 + (b - a), `makes the ${NAME[move.piece]} more active (${b} safe squares, up from ${a})`);
    if (a - b >= 3 && !move.captured) cost('passive', 10 + (a - b), `leaves the ${NAME[move.piece]} with ${b} safe square${b === 1 ? '' : 's'}, down from ${a}`);
  }
  const opened = [];
  B.forEach((p, i) => {
    if (!p || i === to || !SLIDES[p.type] || !A[i] || A[i].type !== p.type || A[i].color !== p.color || castled) return;
    const d = mobility(B, i) - mobility(A, i);
    if (p.color === me) {
      if (d >= 3) opened.push({ d, text: `the ${NAME[p.type]} on ${sqName(i)}` });
      if (d <= -3) cost('blocks', 9 - d, `gets in the way of the ${NAME[p.type]} on ${sqName(i)}`);
    } else if (d <= -4 && !move.captured) idea('shuts', 12 - d, `restricts the ${NAME[p.type]} on ${sqName(i)}`);
  });

  if (opened.length) {
    opened.sort((x, y) => y.d - x.d);
    idea('opens', 11 + opened[0].d, `opens ${opened.length > 1 ? 'lines' : 'a line'} for ${opened.slice(0, 2).map((x) => x.text).join(' and ')}`);
  }

  // long-term features that change right away
  const them = colorName(other(me));
  for (const d of compareFacts(fenBefore, move.after, me)) {
    if (Math.abs(d.effect) < 12 || (castled && d.owner === me) || d.type === 'kingattack' || d.type === 'undeveloped') continue;
    const own = d.owner === me;
    const gets = { outpost: 'puts', seventh: 'puts', rookfile: 'puts', kingactive: 'gets', bishoppair: 'secures' }[d.type] || 'creates';
    if (d.type === 'passive' && !d.appeared && own) {
      if (d.sq !== move.from) idea(d.type, 10 + d.effect / 2, `gives the ${NAME[B[sqIndex(d.sq)].type]} on ${d.sq} more room`);
    } else if (d.type === 'outpost' && !d.appeared && !own) {
      idea(d.type, 10 + d.effect / 2, `gets rid of ${them}'s strong ${NAME[A[sqIndex(d.sq)].type]} on ${d.sq}, which no pawn could chase away`);
    } else if (d.effect > 0) idea(d.type, 10 + d.effect / 2, d.appeared ? (own ? `${gets} ${d.text}` : `leaves ${them} with ${d.text}`) : own ? `gets rid of ${d.text}` : d.type === 'centre' ? `challenges ${them}'s pawn center` : `takes away ${d.text} from ${them}`);
    else if (d.appeared) cost(d.type, 10 - d.effect / 2, own ? `leaves ${colorName(me)} with ${d.text}` : `gives ${them} ${d.text}`);
    else if (own) cost(d.type, 10 - d.effect / 2, `gives up ${d.text}`);
  }

  // getting ready to castle, and making an escape square
  const row = me === 'w' ? 0 : 56;
  const right = me === 'w' ? 'K' : 'k';
  if (after.castling.includes(right) && [5, 6].includes(from - row) && !B[row + 5] && !B[row + 6]) idea('cancastle', 17, 'clears the way to castle');
  const king = B.findIndex((p) => p?.type === 'k' && p.color === me);
  if (move.piece === 'p' && after.moveNo > 10 && king === row + 6 && from % 8 >= 6 && [13, 14, 15].every((x) => A[me === 'w' ? x : 48 + x - 8]?.type === 'p'))
    idea('luft', 14, 'gives the king an escape square against back-rank mates');

  // trading when ahead
  const s = summary(fenBefore);
  const lead = s.material[me] - s.material[other(me)];
  if (move.captured && move.captured !== 'p' && lead >= 2 && see(new Chess(move.after), move.to) > 0) idea('simplify', 20, 'trades pieces while ahead, making the extra material count for more');

  const rank = (list) => list.sort((x, y) => y.weight - x.weight);
  return { ideas: rank(ideas), costs: rank(costs) };
}

/** One or two things `color` should be aiming for in this position, as instructions ("castle soon"). */
export function planFor(fen, color, max = 2) {
  const s = summary(fen);
  const f = facts(fen);
  const me = s.side[color];
  const e = other(color);
  const them = colorName(e);
  const plans = [];
  const plan = (weight, text) => plans.push({ weight, text });
  const has = (type, owner) => f.filter((x) => x.type === type && x.owner === owner);

  const lead = s.material[color] - s.material[e];
  if (lead >= 3 && s.heavy(e) > 0) plan(30, 'trade pieces when you can: with fewer pieces left, the extra material decides');
  if (lead <= -3) plan(26, 'avoid even trades and keep things complicated while behind in material');

  const homeR = color === 'w' ? 0 : 7;
  const asleep = me.pieces.filter((p) => p.r === homeR && ((p.type === 'n' && [1, 6].includes(p.f)) || (p.type === 'b' && [2, 5].includes(p.f))));
  if (asleep.length && s.moveNo <= 16) plan(20 + 4 * asleep.length, `bring out the ${asleep.slice(0, 2).map((p) => `${NAME[p.type]} on ${p.sq}`).join(' and the ')}`);
  if ((color === 'w' ? /[KQ]/ : /[kq]/).test(s.castling) && !s.endgame) plan(s.moveNo > 5 ? 27 : 18, 'castle');

  const openFiles = [...FILES].filter((_, x) => ![...me.pawns, ...s.side[e].pawns].some((p) => p.f === x));
  const rooks = me.pieces.filter((p) => p.type === 'r');
  const free = openFiles.filter((x) => !rooks.some((p) => FILES[p.f] === x));
  if (has('kingstuck', e).length) plan(33, `open lines toward ${them}'s king, which is stuck in the center on ${has('kingstuck', e)[0].sq}`);
  if (free.length && rooks.length && s.moveNo > 8 && !openFiles.some((x) => !free.includes(x))) plan(19, `put a rook on the open ${free[0]}-file`);

  for (const p of has('passed', color).slice(-1)) plan(12 + p.weight / 2, `support and push the passed pawn on ${p.sq}`);
  for (const p of has('passed', e).filter((x) => x.weight >= 28).slice(-1)) plan(14 + p.weight / 2, `block ${them}'s passed pawn on ${p.sq}`);
  for (const p of has('isolated', e).slice(0, 1)) plan(p.weight + 3, `aim pieces at the isolated pawn on ${p.sq}: no other pawn can defend it`);
  for (const p of has('kingfile', e).slice(0, 1)) plan(p.weight + 2, `use the ${p.sq}-file, where ${them}'s king has no pawn in front of it`);
  for (const p of has('passive', color).slice(0, 1)) plan(p.weight + 3, `find a better square for the piece on ${p.sq}`);
  if (s.endgame && !has('kingactive', color).length) plan(22, 'walk the king toward the center: in the endgame it is a fighting piece');

  return plans.sort((a, b) => b.weight - a.weight).slice(0, max).map((p) => p.text);
}
