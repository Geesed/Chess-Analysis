// Builds public/data/lines.json, the list of named openings: [[eco, name, "e4 e5 Nf3"], ...]
// Each is reached by the shortest way there, and of several equally short ones by the one people play most.
// It needs public/data/openings.json and public/data/opening-tree.json.
// Usage: node scripts/build-lines.mjs
import { Chess } from 'chess.js';
import { readFileSync, writeFileSync } from 'node:fs';

const epd = (fen) => fen.split(' ').slice(0, 4).join(' ');
const book = JSON.parse(readFileSync('public/data/openings.json'));
const { positions } = JSON.parse(readFileSync('public/data/opening-tree.json'));

// position number -> its best way there; odds: how often games go that way (smoothed, for moves nobody played)
const seen = new Set([0]);
const lines = new Map(); // name -> [eco, name, moves]
let reached = 0;
let layer = new Map([[0, { fen: new Chess().fen(), moves: [], odds: 0 }]]);
while (layer.size) {
  const next = new Map();
  for (const [i, { fen, moves, odds }] of layer) {
    const t = positions[i][6] ? positions[i][6].split(' ') : [];
    for (let k = 0; k < t.length; k += 4) {
      const to = +t[k + 1];
      const o = odds + Math.log((+t[k + 2] + +t[k + 3] + 0.1) / (positions[i][1] + positions[i][2] + 1));
      if (seen.has(to) || (next.has(to) && next.get(to).odds >= o)) continue;
      const c = new Chess(fen);
      c.move(t[k]);
      if (book[epd(c.fen())]) next.set(to, { fen: c.fen(), moves: [...moves, t[k]], odds: o });
    }
  }
  const named = new Map();
  for (const [i, x] of next) {
    seen.add(i);
    reached++;
    const [eco, name, exact] = book[epd(x.fen)];
    if (exact && !lines.has(name) && !(named.has(name) && named.get(name).odds >= x.odds)) named.set(name, { eco, ...x });
  }
  for (const [name, { eco, moves }] of named) lines.set(name, [eco, name, moves.join(' ')]);
  layer = next;
}
const out = [...lines.values()].sort((a, b) => a[1].localeCompare(b[1]));
writeFileSync('public/data/lines.json', JSON.stringify(out));
console.log(`Wrote ${out.length} openings; reached ${reached} of ${Object.keys(book).length} book positions.`);
