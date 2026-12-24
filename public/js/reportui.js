// The report screen: fetching a player's games, analysing them on several engines at once, and showing what comes out.
import { aggregate, VERSION } from './report.js';
import { finishedGames } from './play.js';

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const CACHE = 'report:games';
const LAST = 'report:last';
const KEEP = 150;
const DEPTHS = { quick: 10, thorough: 13 };
const day = (t) => new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

const read = (key, fallback) => {
  try {
    return JSON.parse(localStorage.getItem(key)) || fallback;
  } catch {
    return fallback;
  }
};
const write = (key, value) => {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch (e) {
    console.warn('Could not keep the report', e); // it still works, it just has to be run again next time
  }
};

async function getJson(url, what) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(r.status === 404 ? 'No player with that username.' : `${what} answered with an error (${r.status}). Try again in a minute.`);
  return r.json();
}

/** The newest `max` standard games. kind: '' | 'bullet' | 'blitz' | 'rapid' | 'slow' */
async function chessCom(user, max, kind, stopped) {
  const base = `https://api.chess.com/pub/player/${encodeURIComponent(user.toLowerCase())}`;
  const { archives = [] } = await getJson(`${base}/games/archives`, 'Chess.com');
  const out = [];
  for (const url of archives.reverse().slice(0, 36)) {
    if (out.length >= max || stopped()) break;
    const { games = [] } = await getJson(url, 'Chess.com');
    for (const g of games.sort((a, b) => b.end_time - a.end_time)) {
      if (out.length >= max) break;
      if (!g.pgn || (g.rules || 'chess') !== 'chess' || (kind && g.time_class !== (kind === 'slow' ? 'daily' : kind))) continue;
      const color = g.white.username.toLowerCase() === user.toLowerCase() ? 'w' : 'b';
      const me = color === 'w' ? g.white : g.black;
      const opp = color === 'w' ? g.black : g.white;
      const res = me.result === 'win' ? 'win' : ['agreed', 'repetition', 'stalemate', 'insufficient', '50move', 'timevsinsufficient'].includes(me.result) ? 'draw' : 'loss';
      out.push({ id: g.url, url: g.url, pgn: g.pgn, color, res, how: me.result, date: g.end_time * 1000, tc: g.time_class, opp: `${opp.username} (${opp.rating})` });
    }
  }
  return out;
}

async function lichess(user, max, kind) {
  const perf = { bullet: 'ultraBullet,bullet', blitz: 'blitz', rapid: 'rapid', slow: 'classical,correspondence' }[kind] || 'ultraBullet,bullet,blitz,rapid,classical,correspondence';
  const r = await fetch(`https://lichess.org/api/games/user/${encodeURIComponent(user)}?max=${max}&pgnInJson=true&clocks=true&perfType=${perf}`, { headers: { Accept: 'application/x-ndjson' } });
  if (!r.ok) throw new Error(r.status === 404 ? 'No player with that username.' : `Lichess answered with an error (${r.status}). Try again in a minute.`);
  return (await r.text())
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l))
    .filter((g) => g.variant === 'standard' && g.pgn)
    .map((g) => {
      const color = g.players.white.user?.name.toLowerCase() === user.toLowerCase() ? 'w' : 'b';
      const opp = color === 'w' ? g.players.black : g.players.white;
      const res = !g.winner ? 'draw' : g.winner[0] === color ? 'win' : 'loss';
      return { id: `https://lichess.org/${g.id}`, url: `https://lichess.org/${g.id}`, pgn: g.pgn, color, res, how: g.status === 'outoftime' ? 'timeout' : g.status, date: g.createdAt, tc: g.speed, opp: `${opp.user?.name || 'Stockfish'}${opp.rating ? ` (${opp.rating})` : ''}` };
    });
}

