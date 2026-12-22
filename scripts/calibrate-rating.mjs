// Calibrates the "game rating" estimate against real chess.com rapid games.
//
//   node scripts/calibrate-rating.mjs collect <outDir> [count]   - sample random players' recent rapid games
//                                    (set MIN_RATING=1500 to top up the higher rating ranges)
//   node scripts/calibrate-rating.mjs analyse <outDir> [depth]   - run Stockfish over them (parallel)
//   node scripts/calibrate-rating.mjs fit <outDir>               - fit rating vs. move-quality stats
//
// Uses only chess.com's public API. Players are sampled from public country member lists
// (mostly club-level players) plus titled-player lists (for the top end).
import { Chess } from 'chess.js';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync, appendFileSync } from 'node:fs';
import { cpus } from 'node:os';
import path from 'node:path';

const [, , cmd, outDir, arg] = process.argv;
if (!cmd || !outDir) {
  console.log('usage: node scripts/calibrate-rating.mjs collect|analyse|fit <outDir> [count|depth]');
  process.exit(1);
}
mkdirSync(outDir, { recursive: true });
const GAMES = path.join(outDir, 'games.jsonl');
const EVALS = path.join(outDir, 'evals.jsonl');
const minRatingEnv = () => +(process.env.MIN_RATING || 0);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function api(url) {
  for (let i = 0; i < 4; i++) {
    const r = await fetch(url, { headers: { 'User-Agent': 'local-chess-analyser (rating calibration)' } });
    if (r.status === 429) { await sleep(2000 * (i + 1)); continue; }
    if (!r.ok) return null;
    return r.json();
  }
  return null;
}
const readJsonl = (f) => (existsSync(f) ? readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
const shuffle = (a) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };

// ------------------------------------------------------------------ collect
async function collect(target) {
  const have = readJsonl(GAMES);
  const seen = new Set(have.map((g) => g.url));
  const users = [];
  for (const c of ['IE', 'NZ', 'NO', 'FI', 'PT', 'CZ', 'SG', 'ZA']) {
    const d = await api(`https://api.chess.com/pub/country/${c}/players`);
    if (d?.players) users.push(...shuffle(d.players).slice(0, minRatingEnv() ? 400 : 60));
  }
  for (const t of ['GM', 'IM', 'FM', 'CM', 'NM', 'WFM']) {
    const d = await api(`https://api.chess.com/pub/titled/${t}`);
    if (d?.players) users.push(...shuffle(d.players).slice(0, minRatingEnv() ? 40 : 12));
  }
  shuffle(users);
  console.log(`sampling from ${users.length} candidate players, have ${have.length} games`);
  let n = have.length;
  const minRating = +(process.env.MIN_RATING || 0);
  for (const u of users) {
    if (n >= target) break;
    if (minRating) {
      // top up a thin rating range: check the player's current rapid rating first
      const st = await api(`https://api.chess.com/pub/player/${u}/stats`);
      if (!(st?.chess_rapid?.last?.rating >= minRating)) continue;
    }
    const arch = await api(`https://api.chess.com/pub/player/${u}/games/archives`);
    const months = arch?.archives?.slice(-3).reverse() || [];
    for (const m of months) {
      const d = await api(m);
      const g = (d?.games || [])
        .filter((x) => x.time_class === 'rapid' && x.rated && x.rules === 'chess' && x.pgn && !x.pgn.includes('[SetUp "1"]'))
        .sort((a, b) => b.end_time - a.end_time)[0];
      if (!g || seen.has(g.url)) continue;
      const c = new Chess();
      try { c.loadPgn(g.pgn); } catch { continue; }
      const moves = c.history({ verbose: true });
      if (moves.length < 20) continue;
      seen.add(g.url);
      appendFileSync(GAMES, JSON.stringify({ url: g.url, white: g.white.rating, black: g.black.rating, uci: moves.map((x) => x.lan) }) + '\n');
      n++;
      process.stdout.write(`\r${n}/${target} games`);
      break;
    }
  }
  console.log('\ndone');
}

// ------------------------------------------------------------------ analyse
class Sf {
  constructor() {
    const file = new URL('../node_modules/stockfish/src/stockfish-17.1-single-a496a04.js', import.meta.url);
    this.p = spawn(process.execPath, [file.pathname.replace(/^\/([A-Za-z]:)/, '$1')], { stdio: 'pipe' });
    this.buf = '';
    this.waiter = null;
    this.p.stdout.on('data', (d) => {
      this.buf += d;
      let i;
      while ((i = this.buf.indexOf('\n')) >= 0) {
        const line = this.buf.slice(0, i).trim();
        this.buf = this.buf.slice(i + 1);
        this.waiter && this.waiter(line);
      }
    });
    this.send('uci');
    this.send('setoption name Hash value 64');
  }
  send(s) { this.p.stdin.write(s + '\n'); }
  /** eval (side to move POV) of fen at depth */
  eval(fen, depth) {
    return new Promise((resolve) => {
      let last = null;
      this.waiter = (l) => {
        if (l.startsWith('info') && l.includes(' score ') && !/bound/.test(l)) {
          const m = l.match(/score (cp|mate) (-?\d+)/);
          const pv = l.match(/ pv (\S+)/);
          last = { [m[1]]: +m[2], best: pv && pv[1] };
        } else if (l.startsWith('bestmove')) {
          this.waiter = null;
          resolve(last || { cp: 0 });
        }
      };
      this.send(`position fen ${fen}`);
      this.send(`go depth ${depth}`);
    });
  }
  quit() { this.p.kill(); }
}

