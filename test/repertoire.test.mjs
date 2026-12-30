import '../scripts/node-hooks.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Chess } from 'chess.js';
const { Tree, buildLines, buildSet, cardKey, grade, pickNext, progress, scoreOf, trouble } = await import('../public/js/repertoire.js');
const { INFO, SYSTEMS, guideFor } = await import('../public/js/openinginfo.js');
const { GUIDE } = await import('../public/js/openingguide.js');
const { familyOf, folders } = await import('../public/js/families.js');
const { breakText, goalNow, pawnBreaks, reasonHolds } = await import('../public/js/midgame.js');
const { moveVerdict } = await import('../public/js/openings.js');

const read = (f) => JSON.parse(readFileSync(new URL(`../public/data/${f}`, import.meta.url)));
const tree = new Tree(read('opening-tree.json'));
const names = read('lines.json');
const book = read('openings.json');
const find = (name) => names.find((l) => l[1] === name)?.[2].split(' ');
const play = (sans) => {
  const c = new Chess();
  for (const s of sans) c.move(s); // throws if illegal
  return c;
};

test('the tree is sound: legal moves, sensible numbers', () => {
  assert.ok(tree.raw.length >= Object.keys(book).length);
  let c = new Chess();
  for (let game = 0; game < 200; game++) {
    c = new Chess();
    for (let i = 0; tree.moves(i).length; ) {
      const list = tree.moves(i);
      const m = list[(game * 7 + c.moveNumber() * 3) % list.length];
      c.move(m.san);
      i = m.to;
    }
  }
  assert.ok(Math.abs(tree.node(0).cp) < 70);
  assert.ok(tree.moves(0)[0].san === 'e4' && tree.moves(0)[0].share > 0.3);
  assert.ok(tree.moves(0).reduce((s, m) => s + m.share, 0) <= 1.001);
});

test('every opening with a text is in the list, reached by a natural move order', () => {
  for (const n of INFO.keys()) assert.ok(find(n), n);
  assert.equal(find('Italian Game').join(' '), 'e4 e5 Nf3 Nc6 Bc4');
  assert.equal(find('Sicilian Defense: Najdorf Variation').join(' '), 'e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6');
});

test('lines to learn: one answer for you, every common reply, and all playable', () => {
  for (const [name, color] of [['Italian Game', 'w'], ['Sicilian Defense', 'b'], ['French Defense', 'b'], ["Queen's Gambit", 'w']]) {
    const root = find(name);
    const lines = buildLines(tree, root, color, { max: 30 });
    assert.ok(lines.length >= 10, `${name}: ${lines.length}`);
    const answer = {};
    for (const { sans } of lines) {
      const c = play(sans);
      assert.deepEqual(sans.slice(0, root.length), root);
      assert.notEqual(c.turn(), color, 'ends on your own move');
      const path = tree.walk(sans);
      assert.equal(path.length, sans.length + 1);
      for (let i = root.length; i < sans.length; i++) {
        if ((i % 2 ? 'b' : 'w') !== color) continue;
        assert.equal((answer[path[i]] ||= sans[i]), sans[i], 'the same position always gets the same answer');
        assert.ok(tree.loss(path[i], tree.moves(path[i]).find((m) => m.san === sans[i]), color) <= 70);
      }
    }
    assert.equal(new Set(lines.map((l) => l.sans.join())).size, lines.length);
    assert.ok(lines.every((l, i) => !i || l.reach <= lines[i - 1].reach + 1e-9), 'most likely first');
  }
});

test('a move the player prefers takes over', () => {
  const at = tree.walk(['e4', 'e5']).at(-1);
  const lines = buildLines(tree, ['e4'], 'w', { max: 5, prefs: { [at]: 'Nc3' }, keyOf: (i) => i });
  assert.ok(lines.some((l) => l.sans.slice(0, 3).join() === 'e4,e5,Nc3'));
  assert.ok(!lines.some((l) => l.sans.slice(0, 3).join() === 'e4,e5,Nf3'));
});

test('an unknown line gives nothing to learn', () => assert.deepEqual(buildLines(tree, ['h4', 'a5', 'Rh3', 'Ra6'], 'w'), []));

test('reviews come at growing intervals, and a slip starts over', () => {
  const day = 864e5;
  let c = grade(undefined, true, 0);
  assert.deepEqual([c.level, c.due], [1, day]);
  c = grade(c, true, day);
  assert.deepEqual([c.level, c.due], [2, 4 * day]);
  assert.equal(grade(c, true, 2 * day).due, 4 * day, 'practising early changes nothing');
  c = grade(c, false, 4 * day);
  assert.deepEqual([c.level, c.due, c.slips], [0, 4 * day, 1]);
});

