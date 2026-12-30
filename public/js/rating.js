// How well was this game played, as an Elo number?
// Every position is treated like an exam question. data/rating-model.json knows, from 69,000 rated
// lichess games, how much players of each level tend to give away in a position like it. The estimate
// is the level that would be expected to give away as much, in these positions, as was given away here:
// a tournament's performance rating, but for moves. A better move can only raise it.
// scripts/train-rating.py makes the model, from the numbers this file works out about each position.

const V = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 100 };
const KNIGHT = [[1, 2], [2, 1], [2, -1], [1, -2], [-1, -2], [-2, -1], [-2, 1], [-1, 2]];
const LINES = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];

export const FEATURES = [
  // how the game stood
  'chance', 'edge', 'canMate', 'getsMated', 'oppLoss',
  // the position
  'ply', 'legal', 'inCheck', 'pieces', 'oppPieces', 'balance', 'pawns', 'loose', 'offered', 'captures', 'tension', 'space', 'shield', 'oppShield', 'danger', 'oppDanger',
  // what the opponent just did
  'taken', 'canRetake', 'attacked',
];

/** Win chances (0..1) for the side with `cp`; mate = moves to mate, positive when it mates. */
const chance = (cp) => 1 / (1 + Math.exp(-0.00368208 * cp));
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));

function parse(fen) {
  const board = new Array(64).fill(null);
  let sq = 0;
  for (const ch of fen.split(' ', 1)[0]) {
    if (ch === '/') continue;
    if (ch <= '8') sq += +ch;
    else board[sq++] = { t: ch.toLowerCase(), w: ch < 'a', v: V[ch.toLowerCase()] };
  }
  return board;
}

/** For each square, by side: how many pieces attack it, and the cheapest one. */
function attacks(board) {
  const n = [new Uint8Array(64), new Uint8Array(64)];
  const low = [new Uint8Array(64).fill(255), new Uint8Array(64).fill(255)];
  for (let s = 0; s < 64; s++) {
    const p = board[s];
    if (!p) continue;
    const side = p.w ? 0 : 1;
    const f = s & 7;
    const r = s >> 3;
    const hit = (x, y) => {
      if (x < 0 || y < 0 || x > 7 || y > 7) return false;
      const t = y * 8 + x;
      n[side][t]++;
      if (p.v < low[side][t]) low[side][t] = p.v;
      return !board[t];
    };
    if (p.t === 'p') { const d = p.w ? -1 : 1; hit(f - 1, r + d); hit(f + 1, r + d); }
    else if (p.t === 'n') for (const [a, b] of KNIGHT) hit(f + a, r + b);
    else if (p.t === 'k') for (const [a, b] of LINES) hit(f + a, r + b);
    else {
      for (let i = p.t === 'b' ? 4 : 0; i < (p.t === 'r' ? 4 : 8); i++) {
        const [a, b] = LINES[i];
        for (let x = f + a, y = r + b; hit(x, y); x += a, y += b);
      }
    }
  }
  return { n, low };
}

/** Roughly what the other side wins by taking the piece on `s` (0 when it is safe). */
function loose(board, att, s) {
  const p = board[s];
  if (!p || p.t === 'k') return 0;
  const me = p.w ? 0 : 1;
  if (!att.n[1 - me][s]) return 0;
  if (!att.n[me][s]) return p.v;
  return Math.max(0, p.v - att.low[1 - me][s]);
}

function survey(fen) {
  const board = parse(fen);
  const att = attacks(board);
  const o = { board, att, pieces: [0, 0], pawns: [0, 0], worst: [0, 0], tension: 0, space: [0, 0], shield: [0, 0], danger: [0, 0] };
  for (let s = 0; s < 64; s++) {
    const p = board[s];
    if (!p) {
      if (att.n[0][s]) o.space[0]++;
      if (att.n[1][s]) o.space[1]++;
      continue;
    }
    const me = p.w ? 0 : 1;
    if (p.t === 'p') o.pawns[me]++;
    else if (p.t !== 'k') o.pieces[me] += p.v;
    else for (const d of [-1, 0, 1]) {
      const f = (s & 7) + d;
      const r = (s >> 3) + (p.w ? -1 : 1);
      for (const e of [0, -1, -2]) {
        const y = r + (p.w ? -e : e); // in front of the king, beside it, behind it
        if (f >= 0 && f < 8 && y >= 0 && y < 8 && att.n[1 - me][y * 8 + f]) o.danger[me]++;
      }
      const q = f >= 0 && f < 8 && r >= 0 && r < 8 && board[r * 8 + f];
      if (q && q.t === 'p' && q.w === p.w) o.shield[me]++;
    }
    if (att.n[1 - me][s]) o.tension++;
    const l = loose(board, att, s);
    if (l > o.worst[me]) o.worst[me] = l;
  }
  return o;
}