async function analyse(depth) {
  const games = readJsonl(GAMES);
  const done = new Set(readJsonl(EVALS).map((e) => e.url));
  const todo = games.filter((g) => !done.has(g.url));
  const workers = Math.max(1, cpus().length - 1);
  console.log(`${todo.length} games to analyse at depth ${depth} with ${workers} engines`);
  let idx = 0;
  let finished = 0;
  const t0 = Date.now();
  await Promise.all(
    Array.from({ length: workers }, async () => {
      const sf = new Sf();
      while (idx < todo.length) {
        const g = todo[idx++];
        const c = new Chess();
        const fens = [c.fen()];
        for (const u of g.uci) { c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] }); fens.push(c.fen()); }
        const evals = [];
        for (const fen of fens) {
          const ch = new Chess(fen);
          if (ch.isCheckmate()) evals.push({ mate: 0 });
          else if (ch.isDraw()) evals.push({ cp: 0 });
          else evals.push(await sf.eval(fen, depth));
        }
        appendFileSync(EVALS, JSON.stringify({ url: g.url, evals }) + '\n');
        finished++;
        const rate = (Date.now() - t0) / finished / 1000;
        process.stdout.write(`\r${finished}/${todo.length} games  (~${Math.round(rate * (todo.length - finished))}s left)   `);
      }
      sf.quit();
    })
  );
  console.log('\ndone');
}

// ------------------------------------------------------------------ fit
// Same formulas as public/js/analyzer.js
const winPct = (cp) => 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * Math.max(-1500, Math.min(1500, cp)))) - 1);

/** eval of position i from White's POV in capped centipawns */
function whiteCp(e, fenTurn) {
  let v;
  if (e.mate === 0) v = fenTurn === 'w' ? -1000 : 1000; // side to move is mated
  else if (e.mate != null) v = e.mate > 0 ? 1000 : -1000;
  else v = Math.max(-1000, Math.min(1000, e.cp));
  if (e.mate === 0) return v;
  return fenTurn === 'w' ? v : -v;
}

function sideStats(g, ev, color) {
  const c = new Chess();
  const rows = [];
  for (let i = 0; i < g.uci.length; i++) {
    const turn = c.turn();
    const before = whiteCp(ev[i], turn);
    const move = c.move({ from: g.uci[i].slice(0, 2), to: g.uci[i].slice(2, 4), promotion: g.uci[i][4] });
    const after = whiteCp(ev[i + 1], c.turn());
    if (move.color !== color) continue;
    const s = color === 'w' ? 1 : -1;
    const b = before * s;
    const a = after * s;
    const played = g.uci[i] === ev[i].best;
    const cpLoss = played ? 0 : Math.max(0, b - a);
    const wpB = winPct(b);
    const wpA = winPct(a);
    const wpLoss = played ? 0 : Math.max(0, wpB - wpA);
    const acc = Math.max(0, Math.min(100, 103.1668 * Math.exp(-0.04354 * wpLoss) - 3.1669));
    const decided = (wp) => wp > 90 || wp < 10;
    const contested = !(decided(wpB) && decided(wpA) && Math.abs(wpB - wpA) < 50);
    rows.push({ ply: i, cpLoss, wpLoss, acc, contested });
  }
  // skip the first 8 of each side's moves as a crude stand-in for "book"
  const body = rows.filter((r) => r.ply >= 16);
  const mean = (arr, f) => (arr.length ? arr.reduce((x, r) => x + f(r), 0) / arr.length : null);
  const contested = body.filter((r) => r.contested);
  const accs = body.map((r) => r.acc);
  const harmonic = accs.length ? accs.length / accs.reduce((x, a) => x + 1 / Math.max(a, 5), 0) : null;
  return {
    n: body.length,
    nContested: contested.length,
    acplAll: mean(body, (r) => r.cpLoss),
    acplContested: mean(contested, (r) => r.cpLoss),
    accuracy: accs.length ? (mean(body, (r) => r.acc) + harmonic) / 2 : null,
    accContested: mean(contested, (r) => r.acc),
    blunderRate: mean(contested, (r) => (r.wpLoss >= 20 ? 1 : 0)),
  };
}

