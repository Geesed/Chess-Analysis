// Builds public/data/opening-tree.json: which moves people play in the opening, how they score,
// and what Stockfish makes of each position. Two sets of games are counted apart:
//   club:   the first part of a month of rated games from https://database.lichess.org (CC0), both players 1600+.
//           They say what you will meet.
//   strong: months of the Lichess Elite Database, https://database.nikonoel.fr (2500+ against 2300+, no bullet).
//           They say what is worth playing, and stay in theory for longer.
//   Names:  public/data/openings.json, so every named line is in the tree even if nobody plays it
// Usage: node scripts/build-opening-tree.mjs [club=2026-11] [megabytes=300] [strong=2025-09,2025-10,2025-11] [depth=16]
// Needs unzip, and Node 22.15+. Downloads, counts and evaluations are kept in node_modules/.cache/openings,
// so an interrupted run carries on where it stopped.
import { pipeline } from 'node:stream';
import { createInterface } from 'node:readline';
import { createZstdDecompress } from 'node:zlib';
import { spawn } from 'node:child_process';
import { appendFileSync, createReadStream, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { cpus } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Chess } from 'chess.js';

const [, , month = '2026-11', mb = '300', strongMonths = '2025-09,2025-10,2025-11', depthArg = '16'] = process.argv;
const dir = 'node_modules/.cache/openings';
mkdirSync(dir, { recursive: true });
const MIN_RATING = 1600; // club games, both players
const PLIES = 36;
const KEEP_CLUB = 40; // games a position needs to be in the tree when it has no name...
const KEEP_STRONG = 24; // ...or this many strong ones
const epd = (fen) => fen.split(' ').slice(0, 4).join(' ');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ------------------------------------------------------------------ downloads
/** The first `want` bytes of a file (all of it by default). Long connections tend to drop, so carry on from what is on disk. */
async function download(url, name, want) {
  const file = path.join(dir, name);
  const size = () => (existsSync(file) ? statSync(file).size : 0);
  want ||= +(await fetch(url, { method: 'HEAD', redirect: 'error' })).headers.get('content-length');
  if (!want) throw new Error(`No size for ${url}`);
  for (let failed = 0; size() < want; ) {
    const from = size();
    try {
      const res = await fetch(url, { headers: { Range: `bytes=${from}-${Math.min(from + 25e6, want) - 1}` }, signal: AbortSignal.timeout(3e5) }); // it can also hang
      if (res.status !== 206) throw new Error(`Download failed: ${res.status}`);
      for await (const chunk of res.body) appendFileSync(file, chunk);
      failed = 0;
      console.log(`${name}: ${(size() / 1e6).toFixed(0)} of ${(want / 1e6).toFixed(0)} MB`);
    } catch (e) {
      if (size() > from) failed = 0;
      if (++failed > 100) throw e;
      console.log(`${name}: ${e.message}; trying again`);
      await sleep(Math.min(20000, 3000 * failed));
    }
  }
  return file;
}

// ------------------------------------------------------------------ count the moves
// Games are counted by their move text, which is quick; positions are worked out afterwards for what is common.
// node: [games, white wins, draws, Map(san -> node)]
const blank = () => [0, 0, 0, new Map()];
const prune = (n, ply, min) => {
  for (const [san, c] of n[3]) {
    if (ply > 5 && c[0] < min) n[3].delete(san);
    else prune(c, ply + 1, min);
  }
};
async function count(root, input, wanted) {
  let h = {};
  let text = '';
  const game = () => {
    const white = h.Result === '1-0' ? 1 : 0;
    const draw = h.Result === '1/2-1/2' ? 1 : 0;
    if ((!white && !draw && h.Result !== '0-1') || h.FEN || !wanted(h)) return;
    // no more than the opening is needed, and the clock times make the text long
    const sans = text.slice(0, 2600).replace(/\{[^}]*(\}|$)/g, '').replace(/\d+\.+/g, ' ').split(/\s+/).filter((t) => t && !/^(1-0|0-1|1\/2-1\/2|\*)$/.test(t)).map((t) => t.replace(/[?!]+$/, ''));
    if (sans.length < 10) return;
    if (text.length > 2600) sans.pop(); // may be cut in half
    let n = root;
    for (let i = 0; ; i++) {
      n[0]++;
      n[1] += white;
      n[2] += draw;
      if (i >= PLIES || i >= sans.length) break;
      let c = n[3].get(sans[i]);
      if (!c) n[3].set(sans[i], (c = blank()));
      n = c;
    }
    if (root[0] % 150000 === 0) {
      prune(root, 1, 2);
      console.log(`${root[0]} games counted`);
    }
  };
  try {
    for await (const line of createInterface({ input })) {
      if (line[0] === '[') {
        if (text) {
          game();
          h = {};
          text = '';
        }
        const m = /^\[(\w+) "(.*)"\]/.exec(line);
        if (m) h[m[1]] = m[2];
      } else if (line) text += (text ? ' ' : '') + line;
    }
    if (text) game();
  } catch (e) {
    if (!/end of file|incomplete|ended prematurely|unexpected end/i.test(e.message)) throw e;
  }
}