const index = (sq) => (8 - +sq[1]) * 8 + sq.charCodeAt(0) - 97;

/**
 * moves: chess.js moves; evals: one per position (moves.length + 1), from White's side,
 * { cp } or { mate } (0 = the side to move has been mated); legal(k): how many moves there were.
 * Returns { x: numbers about the position, loss: win chances given away (0..1) } per move,
 * or null where there was nothing to choose or the evaluation is missing.
 */
export function positionRows(moves, evals, legal) {
  const at = evals.map((e, i) => {
    if (!e) return null;
    if (e.mate == null) return { p: chance(clamp(e.cp, -1500, 1500)), cp: clamp(e.cp, -1000, 1000), m: 0 };
    const w = e.mate === 0 ? moves[i - 1]?.color === 'w' : e.mate > 0;
    return { p: w ? 1 : 0, cp: w ? 1000 : -1000, m: w ? 1 : -1 };
  });
  let last = 0; // what the previous move gave away
  return moves.map((mv, k) => {
    const a = at[k];
    const b = at[k + 1];
    const oppLoss = last;
    last = 0;
    if (!a || !b) return null;
    const white = mv.color === 'w';
    const s = white ? 1 : -1;
    const loss = (last = Math.max(0, (a.p - b.p) * s));
    const options = legal(k);
    if (options < 2) return null;
    const me = white ? 0 : 1;
    const op = 1 - me;
    const now = survey(mv.before);
    const prev = moves[k - 1];
    const to = prev && index(prev.to);
    let captures = 0;
    for (let q = 0; q < 64; q++) if (now.board[q] && now.board[q].w !== white && now.att.n[me][q]) captures++;
    let attacked = 0; // the best piece the move just made goes for
    if (prev) for (let q = 0; q < 64; q++) if (now.board[q]?.w === white && now.board[q].t !== 'k' && now.att.low[op][q] === now.board[to].v) attacked = Math.max(attacked, loose(now.board, now.att, q));
    return {
      loss,
      x: [
        white ? a.p : 1 - a.p, (a.cp * s) / 1000, a.m * s > 0, a.m * s < 0, Math.sqrt(oppLoss),
        Math.min((mv.before.split(' ')[5] - 1) * 2 + me, 160) / 80, Math.min(options, 60) / 40, !!prev?.san.includes('+'),
        now.pieces[me] / 31, now.pieces[op] / 31, (now.pieces[me] + now.pawns[me] - now.pieces[op] - now.pawns[op]) / 10, (now.pawns[0] + now.pawns[1]) / 16,
        now.worst[me] / 9, now.worst[op] / 9, captures / 6, now.tension / 10, (now.space[me] - now.space[op]) / 20, now.shield[me] / 3, now.shield[op] / 3, now.danger[me] / 5, now.danger[op] / 5,
        prev?.captured ? V[prev.captured] / 9 : 0, !!prev?.captured && now.att.n[me][to] > 0, attacked / 9,
      ].map(Number),
    };
  });
}

// Stockfish 17.1 puts big advantages at lower numbers than lichess, where the model learned: [here, there].
const SCALE = [[0, 0], [25, 18], [50, 45], [100, 105], [150, 185], [200, 265], [300, 445], [400, 595], [500, 690], [700, 955], [900, 1250], [1200, 1650]];
export function lichessCp(cp) {
  const x = Math.min(Math.abs(cp), 1200);
  const i = SCALE.findIndex(([a]) => x <= a) || 1;
  const [[a, p], [b, q]] = [SCALE[i - 1], SCALE[i]];
  return Math.sign(cp) * (p + ((x - a) * (q - p)) / (b - a));
}

