import '../scripts/node-hooks.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const { THEMES, newRating, choose, isRight, whyNot } = await import('../public/js/puzzles.js');
const { Chess } = await import('../public/js/chessutil.js');
const { themes, puzzles } = JSON.parse(readFileSync(new URL('../public/data/puzzles.json', import.meta.url)));

test('every theme on offer has enough puzzles', () => {
  for (const t of Object.values(THEMES).flatMap(Object.keys)) {
    const i = themes.indexOf(t);
    assert.ok(puzzles.filter((p) => p[4].includes(i)).length >= 70, t);
  }
});

test('puzzles end on the player’s move, and mates are mates', () => {
  const mate = themes.indexOf('mateIn2');
  for (const [id, fen, moves, , tags] of puzzles) {
    const list = moves.split(' ');
    assert.equal(list.length % 2, 0, id);
    if (!tags.includes(mate)) continue;
    const c = new Chess(fen);
    list.forEach((u) => c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] }));
    assert.ok(c.isCheckmate(), id);
  }
});

test('rating, choice and answers', () => {
  assert.ok(newRating(1000, 1000, true, 50) > 1000);
  assert.ok(newRating(1000, 1000, false, 50) < 1000);
  assert.ok(newRating(1000, 1600, true, 50) - 1000 > newRating(1000, 700, true, 50) - 1000);
  const list = puzzles.map((p) => ({ id: p[0], rating: p[3] }));
  const p = choose(list, 1500, {});
  assert.ok(Math.abs(p.rating - 1500) < 50);
  assert.equal(choose([p], 1500, { [p.id]: 0 }), null);
  const mates = new Chess('6k1/5ppp/8/8/8/8/8/RR4K1 w - - 0 1').moves({ verbose: true }).filter((m) => isRight(m, 'a1a8'));
  assert.deepEqual(mates.map((m) => m.lan).sort(), ['a1a8', 'b1b8']);
});

test('a wrong move is explained without move numbers or the answer', () => {
  const m = new Chess('4k3/8/8/8/8/8/4PPPP/R3K3 w - - 0 13').move('h3');
  const text = whyNot(m, { cp: 20, mate: null, pv: ['e8d7', 'a1d1'] });
  assert.equal(text, 'Black can answer Kd7, which leaves the game about even. There is something much stronger.');
});