/** Games against the bot, kept by the app itself. */
function playedHere(max) {
  return finishedGames().slice(0, max).map((g) => ({
    id: `here:${g.time}`, pgn: g.pgn, color: g.orientation, res: g.res, how: /^\[Termination ".*on time"\]$/m.test(g.pgn) ? 'timeout' : '', date: g.time, tc: 'bot', opp: g.opp, base: g.base || 0,
  }));
}

/** One worker, analysing one game at a time. */
class Analyst {
  constructor(book, depth) {
    this.worker = new Worker(new URL('./reportworker.js', import.meta.url), { type: 'module' });
    this.worker.onmessage = ({ data }) => (data.fatal ? this._fail(data.fatal) : this._settle?.(data));
    this.worker.onerror = (e) => this._fail(e.message || 'The analysis could not be started.');
    this.worker.postMessage({ book, depth });
  }
  _fail(why) {
    this.broken = new Error(why);
    this._reject?.(this.broken);
  }
  /** { summary } (null for a game too short), { error }, or {} when it was stopped. */
  analyse(meta) {
    return new Promise((resolve, reject) => {
      if (this.broken) return reject(this.broken);
      this._settle = resolve;
      this._reject = reject;
      this.worker.postMessage({ meta });
    });
  }
  quit() {
    this.worker.terminate();
    this._settle?.({});
  }
}

/** app: { state, openGame(pgn, color, ply), practise(theme), toast } */
export class ReportScreen {
  constructor(app) {
    this.app = app;
    this.run = null; // { done, total, stopped }
    this.games = [];
    this.who = null;
    this.error = '';
    this._wire();
  }

  open() {
    if (!this.run && !this.games.length) {
      const last = read(LAST, null);
      if (last) {
        const cache = read(CACHE, {});
        this.games = last.keys.map((k) => cache[k]).filter(Boolean);
        this.who = last;
      }
    }
    const form = $('#report-form').elements;
    const saved = this.who || {};
    form.site.value = saved.site || localStorage.getItem('report:site') || 'chesscom';
    form.user.value = saved.user || localStorage.getItem(`${form.site.value}User`) || '';
    this._fields();
    this._render();
    $('#report-dialog').showModal();
  }

  async start({ site, user, count, kind, depth }) {
    if (this.run) return;
    const run = (this.run = { done: 0, total: 0, stopped: false, team: [] });
    const stopped = () => run.stopped;
    this.games = [];
    this.error = '';
    this.who = { site, user, keys: [] };
    localStorage.setItem('report:site', site);
    if (user) localStorage.setItem(`${site}User`, user);
    this._render();
    try {
      const metas = await (site === 'here' ? playedHere(count) : site === 'chesscom' ? chessCom(user, count, kind, stopped) : lichess(user, count, kind));
      if (stopped()) return;
      if (!metas.length) throw new Error(site === 'here' ? 'No finished games against the bot yet. Play one to the end first.' : 'No standard games of that kind were found.');
      run.total = metas.length;
      this._render();
      const cache = read(CACHE, {});
      const keyOf = (m) => `${VERSION}|${depth}|${m.color}|${m.id}`;
      const queue = [];
      for (const m of metas) {
        const hit = cache[keyOf(m)];
        if (hit) this._take(keyOf(m), hit);
        else queue.push(m);
      }
      // one game per engine, each on a single thread: much faster than one engine with many
      const phone = /Android|iPhone|iPad|iPod/.test(navigator.userAgent);
      const size = Math.max(1, Math.min(queue.length, phone ? 2 : 6, (navigator.hardwareConcurrency || 4) - 1));
      const work = async () => {
        const analyst = new Analyst(this.app.state.book, depth);
        run.team.push(analyst);
        while (queue.length && !stopped()) {
          const meta = queue.shift();
          const { summary, error } = await analyst.analyse(meta);
          if (stopped()) return;
          if (summary) {
            cache[keyOf(meta)] = summary;
            this._take(keyOf(meta), summary);
            continue;
          }
          if (error) console.warn('Skipped a game that could not be analysed', meta.id, error);
          run.total--; // that, or too short to count
          this._progress();
        }
      };
      if (queue.length) await Promise.all(Array.from({ length: size }, work));
      if (!this.games.length && !stopped()) throw new Error('None of those games was long enough to analyse.');
      // newest last, so the oldest are the ones dropped
      const entries = Object.entries(cache).sort((a, b) => a[1].date - b[1].date);
      write(CACHE, Object.fromEntries(entries.slice(-KEEP)));
    } catch (e) {
      this.error = navigator.onLine || site === 'here' ? e.message : "You're offline. Fetching games needs the internet.";
    } finally {
      run.team.forEach((a) => a.quit());
      this.games.sort((a, b) => b.date - a.date);
      this.who.keys = this.games.map((g) => `${VERSION}|${depth}|${g.color}|${g.id}`);
      if (this.games.length) write(LAST, this.who);
      this.run = null;
      this._render();
      if (!$('#report-dialog').open && !run.stopped) this.app.toast('Your report is ready.');
    }
  }

