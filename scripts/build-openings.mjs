// Builds public/data/openings.json from the lichess chess-openings database (CC0).
// Every position reached along a named opening line counts as "book".
// Usage: node scripts/build-openings.mjs
import { Chess } from 'chess.js';
import { writeFileSync, mkdirSync } from 'node:fs';

const BASE = 'https://raw.githubusercontent.com/lichess-org/chess-openings/master/';
const epd = (fen) => fen.split(' ').slice(0, 4).join(' ');

const named = new Map(); // epd -> [eco, name] for exact named positions
const passed = new Map(); // epd -> [eco, name, depth] for positions along a line

for (const f of ['a', 'b', 'c', 'd', 'e']) {
  const res = await fetch(BASE + f + '.tsv');
  if (!res.ok) throw new Error(`Failed to download ${f}.tsv: ${res.status}`);
  const rows = (await res.text()).trim().split('\n').slice(1);
  for (const row of rows) {
    const [eco, name, pgn] = row.split('\t');
    const c = new Chess();
    c.loadPgn(pgn);
    const fens = c.history({ verbose: true }).map((m) => m.after);
    named.set(epd(fens[fens.length - 1]), [eco, name]);
    fens.forEach((fen, i) => {
      const k = epd(fen);
      const prev = passed.get(k);
      // for an unnamed intermediate position, use the shortest line through it (most general name)
      if (!prev || fens.length < prev[2]) passed.set(k, [eco, name, fens.length]);
    });
  }
}

const out = {};
for (const [k, v] of passed) out[k] = named.has(k) ? [...named.get(k), 1] : [v[0], v[1]];
mkdirSync('public/data', { recursive: true });
writeFileSync('public/data/openings.json', JSON.stringify(out));
console.log(`Wrote ${Object.keys(out).length} book positions (${named.size} named).`);
