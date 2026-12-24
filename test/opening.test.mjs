import '../scripts/node-hooks.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Chess } from 'chess.js';
const { bookAt, bookLength, openingName } = await import('../public/js/opening.js');

const book = JSON.parse(readFileSync(new URL('../public/data/openings.json', import.meta.url)));
const fens = (moves) => {
  const c = new Chess();
  return [c.fen(), ...moves.split(' ').map((m) => (c.move(m), c.fen()))];
};

test('London set-up against the Dutch stays in book', () => {
  const f = fens('d4 f5 Bf4 e6 e3 Bd6');
  for (let k = 1; k <= 5; k++) assert.ok(bookAt(book, f, k), `ply ${k}`);
  assert.equal(bookAt(book, f, 5).bySetup, true);
  assert.match(openingName(book, f), /Dutch/);
});

test('nonsense leaves the book and cannot come back', () => {
  const f = fens('d4 f5 Kd2 e6 Ke1 Bd6');
  assert.equal(bookAt(book, f, 3), null);
  assert.ok(bookLength(book, f) <= 2);
});