function pearson(xs, ys) {
  const n = xs.length;
  const mx = xs.reduce((a, b) => a + b, 0) / n;
  const my = ys.reduce((a, b) => a + b, 0) / n;
  let sxy = 0, sxx = 0, syy = 0;
  for (let i = 0; i < n; i++) { sxy += (xs[i] - mx) * (ys[i] - my); sxx += (xs[i] - mx) ** 2; syy += (ys[i] - my) ** 2; }
  return { r: sxy / Math.sqrt(sxx * syy), slope: sxy / sxx, intercept: my - (sxy / sxx) * mx };
}

function fit() {
  const games = new Map(readJsonl(GAMES).map((g) => [g.url, g]));
  const pts = [];
  for (const e of readJsonl(EVALS)) {
    const g = games.get(e.url);
    if (!g) continue;
    for (const color of ['w', 'b']) {
      const s = sideStats(g, e.evals, color);
      pts.push({ rating: color === 'w' ? g.white : g.black, ...s });
    }
  }
  console.log(`${pts.length} player-games`);
  const buckets = [[0, 600], [600, 900], [900, 1200], [1200, 1500], [1500, 1800], [1800, 2100], [2100, 2400], [2400, 3500]];
  console.log('\nrating band   n   medianACPL(contested)  medianACPL(all)  medianAcc');
  const med = (a) => { const s = a.filter((x) => x != null).sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : NaN; };
  for (const [lo, hi] of buckets) {
    const b = pts.filter((p) => p.rating >= lo && p.rating < hi);
    console.log(`${String(lo).padStart(4)}-${String(hi).padEnd(5)} ${String(b.length).padStart(4)}   ${med(b.map((p) => p.acplContested)).toFixed(0).padStart(8)}   ${med(b.map((p) => p.acplAll)).toFixed(0).padStart(14)}   ${med(b.map((p) => p.accuracy)).toFixed(1).padStart(10)}`);
  }

  // Fit rating = a + b * ln(ACPL+5) on contested moves (need >= 8 moves)
  for (const [label, key, minN] of [['contested ACPL', 'acplContested', 'nContested'], ['all-moves ACPL', 'acplAll', 'n']]) {
    const use = pts.filter((p) => p[key] != null && p[minN] >= 8);
    const xs = use.map((p) => Math.log(p[key] + 5));
    const ys = use.map((p) => p.rating);
    const f = pearson(xs, ys);
    const pred = xs.map((x) => f.intercept + f.slope * x);
    const err = pred.map((p, i) => Math.abs(p - ys[i])).sort((a, b) => a - b);
    console.log(`\n${label}: n=${use.length}  r=${f.r.toFixed(3)}  rating = ${f.intercept.toFixed(0)} + ${f.slope.toFixed(1)}*ln(ACPL+5)`);
    console.log(`  abs error: median ${err[Math.floor(err.length / 2)].toFixed(0)}, 80th pct ${err[Math.floor(err.length * 0.8)].toFixed(0)}`);
    // the current app formula
    const cur = use.map((p) => Math.max(400, Math.min(3200, 3520 * Math.exp(-0.0148 * p[key]))));
    const cerr = cur.map((p, i) => Math.abs(p - ys[i])).sort((a, b) => a - b);
    const bias = cur.reduce((a, p, i) => a + (p - ys[i]), 0) / cur.length;
    console.log(`  current app formula: median abs error ${cerr[Math.floor(cerr.length / 2)].toFixed(0)}, mean bias ${bias > 0 ? '+' : ''}${bias.toFixed(0)}`);
  }
  {
    const use = pts.filter((p) => p.accuracy != null && p.n >= 8);
    const f = pearson(use.map((p) => p.accuracy), use.map((p) => p.rating));
    const err = use.map((p) => Math.abs(f.intercept + f.slope * p.accuracy - p.rating)).sort((a, b) => a - b);
    console.log(`\naccuracy: n=${use.length} r=${f.r.toFixed(3)} rating = ${f.intercept.toFixed(0)} + ${f.slope.toFixed(1)}*acc  median abs err ${err[Math.floor(err.length / 2)].toFixed(0)}`);
  }
  writeFileSync(path.join(outDir, 'points.json'), JSON.stringify(pts));
}

if (cmd === 'collect') await collect(+arg || 150);
else if (cmd === 'analyse') await analyse(+arg || 14);
else if (cmd === 'fit') fit();
else if (cmd === 'groups') {
  // used by calibrate-bot.mjs, where "white"/"black" hold a setting instead of a rating
  const evals = new Map(readJsonl(EVALS).map((e) => [e.url, e.evals]));
  const groups = {};
  for (const g of readJsonl(GAMES)) for (const c of ['w', 'b']) if (evals.has(g.url)) (groups[g.white] ||= []).push(sideStats(g, evals.get(g.url), c).acplContested);
  for (const [k, list] of Object.entries(groups)) {
    const v = list.filter((x) => x != null).sort((a, b) => a - b);
    console.log(`${k.padEnd(14)} n=${v.length}  median loss per contested move ${v[Math.floor(v.length / 2)]?.toFixed(0)}`);
  }
}