/** [games, white wins, draws, [san, node, san, node ...]] */
async function counted(name, fill) {
  const file = path.join(dir, `counts-${name}.json`);
  if (!existsSync(file)) {
    const root = blank();
    await fill(root);
    prune(root, 1, 2); // no more than that: one position is often reached by many move orders, each of them rare
    const plain = (n) => [n[0], n[1], n[2], Object.fromEntries([...n[3]].map(([s, c]) => [s, plain(c)]))];
    writeFileSync(file, JSON.stringify(plain(root)));
    console.log(`${name}: ${root[0]} games`);
  }
  return JSON.parse(readFileSync(file, 'utf8'));
}
const clubFile = download(`https://database.lichess.org/standard/lichess_db_standard_rated_${month}.pgn.zst`, `club-${month}.pgn.zst`, +mb * 1e6);
const strongFiles = (async () => {
  const out = [];
  for (const m of strongMonths.split(',')) out.push(await download(`https://database.nikonoel.fr/lichess_elite_${m}.zip`, `strong-${m}.zip`));
  return out;
})();
await Promise.all([clubFile, strongFiles]);
const club = await counted(`club-${month}-${mb}`, async (root) => {
  const unzip = createZstdDecompress();
  pipeline(createReadStream(await clubFile, { end: +mb * 1e6 - 1 }), unzip, () => {}); // stopping early ends in an "unexpected end" error, as intended
  unzip.on('error', () => {});
  await count(root, unzip, (h) => +h.WhiteElo >= MIN_RATING && +h.BlackElo >= MIN_RATING && !/bullet/i.test(h.Event) && h.WhiteTitle !== 'BOT' && h.BlackTitle !== 'BOT');
});
const strong = await counted(`strong-${strongMonths}`, async (root) => {
  for (const f of await strongFiles) await count(root, spawn('unzip', ['-p', f], { stdio: ['ignore', 'pipe', 'inherit'] }).stdout, (h) => h.WhiteTitle !== 'BOT' && h.BlackTitle !== 'BOT');
});
if (process.env.COUNT_ONLY) process.exit(0);

// ------------------------------------------------------------------ positions
const book = JSON.parse(readFileSync('public/data/openings.json', 'utf8'));
const played = new Map(); // "epd san" -> [club, strong]; a position can be reached by other moves too, so its own count won't do
const nodes = new Map(); // epd -> { n: [club, strong], w, d }
function gather(tree, which) {
  const chess = new Chess();
  (function walk(c) {
    const k = epd(chess.fen());
    if (!nodes.has(k)) nodes.set(k, { n: [0, 0], w: 0, d: 0 });
    const x = nodes.get(k);
    x.n[which] += c[0];
    x.w += c[1];
    x.d += c[2];
    for (const [san, kid] of Object.entries(c[3])) {
      chess.move(san);
      const e = `${k} ${san}`;
      if (!played.has(e)) played.set(e, [0, 0]);
      played.get(e)[which] += kid[0];
      walk(kid);
      chess.undo();
    }
  })(tree);
}
let t0 = Date.now();
gather(club, 0);
gather(strong, 1);
console.log(`${nodes.size} positions seen (${((Date.now() - t0) / 1000).toFixed(0)}s)`);
for (const [k, x] of nodes) if (x.n[0] < KEEP_CLUB && x.n[1] < KEEP_STRONG && !book[k]) nodes.delete(k);

