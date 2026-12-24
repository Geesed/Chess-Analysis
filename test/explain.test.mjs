import '../scripts/node-hooks.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
const { facts, moveIdeas, planFor } = await import('../public/js/position.js');
const { explainMove, hintFor, lastingChanges, moveDetails, positionOverview } = await import('../public/js/explain.js');
const { evaluateMove, threatsAgainst } = await import('../public/js/analyzer.js');
const { pickMove, spreadFor, MIN_ELO } = await import('../public/js/bot.js');
const { Chess, settledOutcome } = await import('../public/js/chessutil.js');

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

test('what a line leads to is true in the position it shows, and lasts', () => {
  // 11. h3 in a London against the Dutch: these lines used to produce claims about pieces that weren't there
  const fen = 'rnbq1rk1/p2p2pp/1p2pb2/2p2p2/2PP1P2/1N1B1N2/PP3PPP/R2Q1RK1 w - - 0 11';
  const best = 'd4c5 f6b2 a1b1 b2c3 b3d4 b8a6 c5b6 a7b6 d4b5 c3b4 f3e5 b4e7 d1f3 a8b8'.split(' ');
  const replies = [
    'a7a5 a2a4 b8c6 d3e2 c6b4 d1d2 d8c7 a1d1 f8e8 d4c5 b6c5 f3e5 f6e7 e2f3',
    'd8c7 d1d2 a7a5 a1d1 a5a4 b3c1 c5d4 c1e2 b8c6',
  ];
  for (const r of replies) {
    const pv = r.split(' ');
    const after = new Chess(fen).move('h3').after;
    const { diffs, plies } = lastingChanges(fen, after, pv, best, 'w');
    const c = new Chess(after);
    pv.slice(0, plies).forEach((u) => c.move({ from: u.slice(0, 2), to: u.slice(2, 4) }));
    const there = facts(c.fen());
    for (const d of diffs) assert.equal(there.some((f) => f.type === d.type && f.owner === d.owner && f.sq === d.sq), d.appeared, d.text);
    const text = explain(fen, 'h3', [{ cp: 8, pv: best, depth: 16 }], [{ cp: 98, pv, depth: 16 }], { pov: 'w' }).points.join(' ');
    assert.match(text, /slightly worse/);
    assert.doesNotMatch(text, /for free|sheltering|miss out/);
  }
});

test('material: only what is still won or lost at the end of the line counts', () => {
  const fen = 'rnbq1rk1/p2p2pp/1p2pb2/2p2p2/2PP1P2/1N1B1N2/PP3PPP/R2Q1RK1 w - - 0 11';
  // dxc5 takes a pawn, but Bxb2 takes one back
  assert.equal(settledOutcome(fen, 'd4c5 f6b2 a1b1 b2c3 f1e1 b8a6'.split(' '), 'w').delta, 0);
  // a line that stops in the middle of an exchange says nothing
  assert.equal(settledOutcome(fen, ['d4c5', 'b6c5'], 'w').settled, false);
});

test('details: better moves are marked as spoilers; the overview covers both sides', () => {
  const fen = 'rnbqkbnr/ppp2ppp/8/3pp3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 3';
  const move = new Chess(fen).move('Qg4');
  const rec = evaluateMove({ fenBefore: fen, move, resBefore: { lines: [{ cp: 40, pv: ['e4d5', 'd8d5'] }, { cp: 10, pv: ['b1c3', 'd5d4'] }] }, resAfter: { lines: [{ cp: 900, pv: ['c8g4', 'f2f3'] }] } });
  const rows = moveDetails({ fenBefore: fen, move, rec });
  assert.doesNotMatch(JSON.stringify(rows.filter((r) => !r.spoiler)), /exd5|e4d5|Nc3/);
  assert.equal(rows.filter((r) => r.spoiler).length, 2);
  const o = positionOverview('4k3/8/8/8/8/8/5PPP/R5K1 b - - 0 30', 'b');
  assert.match(o[0].text, /White is ahead by a rook and three pawns/);
  assert.deepEqual(o.map((r) => r.label), ['Material', 'You', 'White']);
});
