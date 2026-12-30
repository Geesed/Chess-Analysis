// Makes the training data for the Elo estimate: evaluated lichess games, as the numbers public/js/rating.js
// works out about each position. Then scripts/train-rating.py turns them into public/data/rating-model.json.
// Usage: node scripts/build-rating.mjs [part=0] [parts=1]   run several parts side by side to go faster
// Reads the games scripts/build-opening-tree.mjs has downloaded (the first 300 MB of a month from
// https://database.lichess.org, CC0); about one game in twelve comes with the site's own evaluations.
import './node-hooks.mjs';
import { createReadStream, writeFileSync, mkdirSync, readdirSync } from 'node:fs';
import { createZstdDecompress } from 'node:zlib';
import { createInterface } from 'node:readline';
import { Chess } from 'chess.js';
const { positionRows, FEATURES } = await import('../public/js/rating.js');

const [part, parts] = [+(process.argv[2] ?? 0), +(process.argv[3] ?? 1)];
const cache = 'node_modules/.cache';
const source = readdirSync(`${cache}/openings`).find((f) => /^club-.*\.pgn\.zst$/.test(f));
mkdirSync(`${cache}/rating`, { recursive: true });

const width = FEATURES.length + 1; // what the move gave away, then the position
const about = []; // one per player and game: [game, colour, rating, rating change, player, base, increment, moves]
const data = [];
let seen = 0;

function add(h, text) {
  const time = (h.TimeControl || '').match(/^(\d+)\+(\d+)$/);
  if (!time || +time[1] + 40 * +time[2] < 180) return; // no bullet
  if (h.WhiteTitle === 'BOT' || h.BlackTitle === 'BOT' || /Abandon|Rules/.test(h.Termination)) return;
  const sans = [];
  const found = [];
  for (const [, san, comment] of text.matchAll(/([a-hKQRBNO][^\s?!{]*)[?!]*\s*\{([^}]*)\}/g)) {
    sans.push(san);
    const e = comment.match(/%eval (#?)(-?[\d.]+)/);
    found.push(e ? (e[1] ? { mate: +e[2] } : { cp: Math.round(+e[2] * 100) }) : null);
  }
  if (sans.length < 20 || found.slice(0, -1).some((e) => !e) || seen++ % parts !== part) return;
  const chess = new Chess();
  const options = [];
  const moves = sans.map((san) => { options.push(chess.moves().length); return chess.move(san); });
  if (!found.at(-1)) found[found.length - 1] = chess.isCheckmate() ? { mate: 0 } : chess.isDraw() ? { cp: 0 } : null;
  const rows = positionRows(moves, [{ cp: 25 }, ...found], (k) => options[k]);
  for (const [c, name] of [['w', 'White'], ['b', 'Black']]) {
    const mine = rows.filter((r, k) => r && moves[k].color === c);
    const block = new Float16Array(mine.length * width);
    mine.forEach((r, i) => block.set([r.loss, ...r.x], i * width));
    data.push(Buffer.from(block.buffer));
    about.push([h.Site.slice(-8), c, +h[`${name}Elo`], +h[`${name}RatingDiff`] || 0, h[name], +time[1], +time[2], mine.length]);
  }
}

await new Promise((resolve) => {
  // the download stops in the middle of the file, so it ends with an error
  const file = createReadStream(`${cache}/openings/${source}`).pipe(createZstdDecompress());
  let headers = {};
  const lines = createInterface({ input: file, crlfDelay: Infinity });
  const finish = () => { lines.close(); resolve(); };
  file.on('error', finish);
  lines.on('error', finish).on('close', resolve).on('line', (l) => {
    if (l[0] === '[') headers[l.slice(1, l.indexOf(' '))] = l.slice(l.indexOf(' ') + 2, -2);
    else if (l) {
      if (l.includes('[%eval')) add(headers, l);
      headers = {};
    }
  });
});
writeFileSync(`${cache}/rating/part${part}.f16`, Buffer.concat(data));
writeFileSync(`${cache}/rating/part${part}.json`, JSON.stringify(about));
console.log(`part ${part}: ${about.length / 2} games`);