/** The thinking time as the model wants it; about 10 minutes when the game doesn't say. */
function pace(control) {
  const daily = /^\d+\/\d+/.test(control || '');
  const m = (control || '').match(/^(\d+)(?:\+(\d+(?:\.\d+)?))?$/);
  return daily ? 1.5 : m ? clamp(Math.log2((+m[1] + 40 * +(m[2] || 0)) / 180) / 3, 0, 1.5) : 0.6;
}

const sigmoid = (v) => 1 / (1 + Math.exp(-v));
const softplus = (v) => Math.log1p(Math.exp(v));
const layer = ({ w, b }, x) => b.map((v, i) => { for (let j = 0; j < x.length; j++) v += w[i * x.length + j] * x[j]; return v; });
const relu = (x) => x.map((v) => Math.max(0, v));

/** What players of each level (100, 150, 200...) are expected to give away in position x. Falls with level. */
function expected(model, x) {
  const out = layer(model.layers[2], relu(layer(model.layers[1], relu(layer(model.layers[0], x.map((v, i) => (v - model.mean[i]) * model.scale[i]))))));
  const n = model.cuts.length;
  const slope = softplus(out[n] - 1);
  let t = out[0];
  const over = model.cuts.map((_, j) => (j ? (t -= softplus(out[j])) : t)); // chance of losing more than each cut
  return model.usual.map((_, g) => {
    const level = (model.from + g * model.step - 1500) / 400;
    return over.reduce((sum, v, j) => sum + (model.cost[j + 1] - model.cost[j]) * sigmoid(v - slope * level), model.cost[0]);
  });
}

// The same player's number is lower on chess.com than on lichess, up to about 1900: [lichess, difference].
const LOWER = [[900, 260], [1900, 0]];
export function chesscomElo(elo) {
  const i = LOWER.findIndex(([a]) => elo <= a);
  if (i < 0) return elo;
  if (i === 0) return Math.max(100, elo - LOWER[0][1]);
  const [[a, p], [b, q]] = [LOWER[i - 1], LOWER[i]];
  return elo - (p + ((elo - a) * (q - p)) / (b - a));
}

const PULL = 16; // counts as this many ordinary moves of a 1500 player, so one short game can't say 100 or 3000 too easily
export const FEWEST = 8; // moves with something to choose

/**
 * The level both sides played at.
 * evals: one per position, from White's side, as positionEval() in analyzer.js gives them.
 * Returns { w, b }, each { elo, moves: [{ k, by }] } or null when there were too few moves to say:
 * by is how much move k raised (or lowered) the estimate.
 */
export function performance(model, moves, evals, { control, legal, rescale = true } = {}) {
  const ev = evals.map((e) => (e && e.mate == null && rescale ? { cp: lichessCp(e.cp) } : e));
  const time = pace(control);
  const sides = { w: [], b: [] };
  positionRows(moves, ev, legal).forEach((row, k) => row && sides[moves[k].color].push({ k, cost: row.loss ** 0.8, expect: expected(model, [...row.x, time]) }));
  const middle = model.usual[(1500 - model.from) / model.step];
  const rate = (list) => {
    if (list.length < FEWEST) return null;
    const cost = list.reduce((s, m) => s + m.cost, PULL * middle);
    const total = model.usual.map((u, g) => list.reduce((s, m) => s + m.expect[g], PULL * u) - cost); // falls with level
    const level = (d) => {
      const g = d.findIndex((v) => v <= 0);
      return model.from + model.step * (g < 0 ? d.length - 1 : g === 0 ? 0 : g - 1 + d[g - 1] / (d[g - 1] - d[g]));
    };
    const elo = level(total);
    return { elo, moves: list.map((m) => ({ k: m.k, by: elo - level(total.map((v, g) => v - m.expect[g] + m.cost)) })) };
  };
  return { w: rate(sides.w), b: rate(sides.b) };
}
