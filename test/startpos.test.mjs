import '../scripts/node-hooks.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const { Chess } = await import('../public/js/chessutil.js');
const { startFen, problemWith, buildFen, readPieces } = await import('../public/js/startpos.js');
const START = new Chess().fen();

test('the editor reads and writes positions', () => {
  assert.equal(buildFen(readPieces(START), 'w', 'KQkq'), START);
  const moved = { ...readPieces(START), e2: undefined, h1: undefined };
  assert.equal(buildFen(moved, 'b', 'KQkq'), 'rnbqkbnr/pppppppp/8/8/8/8/PPPP1PPP/RNBQKBN1 b Qkq - 0 1');
});

test('positions nobody can play from are refused', () => {
  assert.equal(problemWith(START), '');
  assert.match(problemWith('8/8/8/8/8/8/8/4K3 w - - 0 1'), /one king/);
  assert.match(problemWith('P3k3/8/8/8/8/8/8/4K3 w - - 0 1'), /Pawns/);
  assert.match(problemWith('4k3/8/8/8/8/8/4R3/4K3 w - - 0 1'), /Black is in check/);
  assert.match(problemWith('4k3/8/8/8/8/8/8/4K3 w - - 0 1'), /already over/);
  assert.match(problemWith('7k/6Q1/6K1/8/8/8/8/8 b - - 0 1'), /already over/);
});

test('every opening offered can be played out and played on from', () => {
  const lines = JSON.parse(readFileSync(new URL('../public/data/lines.json', import.meta.url)));
  assert.ok(lines.length > 3000);
  for (const [, name, sans] of lines) {
    const c = new Chess();
    const moves = sans.split(' ').map((s) => c.move(s).lan);
    assert.equal(startFen({ fen: START, moves }), c.fen());
    if (!c.isCheckmate()) assert.ok(c.moves().length, name);
  }
});
