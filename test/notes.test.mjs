import '../scripts/node-hooks.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
const { toPgn, parseNotes } = await import('../public/js/notes.js');
const { Chess } = await import('../public/js/chessutil.js');

const START = new Chess().fen();
function game(sans, notes, extra = {}, fen = START) {
  const c = new Chess(fen);
  const moves = sans.split(' ').filter(Boolean).map((m) => c.move(m));
  return { headers: { White: 'Ann "A"', Black: 'Bo', Result: '1-0' }, moves, fens: [fen, ...moves.map((m) => m.after)], notes, ...extra };
}
/** Write, read back with chess.js as the app does, and return both. */
function roundTrip(g) {
  const pgn = toPgn(g);
  const c = new Chess();
  c.loadPgn(pgn);
  assert.deepEqual(c.history(), g.moves.map((m) => m.san));
  return { pgn, notes: parseNotes(pgn, c.history({ verbose: true })), chess: c };
}
const plain = (notes) => Object.fromEntries(Object.entries(notes).map(([k, n]) => [k, Object.fromEntries(Object.entries(n).filter(([, v]) => (typeof v === 'string' ? v : Object.keys(v).length)))]));

test('notes, glyphs, drawings, clocks and side lines survive PGN', () => {
  const notes = {
    0: { text: 'Before the game' },
    1: { text: 'Best by test\nsecond line (really) 1. d4 $2', nag: '!', squares: { e4: 'green' }, arrows: { d1h5: 'red', f1c4: 'blue' }, lines: [{ moves: ['c7c5', 'g1f3'] }, { moves: ['e7e6'], text: 'French' }] },
    2: { lines: [{ moves: ['f2f4', 'e5f4'] }] },
    4: { nag: '?!', text: 'last', lines: [{ moves: ['f1b5', 'a7a6'] }] },
  };
  const { pgn, notes: back } = roundTrip(game('e4 e5 Nf3 Nc6', notes, { clocks: [60, 59.5, 58, 57] }));
  assert.deepEqual(plain(back), notes);
  assert.match(pgn, /\(1\.\.\. c5 2\. Nf3\)/);
  assert.match(pgn, /\[%clk 0:00:59\.5\]/);
});

test('games from a set-up position, Black to move', () => {
  const fen = '4k3/4p3/8/8/8/8/4P3/4K3 b - - 0 30';
  const { pgn, notes, chess } = roundTrip(game('e5 e4 Ke7', { 1: { lines: [{ moves: ['e1d2'] }] }, 3: { text: 'x' } }, {}, fen));
  assert.match(pgn, /30\.\.\. e5 31\. e4 \(31\. Kd2\) 31\.\.\. Ke7/);
  assert.deepEqual(notes[1].lines, [{ moves: ['e1d2'] }]);
  assert.equal(chess.getHeaders().FEN, fen);
});

test('other sites: suffixes, nested lines, clock-only comments', () => {
  const pgn = '[White "a (b) {c}"]\n\n1. e4! {[%clk 0:01:00]} e5?? (1... c5 {Sicilian} (1... e6 2. d4) 2. Nf3) 2. Nf3 *';
  const c = new Chess();
  c.loadPgn('1. e4 e5 2. Nf3');
  assert.deepEqual(plain(parseNotes(pgn, c.history({ verbose: true }))), { 1: { nag: '!', lines: [{ moves: ['c7c5', 'g1f3'], text: 'Sicilian' }] }, 2: { nag: '??' } });
});