  stop() {
    if (!this.run) return;
    this.run.stopped = true;
    this.run.team.forEach((a) => a.quit());
  }

  _take(key, summary) {
    this.games.push(summary);
    if (this.run) this.run.done++;
    // redrawing for every game would close the examples being read
    if (this.run && (this.run.done % 5 === 0 || this.run.done === 1)) this._render();
    else this._progress();
  }

  // ---------------------------------------------------------------- drawing

  _progress() {
    const run = this.run;
    $('#report-progress').hidden = !run;
    $('#report-go').disabled = !!run;
    if (!run) return;
    $('#report-bar').style.width = run.total ? `${(100 * run.done) / run.total}%` : '3%';
    $('#report-status').textContent = run.stopped ? 'Stopping…' : run.total ? `Analysed ${run.done} of ${run.total} games` : 'Fetching games…';
  }

  _render() {
    this._progress();
    const el = $('#report-body');
    $('#report-error').textContent = this.error;
    if (!this.games.length) {
      el.innerHTML = this.run ? '' : '<p class="muted">Enter your username, or choose the games you played here against the bot, to see which mistakes you make again and again. It usually takes under a minute for 50 games, longer if you choose Thorough. Nothing leaves your computer except the request for your games.</p>';
      return;
    }
    // indices in the report refer to this copy, however the list changes while a run goes on
    const games = [...this.games].sort((a, b) => b.date - a.date);
    const open = new Set([...el.querySelectorAll('details[open]')].map((d) => d.dataset.key));
    const first = !el.querySelector('details');
    const r = aggregate(games);
    const pc = (x) => (x == null ? '–' : `${Math.round(x)}%`);
    const stat = (label, value) => `<div class="stat"><b>${value}</b><span class="muted small">${label}</span></div>`;
    const example = (x) => {
      const g = games[x.game];
      return `<li><button class="mlink" data-g="${x.game}" data-ply="${x.k + 1}">${x.no}${g.color === 'b' ? '…' : '.'} ${esc(x.san)}</button> <span class="muted small">against ${esc(g.opp)}, ${day(g.date)}${x.best ? ` · better was ${esc(x.best)}` : ''}</span></li>`;
    };
    const table = (head, rows) => `<table class="rtable"><tr>${head.map((h) => `<th>${h}</th>`).join('')}</tr>${rows.map((row) => `<tr>${row.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')}</table>`;
    el.innerHTML = `
      <h3>${this.who.site === 'here' ? 'Your games against the bot' : esc(this.who.user)} · ${r.games} game${r.games === 1 ? '' : 's'}, ${day(games.at(-1).date)} to ${day(games[0].date)}</h3>
      ${r.games < 10 ? '<p class="warn">With this few games, treat what follows as hints rather than habits.</p>' : ''}
      ${this.who.site === 'here' ? '<p class="muted small">Moves you took back are not in these games, so the mistakes the coach let you fix don’t count.</p>' : ''}
      <div class="stats">${stat('won · drawn · lost', `${r.wins} · ${r.draws} · ${r.losses}`)}${stat('average accuracy', pc(r.accuracy))}${stat('blunders per game', r.perGame.blunder.toFixed(1))}${stat('mistakes per game', r.perGame.mistake.toFixed(1))}${stat('losses on time', r.timeouts)}</div>
      <h3>What to work on, most costly first</h3>
      ${r.findings.map((f, i) => `<details class="finding" data-key="${esc(f.key)}"${open.has(f.key) || (first && i === 0) ? ' open' : ''}><summary><b>${esc(f.title)}</b><span class="muted small">${esc(f.detail)}</span></summary>
        <p>${esc(f.advice)}</p>
        ${f.examples.length ? `<ul>${f.examples.map(example).join('')}</ul>` : ''}
        ${f.practice ? `<button class="btn small" data-practise="${f.practice}">Practise with puzzles</button>` : ''}${f.study ? `<button class="btn small" data-study="${esc(f.study.name)}" data-color="${f.study.color}">Study this opening</button>` : ''}</details>`).join('') || '<p class="muted">No habit stands out yet. Try more games.</p>'}
      <h3>By phase</h3>
      ${table(['', 'Accuracy', 'Serious mistakes per 100 moves'], r.phases.map((p) => [p.name[0].toUpperCase() + p.name.slice(1), pc(p.accuracy), p.moves ? p.errors : '–']))}
      <h3>By colour</h3>
      ${table(['', 'Games', 'Score', 'Accuracy'], r.colors.map((c) => [c.name, c.games, pc(c.score), pc(c.accuracy)]))}
      <h3>Your openings</h3>
      ${table(['Opening', 'As', 'Games', 'Score', 'Chances after the opening'], r.openings.slice(0, 8).map((o) => [`<button class="mlink" data-study="${esc(o.name)}" data-color="${o.color}" title="Study this opening">${esc(o.name)}</button>`, o.color === 'w' ? 'White' : 'Black', o.games, pc(o.score), pc(o.after)]))}
      <p class="muted small">Score counts a draw as half a win. “Chances” is what Stockfish gives you around move 12. The analysis is quicker and shallower than a single game review, so open an example to check it properly.</p>`;
    el.querySelectorAll('[data-g]').forEach((b) =>
      b.addEventListener('click', () => {
        const g = games[+b.dataset.g];
        if (this.app.openGame(g.pgn, g.color, +b.dataset.ply)) $('#report-dialog').close();
      })
    );
    el.querySelectorAll('[data-study]').forEach((b) =>
      b.addEventListener('click', () => {
        $('#report-dialog').close();
        this.app.study(b.dataset.study, b.dataset.color);
      })
    );
    el.querySelectorAll('[data-practise]').forEach((b) =>
      b.addEventListener('click', () => {
        $('#report-dialog').close();
        this.app.practise(b.dataset.practise);
      })
    );
  }

  /** A username and time control only make sense for the sites. */
  _fields() {
    const f = $('#report-form').elements;
    const here = f.site.value === 'here';
    f.user.hidden = f.user.disabled = f.kind.hidden = here;
  }

  _wire() {
    const form = $('#report-form');
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const f = form.elements;
      const user = f.user.value.trim();
      if (user || f.site.value === 'here') this.start({ site: f.site.value, user: f.site.value === 'here' ? '' : user, count: +f.count.value, kind: f.kind.value, depth: DEPTHS[f.depth.value] });
    });
    form.elements.site.addEventListener('change', () => {
      form.elements.user.value = localStorage.getItem(`${form.elements.site.value}User`) || '';
      this._fields();
    });
    $('#report-stop').addEventListener('click', () => {
      this.stop();
      this._progress();
    });
    document.querySelectorAll('[data-open-report]').forEach((b) => b.addEventListener('click', () => this.open()));
    $('#close-report').addEventListener('click', () => $('#report-dialog').close());
  }
}
