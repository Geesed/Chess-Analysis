// Measures how badly the bot plays at each strength setting, to match it with real players.
//
//   node scripts/calibrate-bot.mjs <outDir> [gamesPerSetting]   - the bot plays itself
//   node scripts/calibrate-rating.mjs analyse <outDir> 10       - run Stockfish over those games
//   node scripts/calibrate-rating.mjs groups <outDir>           - average loss per setting
//
// Compare the result with the same numbers for real chess.com rapid games
// (calibrate-rating.mjs collect / analyse / fit) and put the matches in public/js/bot.js.
import './node-hooks.mjs';
import { spawn } from 'node:child_process';
import { cpus } from 'node:os';
import { appendFileSync, mkdirSync, rmSync } from 'node:fs';
import path from 'node:path';
const { Chess } = await import('chess.js');
const { samplerMove } = await import('../public/js/bot.js');

const outDir = process.argv[2];
if (!outDir) {
  console.log('usage: node scripts/calibrate-bot.mjs <outDir> [gamesPerSetting]');
  process.exit(1);
}
mkdirSync(outDir, { recursive: true });
const GAMES = +(process.argv[3] || 30);
const ENGINE = new URL('../node_modules/stockfish/src/stockfish-17.1-lite-single-03e3232.js', import.meta.url).pathname;

class Sf {
  constructor() {
    this.p = spawn(process.execPath, [ENGINE], { stdio: ['pipe', 'pipe', 'ignore'] });
    let buf = '';
    this.p.stdout.on('data', (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const l = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        this.on?.(l);
      }
    });
    this.send('uci');
  }
  send(s) { this.p.stdin.write(s + '\n'); }
  analyse = (fen, { depth, multipv = 1, elo } = {}) =>
    new Promise((resolve) => {
      const lines = [];
      this.on = (l) => {
        const m = l.match(/multipv (\d+) score (cp|mate) (-?\d+).* pv (.+)$/);
        if (m) lines[m[1] - 1] = { cp: m[2] === 'cp' ? +m[3] : null, mate: m[2] === 'mate' ? +m[3] : null, pv: m[4].split(' ') };
        else if (l.startsWith('bestmove')) resolve({ lines: lines.filter(Boolean), bestmove: l.split(' ')[1] });
      };
      this.send(`setoption name MultiPV value ${multipv}`);
      this.send(`setoption name UCI_LimitStrength value ${!!elo}`);
      if (elo) this.send(`setoption name UCI_Elo value ${elo}`);
      this.send(`position fen ${fen}`);
      this.send(`go depth ${depth}`);
    });
}

const mover = (p) => (sf, fen, last) =>
  p.elo ? sf.analyse(fen, { depth: 14, elo: p.elo }).then((r) => r.bestmove) : samplerMove(sf.analyse, fen, p.spread, last);

async function game(sf, move) {
  const c = new Chess();
  const uci = [];
  let last = null;
  while (!c.isGameOver() && c.moveNumber() < 100) {
    const u = await move(sf, c.fen(), last);
    last = c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] });
    uci.push(u);
  }
  return uci;
}

const players = [...[1, 2, 3.5, 5, 7, 10, 14, 20, 30, 45, 80].map((spread) => ({ spread })), ...[1320, 1500, 1800, 2100, 2400, 2800].map((elo) => ({ elo }))];
const jobs = players.flatMap((p) => Array(GAMES).fill(p));
rmSync(path.join(outDir, 'games.jsonl'), { force: true });
rmSync(path.join(outDir, 'evals.jsonl'), { force: true });
let n = 0;
await Promise.all(
  Array.from({ length: Math.max(1, cpus().length - 1) }, async () => {
    const sf = new Sf();
    for (let p; (p = jobs.shift()); ) {
      const label = p.elo ? `limiter ${p.elo}` : `spread ${p.spread}`;
      const uci = await game(sf, mover(p));
      appendFileSync(path.join(outDir, 'games.jsonl'), JSON.stringify({ url: `${label} #${n++}`, white: label, black: label, uci }) + '\n');
    }
    sf.p.kill();
  })
);