// keep what can be reached, breadth first, so that a position's number tells its distance from the start
const start = new Chess().fen();
const order = [epd(start)];
const index = new Map([[order[0], 0]]);
const fens = [start];
const edges = [];
for (let i = 0; i < order.length; i++) {
  edges[i] = [];
  for (const m of new Chess(fens[i]).moves({ verbose: true })) {
    const k = epd(m.after);
    if (!nodes.has(k) && !book[k]) continue;
    if (!index.has(k)) {
      index.set(k, order.length);
      order.push(k);
      fens.push(m.after);
    }
    edges[i].push([m.san, index.get(k), ...(played.get(`${order[i]} ${m.san}`) || [0, 0])]);
  }
}
console.log(`${order.length} positions, ${order.filter((k) => book[k]).length} of them named theory (${Object.keys(book).length} in the book)`);

// ------------------------------------------------------------------ evaluations
const DEPTH = +depthArg;
const evalFile = path.join(dir, `evals-${DEPTH}.jsonl`);
const evals = new Map(existsSync(evalFile) ? readFileSync(evalFile, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
const js = fileURLToPath(new URL('../node_modules/stockfish/src/stockfish-17.1-single-a496a04.js', import.meta.url));

function engine() {
  const p = spawn(process.execPath, [js], { stdio: ['pipe', 'pipe', 'ignore'] });
  let on = () => {};
  createInterface({ input: p.stdout }).on('line', (l) => on(l));
  p.stdin.write('uci\nsetoption name Hash value 64\n');
  return {
    quit: () => p.kill(),
    /** [centipawns for White, best move]; a mate counts as 10000 minus the distance */
    eval: (fen) =>
      new Promise((resolve) => {
        const t = fen.split(' ')[1] === 'w' ? 1 : -1;
        let last = null;
        on = (l) => {
          const m = / score (cp|mate) (-?\d+)/.exec(l);
          if (m && !/bound/.test(l)) last = [t * (m[1] === 'cp' ? +m[2] : (m[2] > 0 ? 10000 : -10000) - m[2]), / pv (\S+)/.exec(l)?.[1]];
          else if (l.startsWith('bestmove')) resolve(last);
        };
        p.stdin.write(`position fen ${fen}\ngo depth ${DEPTH}\n`);
      }),
  };
}
const todo = order.map((k, i) => [k, fens[i]]).filter(([k]) => !evals.has(k));
let done = 0;
t0 = Date.now();
await Promise.all(
  Array.from({ length: Math.max(1, cpus().length - 2) }, async () => {
    const e = engine();
    for (let job; (job = todo.shift()); ) {
      const v = (await e.eval(job[1])) || [new Chess(job[1]).isCheckmate() ? (job[1].split(' ')[1] === 'w' ? -10000 : 10000) : 0];
      evals.set(job[0], v);
      appendFileSync(evalFile, JSON.stringify([job[0], v]) + '\n');
      if (++done % 1000 === 0) console.log(`${done} evaluated, ${todo.length} to go, ${((Date.now() - t0) / 1000).toFixed(0)}s`);
    }
    e.quit();
  })
);

// ------------------------------------------------------------------ write
// positions: [centipawns for White, club games, strong games, % White wins, % draws, engine's move,
//             "e4 1 9000 800 d4 2 7000 900 ..." (move, position number, club games, strong games)]
const positions = order.map((k, i) => {
  const x = nodes.get(k) || { n: [0, 0], w: 0, d: 0 };
  const [cp, best] = evals.get(k);
  const pct = (v) => (x.n[0] + x.n[1] ? Math.round((100 * v) / (x.n[0] + x.n[1])) : 0);
  return [cp, x.n[0], x.n[1], pct(x.w), pct(x.d), best || '', edges[i].sort((a, b) => b[2] - a[2] || b[3] - a[3]).flat().join(' ')];
});
writeFileSync('public/data/opening-tree.json', JSON.stringify({ source: `lichess.org, ${month}`, rating: MIN_RATING, games: club[0], strong: strong[0], depth: DEPTH, positions }));
console.log(`Wrote ${positions.length} positions from ${club[0]} club games and ${strong[0]} strong ones.`);
process.exit(0);
