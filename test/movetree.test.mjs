import '../scripts/node-hooks.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
const { MoveTree } = await import('../public/js/movetree.js');
const { toPgn, parseNotes } = await import('../public/js/notes.js');
const { Chess } = await import('../public/js/chessutil.js');

const START = new Chess().fen();
/** Play moves (san) after a node; returns the last node. */
function play(tree, from, sans) {
  let n = from;
  for (const s of sans.split(' ')) n = tree.add(n, new Chess(n.fen).move(s));
  return n;
}
const sans = (nodes) => nodes.filter((n) => n.move).map((n) => n.move.san).join(' ');

test('lines branch, and the same move is not added twice', () => {
  const t = new MoveTree(START);
  const c4 = play(t, t.root, 'e4 e5 Nf3 Nc6 Bc4');
  const nc6 = c4.parent;
  play(t, nc6, 'Bb5 a6');
  play(t, t.root, 'e4 c5');
  assert.equal(t.root.kids.length, 1);
  assert.equal(nc6.kids.length, 2);
  assert.equal(sans(t.main()), 'e4 e5 Nf3 Nc6 Bc4');
  assert.deepEqual(t.sideLines().map((l) => [l.base, l.moves.join(' ')]), [[1, 'c7c5'], [4, 'f1b5 a7a6']]);
});

test('going to a move shows its line, and stepping back remembers it', () => {
  const t = new MoveTree(START);
  const c4 = play(t, t.root, 'e4 e5 Nf3 Nc6 Bc4');
  const a6 = play(t, c4.parent, 'Bb5 a6');
  assert.equal(t.go(a6.parent), 5);
  assert.equal(sans(t.path), 'e4 e5 Nf3 Nc6 Bb5 a6');
  assert.equal(t.go(t.root), 0);
  assert.equal(sans(t.path), 'e4 e5 Nf3 Nc6 Bb5 a6');
  assert.ok(!t.isMain(a6) && t.isMain(c4));
  t.promote(a6);
  assert.ok(t.isMain(a6) && !t.isMain(c4));
});

test('deleting a move leaves the rest', () => {
  const t = new MoveTree(START);
  const c4 = play(t, t.root, 'e4 e5 Nf3 Nc6 Bc4');
  const b5 = play(t, c4.parent, 'Bb5');
  t.go(b5);
  assert.equal(t.go(t.remove(b5)), 4);
  assert.equal(sans(t.path), 'e4 e5 Nf3 Nc6 Bc4');
});

test('kept and read back, with notes and the place in it', () => {
  const t = new MoveTree(START);
  const c4 = play(t, t.root, 'e4 e5 Nf3 Nc6 Bc4');
  const a6 = play(t, c4.parent, 'Bb5 a6');
  a6.note = { text: 'Morphy' };
  const { tree, at } = MoveTree.fromJSON(JSON.parse(JSON.stringify(t.toJSON(a6))));
  assert.equal(at.move.san, 'a6');
  assert.equal(at.note.text, 'Morphy');
  assert.deepEqual(tree.sideLines(), t.sideLines());
  assert.throws(() => MoveTree.fromJSON({ fen: START, tree: { k: [{ m: 'e2e5' }] } }));
});

test('as PGN, every side line comes back, also those off the last position', () => {
  const t = new MoveTree(START);
  const c4 = play(t, t.root, 'e4 e5 Nf3 Nc6 Bc4');
  play(t, c4.parent, 'Bb5 a6 Ba4');
  play(t, c4.parent.kids[1], 'Nf6');
  play(t, t.root, 'd4');
  const main = t.main();
  const notes = {};
  for (const l of t.sideLines()) (notes[l.base] ||= { lines: [] }).lines.push({ moves: l.moves });
  const pgn = toPgn({ moves: main.slice(1).map((n) => n.move), fens: main.map((n) => n.fen), notes });
  const c = new Chess();
  c.loadPgn(pgn);
  const back = parseNotes(pgn, c.history({ verbose: true }));
  assert.deepEqual(back[0].lines.map((l) => l.moves.join(' ')), ['d2d4']);
  assert.deepEqual(back[4].lines.map((l) => l.moves.join(' ')), ['f1b5 a7a6 b5a4', 'f1b5 g8f6']);
});
