import '../scripts/node-hooks.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
const { facts, moveIdeas, planFor } = await import('../public/js/position.js');
const { explainMove, hintFor } = await import('../public/js/explain.js');
const { evaluateMove, threatsAgainst } = await import('../public/js/analyzer.js');
const { pickMove, spreadFor, MIN_ELO } = await import('../public/js/bot.js');
const { Chess } = await import('../public/js/chessutil.js');

const has = (list, type, owner, sq) => list.some((f) => f.type === type && f.owner === owner && (!sq || f.sq === sq));
/** Play `san` in fen and explain it, given what the engine would say before and after. */
function explain(fen, san, before, after, extra = {}) {
  const move = new Chess(fen).move(san);
  const rec = evaluateMove({ fenBefore: fen, move, resBefore: { lines: before }, resAfter: { lines: after } });
  return explainMove({ fenBefore: fen, move, rec, ...extra });
}

test('facts: outpost, isolated and passed pawns', () => {
  const f = facts('4k3/pp3ppp/8/3N4/4P3/8/PP3PPP/4K3 w - - 0 25');
  assert.ok(has(f, 'outpost', 'w', 'd5'));
  const g = facts('4k3/8/8/P2p4/8/8/5PPP/4K3 w - - 0 40');
  assert.ok(has(g, 'passed', 'w', 'a5'));
  assert.ok(has(g, 'passed', 'b', 'd5'));
});

test('facts are symmetric for both colours', () => {
  const w = facts('r1bqk2r/pp3ppp/2n1pn2/3p4/3P4/2N2N2/PP2BPPP/R1BQK2R w KQkq - 0 9').filter((f) => f.type === 'isolated');
  assert.deepEqual(w.map((f) => f.owner + f.sq), ['wd4']);
  const b = facts('r1bqk2r/pp2bppp/2n2n2/3p4/3P4/2N1PN2/PP3PPP/R1BQK2R w KQkq - 0 9').filter((f) => f.type === 'isolated');
  assert.deepEqual(b.map((f) => f.owner + f.sq), ['bd5']);
});

test('move ideas: getting out of danger and retaking', () => {
  const c = new Chess('rnbqkb1r/pppppppp/5n2/4P3/8/8/PPPP1PPP/RNBQKBNR b KQkq - 0 2');
  const m = c.move('Nd5');
  assert.ok(moveIdeas(m.before, m).ideas.some((i) => i.key === 'escape'));
});

test('a hanging piece is named, with the reply that wins it', () => {
  const fen = 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2';
  const ex = explain(fen, 'Qg4', [{ cp: 40, pv: ['g1f3', 'b8c6'], depth: 12 }], [{ cp: 600, pv: ['d7d5', 'g4c8', 'd8c8'], depth: 12 }], { pov: 'w' });
  assert.match(ex.title, /blunder/);
  const fen2 = 'rnbqkbnr/ppp2ppp/8/3pp3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 3';
  const ex2 = explain(fen2, 'Qg4', [{ cp: 40, pv: ['e4d5', 'd8d5'], depth: 12 }], [{ cp: 900, pv: ['c8g4', 'f2f3'], depth: 12 }], { pov: 'w' });
  assert.equal(ex2.theme, 'hanging');
  assert.match(ex2.points.join(' '), /on g4 the queen is undefended\. After Bxg4, you lose a queen/i);
  assert.match(ex2.points.join(' '), /exd5/);
});

test('the reader is only "you" on their own side', () => {
  const fen = 'rnbqkbnr/ppp2ppp/8/3pp3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 3';
  const args = [fen, 'Qg4', [{ cp: 40, pv: ['e4d5'], depth: 12 }], [{ cp: 900, pv: ['c8g4', 'f2f3'], depth: 12 }]];
  assert.match(explain(...args).points.join(' '), /White loses a queen/);
  assert.doesNotMatch(explain(...args, { pov: 'b' }).points.join(' '), /you lose/);
});

test('with spoil off, the better move is not mentioned', () => {
  const fen = 'rnbqkbnr/ppp2ppp/8/3pp3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 3';
  const ex = explain(fen, 'Qg4', [{ cp: 40, pv: ['e4d5', 'd8d5'], depth: 12 }], [{ cp: 900, pv: ['c8g4', 'f2f3'], depth: 12 }], { pov: 'w', spoil: false });
  assert.doesNotMatch(JSON.stringify(ex), /exd5/);
});

test('hints go from the goal to the move', () => {
  const h = hintFor('6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 30', { lines: [{ mate: 1, cp: null, pv: ['a1a8'] }] });
  assert.match(h.goal, /forced mate in 1/);
  assert.doesNotMatch(h.goal, /Ra8/);
  assert.equal(h.piece.sq, 'a1');
  assert.match(h.move.text, /Ra8#/);
});

test('plans fit the position', () => {
  assert.match(planFor('4k3/8/8/P7/8/8/5PPP/4K3 w - - 0 40', 'w', 2).join(' '), /passed pawn on a5/);
  assert.match(planFor(new Chess().fen(), 'b', 1)[0], /knight on b8/);
});

test('threat arrows point at pieces in danger', () => {
  assert.deepEqual(threatsAgainst('rnbqkbnr/ppp2ppp/8/3pp3/4P1Q1/8/PPPP1PPP/RNB1KBNR b KQkq - 1 3', 'w').slice(0, 1), [{ from: 'c8', to: 'g4' }]);
});

test('bot: always legal, sharper at higher ratings, limiter from 1320', async () => {
  const fen = 'r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5Q2/PPPP1PPP/RNB1K1NR w KQkq - 2 4';
  const legal = new Chess(fen).moves({ verbose: true }).map((m) => m.lan);
  const calls = [];
  const analyse = async (f, opts) => {
    calls.push(opts);
    return { lines: legal.map((lan) => (lan === 'f3f7' ? { mate: 1, cp: null, pv: [lan] } : { cp: 0, mate: null, pv: [lan] })), bestmove: 'f3f7' };
  };
  const rate = async (elo) => {
    let hit = 0;
    for (let i = 0; i < 300; i++) {
      const m = await pickMove(analyse, fen, elo);
      assert.ok(legal.includes(m));
      hit += m === 'f3f7';
    }
    return hit;
  };
  assert.ok((await rate(MIN_ELO)) < (await rate(1300)));
  assert.ok(spreadFor(400) > spreadFor(1000));
  await pickMove(analyse, fen, 1500);
  assert.deepEqual(calls.at(-1).options, { UCI_LimitStrength: true, UCI_Elo: 1500 });
});
