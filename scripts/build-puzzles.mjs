// Builds public/data/puzzles.json from the lichess puzzle database (CC0): https://database.lichess.org/#puzzles
// The full file has millions of puzzles in no particular order, so reading the first part of it is a fair sample.
// Usage: node scripts/build-puzzles.mjs [puzzles=10000] [megabytes to download=60]
import { Readable, pipeline } from 'node:stream';
import { createInterface } from 'node:readline';
import { createZstdDecompress } from 'node:zlib';
import { writeFileSync } from 'node:fs';
import { Chess } from 'chess.js';

const SIZE = +(process.argv[2] || 10000);
const MB = +(process.argv[3] || 60);
const MIN_PER_THEME = 100;
const SKIP = new Set(['short', 'long', 'veryLong', 'oneMove', 'master', 'masterVsMaster', 'superGM', 'mate', 'advantage', 'crushing', 'equality', 'middlegame']);

const res = await fetch('https://database.lichess.org/lichess_db_puzzle.csv.zst');
if (!res.ok) throw new Error(`Download failed: ${res.status}`);
let got = 0;
async function* part() {
  for await (const chunk of res.body) {
    yield chunk;
    if ((got += chunk.length) > MB * 1e6) return;
  }
}
const unzip = createZstdDecompress();
pipeline(Readable.from(part()), unzip, () => {}); // stopping early ends in an "unexpected end" error, as intended
unzip.on('error', () => {});

const pool = [];
let read = 0;
try {
  for await (const line of createInterface({ input: unzip })) {
    const [id, fen, moves, rating, dev, popularity, plays, themes, url] = line.split(',');
    if (!url || id === 'PuzzleId') continue;
    read++;
    // well tested and well liked
    if (+dev > 90 || +popularity < 90 || +plays < 1000) continue;
    pool.push({ id, fen, moves, rating: +rating, themes: themes.split(' ').filter((t) => !SKIP.has(t)), game: url.replace(/^https:\/\/lichess\.org\//, '') });
  }
} catch (e) {
  if (!/end of file|incomplete|ended prematurely|unexpected end/i.test(e.message)) throw e;
}

// Even spread over the ratings, then top up themes that are too rare to practise
const buckets = new Map();
for (const p of pool) {
  const k = Math.max(4, Math.min(27, Math.floor(p.rating / 100)));
  if (!buckets.has(k)) buckets.set(k, []);
  buckets.get(k).push(p);
}
const chosen = new Set();
for (let i = 0; chosen.size < SIZE && i < pool.length; i++) for (const b of buckets.values()) if (b[i] && chosen.size < SIZE) chosen.add(b[i]);
const count = {};
for (const p of chosen) for (const t of p.themes) count[t] = (count[t] || 0) + 1;
for (const p of pool) {
  if (chosen.has(p) || !p.themes.some((t) => (count[t] || 0) < MIN_PER_THEME)) continue;
  chosen.add(p);
  for (const t of p.themes) count[t] = (count[t] || 0) + 1;
}

const themes = Object.keys(count).sort();
const out = [];
for (const p of [...chosen].sort((a, b) => a.rating - b.rating)) {
  const c = new Chess(p.fen);
  for (const u of p.moves.split(' ')) c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] }); // throws if anything is wrong
  out.push([p.id, p.fen, p.moves, p.rating, p.themes.map((t) => themes.indexOf(t)), p.game]);
}
writeFileSync('public/data/puzzles.json', JSON.stringify({ themes, puzzles: out }));
console.log(`Read ${read}, ${pool.length} good ones, kept ${out.length} (rated ${out[0][3]} to ${out.at(-1)[3]}).`);
console.log(Object.entries(count).sort((a, b) => b[1] - a[1]).map(([t, n]) => `${t} ${n}`).join(', '));
process.exit(0);
