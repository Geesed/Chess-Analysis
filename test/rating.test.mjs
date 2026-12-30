import '../scripts/node-hooks.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const { performance: playedLike, positionRows, FEATURES, lichessCp, chesscomElo } = await import('../public/js/rating.js');
const { Chess, legalMoveCount } = await import('../public/js/chessutil.js');
const model = JSON.parse(readFileSync(new URL('../public/data/rating-model.json', import.meta.url)));

const PGN = '1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 4. c3 Nf6 5. d3 d6 6. O-O O-O 7. Re1 a6 8. Bb3 Ba7 9. h3 h6 10. Nbd2 Be6 11. Nf1 Re8 12. Ng3 d5 13. exd5 Bxd5 14. Be3 Bxe3 15. Rxe3 Qd7 *';
const game = (pgn) => { const c = new Chess(); c.loadPgn(pgn); return c.history({ verbose: true }); };
const moves = game(PGN);
const rate = (evals, opt) => playedLike(model, moves, evals, { legal: (k) => legalMoveCount(moves[k].before), ...opt });
/** Evaluations of a game in which these moves gave away this much (centipawns): { ply: cp }. */
const evalsWith = (slips) => {
  let cp = 20;
  return [{ cp }, ...moves.map((m, k) => ({ cp: (cp += (slips[k] || 0) * (m.color === 'w' ? -1 : 1)) }))];
};

test('playing better gives a higher estimate, and only the player concerned', () => {
  const clean = rate(evalsWith({}));
  const slip = rate(evalsWith({ 20: 80 }));
  const blunder = rate(evalsWith({ 20: 400 }));
  const awful = rate(evalsWith({ 6: 60, 10: 100, 12: 80, 14: 120, 16: 100, 18: 60, 20: 400, 24: 300 }));
  assert.ok(clean.w.elo > slip.w.elo && slip.w.elo > blunder.w.elo && blunder.w.elo > awful.w.elo);
  assert.ok(clean.w.elo > 2000, `${clean.w.elo}`);
  assert.ok(awful.w.elo < 1100, `${awful.w.elo}`);
});

test('a worse move never raises the estimate, whichever move and however small', () => {
  const rows = positionRows(moves, evalsWith({}), (k) => legalMoveCount(moves[k].before));
  for (let k = 0; k < moves.length; k += 3) {
    let last = Infinity;
    for (const cp of [0, 10, 30, 60, 120, 300, 700]) {
      // the slip alone, with the rest of the game as it was
      const ev = [...evalsWith({})];
      ev[k + 1] = { cp: 20 - cp * (moves[k].color === 'w' ? 1 : -1) };
      const elo = rate(ev)[moves[k].color].elo;
      assert.ok(elo <= last + 1e-6, `move ${k}, ${cp}: ${elo} after ${last}`);
      last = elo;
    }
  }
  assert.ok(rows.every((r) => r.x.length === FEATURES.length && r.x.every(Number.isFinite)));
  assert.equal(model.mean.length, FEATURES.length + 1); // and the time control
});

test('the moves that decided it are the ones that cost something', () => {
  const { w } = rate(evalsWith({ 20: 400 }));
  const worst = w.moves.slice().sort((a, b) => a.by - b.by)[0];
  assert.equal(worst.k, 20);
  assert.ok(worst.by < -50);
});

test('too few moves, mates and missing evaluations are no problem', () => {
  assert.deepEqual(playedLike(model, moves.slice(0, 8), evalsWith({}).slice(0, 9), { legal: () => 30 }), { w: null, b: null });
  const ev = evalsWith({});
  ev[22] = { mate: 3 };
  ev[24] = null;
  ev[30] = { mate: 0 };
  const r = rate(ev, { control: '1/86400' });
  assert.ok(Number.isFinite(r.w.elo) && Number.isFinite(r.b.elo));
});

test('scales only ever go up', () => {
  for (let x = -1500; x < 1500; x += 7) assert.ok(lichessCp(x + 7) >= lichessCp(x));
  for (let x = 100; x < 3000; x += 7) assert.ok(chesscomElo(x + 7) >= chesscomElo(x));
  assert.equal(chesscomElo(2400), 2400);
});
