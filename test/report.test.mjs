import '../scripts/node-hooks.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
const { summarise, aggregate } = await import('../public/js/report.js');
const { Chess } = await import('../public/js/chessutil.js');

/** A stand-in engine that finds every position level. */
const flat = async (fen) => ({ lines: [{ cp: 0, mate: null, depth: 1, pv: [new Chess(fen).moves({ verbose: true })[0].lan] }] });
const meta = (extra) => ({ id: 'x', pgn: '1. e4 e5 2. Nf3 Nc6 3. Bc4 Nf6 4. O-O Be7 5. d3 O-O 6. Nc3 d6 *', color: 'w', res: 'loss', how: 'resigned', date: 1, tc: 'blitz', opp: 'Bo', ...extra });

test('a game is summed up from the player’s side only', async () => {
  const g = await summarise(meta(), flat);
  assert.equal(g.moves.length, 6);
  assert.equal(g.castled, 4);
  assert.equal((await summarise(meta({ color: 'b' }), flat)).castled, 5);
  assert.equal(await summarise(meta({ pgn: '1. e4 e5 *' }), flat), null);
});

test('repeated mistakes become findings, the costliest first; one-offs do not', () => {
  const move = (k, extra) => ({ k, san: 'Qg4', ph: 'middlegame', cls: 'best', loss: 0, acc: 100, wp: 50, after: 50, ...extra });
  const bad = (k, theme, loss) => move(k, { cls: 'blunder', theme, loss, acc: 30, best: 'Nf3', allowed: 'fork' });
  const game = (i, moves) => ({ id: `g${i}`, color: 'w', res: 'loss', how: 'resigned', date: i, tc: 'blitz', opp: 'Bo', opening: 'Italian Game', accuracy: 70, plies: 30, castled: 5, moves });
  const r = aggregate([0, 1, 2, 3].map((i) => game(i, [move(0), bad(2, 'hanging', 30), bad(4, 'ignored', i ? 0 : 40), ...(i ? [] : [bad(6, 'king', 20)])])));
  const keys = r.findings.map((f) => f.key);
  assert.ok(keys.includes('hanging') && keys.includes('allowed-fork'));
  assert.ok(!keys.includes('king'), 'once is not a habit');
  assert.ok(r.findings.every((f, i) => !i || f.weight <= r.findings[i - 1].weight));
  assert.equal(r.findings.find((f) => f.key === 'hanging').examples.length, 4);
  assert.equal(r.losses, 4);
});

test('games from a set-up position count, without an opening and without the moves already on the board', async () => {
  const pgn = '[SetUp "1"]\n[FEN "r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 13"]\n\n13. Bc4 Nf6 14. O-O Be7 15. d3 O-O 16. Nc3 d6 17. a3 a6 18. h3 h6 *';
  const g = await summarise(meta({ pgn }), flat);
  assert.equal(g.custom, true);
  assert.equal(g.moves[0].no, 13);
  assert.equal(g.castled, 14);
  assert.ok(g.moves.every((m) => m.ph !== 'opening'));
  assert.equal(aggregate([g]).openings.length, 0);
  const from = await summarise(meta({ base: 2 }), flat);
  assert.equal(from.moves[0].san, 'Nf3');
});