test('what comes next: due first, then something new, and a slip not twice in a row', () => {
  const lines = [['e4'], ['d4'], ['c4']].map((sans) => ({ sans }));
  const cards = {};
  const next = (o) => pickNext(lines, cards, 'w', { now: 100, ...o });
  assert.equal(next().why, 'new');
  const k = (i) => cardKey('w', lines[i].sans);
  cards[k(0)] = grade(undefined, false, 50);
  assert.equal(next({ last: k(0) }).line, lines[1]);
  assert.equal(next({ last: k(1) }).why, 'again');
  cards[k(1)] = { level: 2, due: 90 };
  assert.equal(next().why, 'due');
  for (const i of [0, 1, 2]) cards[k(i)] = { level: 1, due: 1000 };
  assert.equal(next(), null);
  assert.deepEqual(progress(lines, cards, 'w', 100), { total: 3, learned: 3, due: 0, next: 1000 });
});

test('scores are for the right side', () => {
  assert.equal(scoreOf({ n: 100, w: 50, d: 10 }, 'w'), 55);
  assert.equal(scoreOf({ n: 100, w: 50, d: 10 }, 'b'), 45);
  assert.equal(scoreOf({ n: 3, w: 50, d: 10 }, 'b'), null);
});

test('what is wrong with a move', () => {
  const m = play(['e4', 'e5']).move('Qg4');
  assert.match(moveVerdict(m, { cp: 90, mate: null, pv: ['g8f6'] }, 120), /1\.2 pawns.*Nf6/);
  const c = play(['f3', 'e5']);
  assert.match(moveVerdict(c.move('g4'), { cp: null, mate: 1, pv: ['d8h4'] }, 9000), /mate in 1.*Qh4#/);
});

test('every opening with a text has a complete guide', () => {
  for (const n of INFO.keys()) {
    const g = GUIDE[n];
    assert.ok(g, n);
    assert.ok(g.breaks.w.length && g.breaks.b.length && g.next.w && g.next.b && g.weak.length && g.watch.length, n);
    for (const b of [...g.breaks.w, ...g.breaks.b]) assert.ok(b.length === 3 && /^[a-h][1-8]$/.test(b[0]), `${n}: ${b[0]}`);
  }
  assert.equal(guideFor('Sicilian Defense: Najdorf Variation, English Attack'), GUIDE['Sicilian Defense: Najdorf Variation']);
  assert.equal(guideFor('Indian Defense: London System'), GUIDE['London System']);
  assert.equal(guideFor('Grob Opening'), null);
});

test('folders hold every opening once, and the London in one place', () => {
  const list = names.map(([eco, name, m]) => ({ eco, name, sans: m.split(' '), n: 1 }));
  const all = folders(list).flatMap((k) => k.families);
  assert.equal(all.reduce((n, f) => n + f.items.length, 0), names.length);
  assert.equal(new Set(all.map((f) => f.name)).size, all.length);
  assert.equal(all.filter((f) => f.items.some((o) => /London System/.test(o.name))).length, 1);
  for (const f of all) assert.equal(f.items.filter((o) => f.branches.every((b) => !b.items.includes(o))).length + f.branches.reduce((n, b) => n + b.items.length, 0), f.items.length, f.name);
  assert.equal(familyOf("King's Gambit Accepted, Schallopp Defense"), "King's Gambit");
});

test('the London course plays Bf4 against everything', () => {
  const { root, color, system } = SYSTEMS['London System'];
  const lines = buildLines(tree, [root], color, { max: 40, system });
  assert.ok(lines.length >= 30);
  assert.ok(lines.filter((l) => l.sans.includes('Bf4')).length > lines.length * 0.8);
});

test('lines go well past the first few moves', () => {
  for (const n of ['Italian Game', 'Ruy Lopez', 'Caro-Kann Defense', "King's Indian Defense", 'Benoni Defense: Modern Variation', "Queen's Gambit Declined"]) {
    const root = find(n);
    const lines = buildLines(tree, root, INFO.get(n).side, { plies: 36 });
    assert.ok(lines.length >= 15, `${n}: ${lines.length} lines`);
    const plies = lines.map((l) => l.sans.length).sort((x, y) => x - y);
    assert.ok(plies[plies.length >> 1] >= 14 && plies.at(-1) >= 18, `${n}: ${plies}`);
    assert.ok(lines[0].sans.length >= 14, `${n}, main line: ${lines[0].sans.length}`);
  }
});

test('pawn breaks are legal, hit a pawn, and support really supports', () => {
  const fen = play('d4 d5 Bf4 Nf6 e3 e6 Nf3 Bd6 Bg3 O-O'.split(' ')).fen();
  const w = pawnBreaks(fen, 'w');
  assert.ok(w.some((b) => b.san === 'c4' && b.hits.includes('d5')));
  for (const b of w) if (b.support.length) for (const s of b.support) play('d4 d5 Bf4 Nf6 e3 e6 Nf3 Bd6 Bg3 O-O'.split(' ')).move(s);
  const b = pawnBreaks(fen, 'b');
  assert.ok(b.some((x) => x.san === 'c5' && x.hits.includes('d4')));
  assert.match(breakText({ san: 'e4', hits: ['d5'], ready: false, support: ['Nbd2', 'Re1'] }), /Nbd2 or Re1/);
});

test('the goal fits the moment', () => {
  const at = (moves, next) => {
    const c = play(moves.split(' '));
    const prev = c.history({ verbose: true }).at(-1);
    return goalNow(c.fen(), next ? new Chess(c.fen()).move(next) : null, prev);
  };
  assert.match(at('e4 e5 Nf3 Nc6 Bb5 a6', 'Ba4'), /bishop on b5 is under attack/);
  assert.match(at('e4 e5 Nf3 Nc6 d4 exd4', 'Nxd4'), /Take back/);
  assert.match(at('e4 e5 Nf3 Nc6 Bc4 Bc5', 'O-O'), /king/i);
});

test('mistakes listed for an opening are mistakes, with a better move', () => {
  const root = find('Italian Game');
  const lines = buildLines(tree, root, 'w', { max: 40 });
  const t = trouble(tree, lines, root, 'w');
  assert.ok(t.theirs.length);
  for (const x of [...t.mine, ...t.theirs]) {
    assert.ok(x.loss >= 70 && x.san !== x.better);
    play([...x.sans, x.san]);
  }
});

test('a written reason is only given where it is true', () => {
  const holds = (line, why) => {
    const c = new Chess();
    let m;
    for (const san of line.split(' ')) m = c.move(san);
    return reasonHolds(m, why);
  };
  const pin = 'pins the knight that defends e4';
  assert.ok(holds('e4 e6 d4 d5 Nc3 Bb4', pin));
  assert.ok(!holds('e4 e6 d4 d5 exd5 exd5 c4 Nf6 Nc3 Bb4', pin)); // no pawn on e4 any more
  assert.ok(holds('e4 c5 Nf3 Nc6 d4 cxd4 Nxd4 e5', 'hits the d4 knight and gains space'));
  assert.ok(!holds('e4 c5 Nf3 Nc6 Bb5 g6 O-O Bg7 c3 e5', 'hits the d4 knight and gains space'));
  assert.ok(holds('d4 d5 c4 dxc4 e3', 'attacks the c4 pawn')); // through the bishop it frees
});

const listed = names.map(([eco, name, moves]) => ({ eco, name, sans: moves.split(' '), n: tree.node(tree.walk(moves.split(' ')).at(-1)).n }));

test('a whole folder: every opening played gets a line, none inside another', () => {
  const families = folders(listed).flatMap((k) => k.families);
  for (const [name, color] of [['French Defense', 'b'], ['Sicilian Defense', 'b'], ['Italian Game', 'w'], ['London System', 'w']]) {
    const f = families.find((x) => x.name === name);
    const { lines, cover, members } = buildSet(tree, f.items, color, { strict: f.main.sans });
    assert.ok(members.length > 10 && cover <= members.length && cover <= lines.length, name);
    const first = new Set(lines.slice(0, cover).flatMap((l) => tree.walk(l.sans)));
    for (const m of members) assert.ok(first.has(m.at), `${m.name} is in the first round`);
    const text = lines.map((l) => l.sans.join(' ') + ' ');
    text.forEach((t, i) => assert.ok(!text.some((u, j) => i !== j && u.startsWith(t) && j < i), `${t} is in a line before it`));
    for (const l of lines) {
      assert.deepEqual(l.sans.slice(0, l.root.length), l.root);
      if (l.sans.length > l.root.length) assert.notEqual(play(l.sans).turn(), color);
    }
  }
});

test('bundles: known openings that are really played, and lines for each', async () => {
  const { BUNDLES } = await import('../public/js/bundles.js');
  const families = folders(listed).flatMap((k) => k.families);
  assert.equal(new Set(BUNDLES.map((b) => b.id)).size, BUNDLES.length);
  for (const b of BUNDLES) {
    const items = b.members.map((m) => families.find((f) => f.name === m)?.main || listed.find((o) => o.name === m));
    items.forEach((o, i) => assert.ok(o, `${b.id}: ${b.members[i]}`));
    const { lines, members } = buildSet(tree, items, b.color);
    assert.equal(members.length, items.length, `${b.id}: ${items.filter((o) => !members.some((m) => m.name === o.name)).map((o) => o.name)}`);
    assert.ok(lines.length >= 24, `${b.id}: ${lines.length}`);
  }
});
