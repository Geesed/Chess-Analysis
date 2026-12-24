// Puzzles from lichess: picking one that suits the player, playing it out, and keeping score.
import { Chess, colorName, materialPhrase, NAME, pvMoves, settledOutcome } from './chessutil.js';

const STORE = 'puzzles';
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Themes that can be practised, in the order they are offered. */
export const THEMES = {
  Mates: { mateIn1: 'Mate in 1', mateIn2: 'Mate in 2', mateIn3: 'Mate in 3', mateIn4: 'Mate in 4', mateIn5: 'Mate in 5 or more', backRankMate: 'Back-rank mate', smotheredMate: 'Smothered mate' },
  Tactics: {
    fork: 'Fork', pin: 'Pin', skewer: 'Skewer', discoveredAttack: 'Discovered attack', doubleCheck: 'Double check', hangingPiece: 'Hanging piece', trappedPiece: 'Trapped piece',
    sacrifice: 'Sacrifice', deflection: 'Deflection', attraction: 'Attraction', capturingDefender: 'Removing the defender', interference: 'Interference', intermezzo: 'In-between move', clearance: 'Clearance', xRayAttack: 'X-ray attack',
  },
  'Kinds of position': {
    kingsideAttack: 'Kingside attack', queensideAttack: 'Queenside attack', exposedKing: 'Exposed king', attackingF2F7: 'Attacking f2 or f7', quietMove: 'Quiet move', defensiveMove: 'Defensive move', zugzwang: 'Zugzwang',
    advancedPawn: 'Advanced pawn', promotion: 'Promotion', underPromotion: 'Underpromotion', enPassant: 'En passant',
  },
  'Phases of the game': { opening: 'Opening', endgame: 'Endgame', pawnEndgame: 'Pawn endgame', rookEndgame: 'Rook endgame', bishopEndgame: 'Bishop endgame', knightEndgame: 'Knight endgame', queenEndgame: 'Queen endgame', queenRookEndgame: 'Queen and rook endgame' },
};
const LABEL = Object.assign({}, ...Object.values(THEMES));
const LEVELS = { easier: ['Easier', -250], normal: ['My level', 0], harder: ['Harder', 250] };

/** New rating after a puzzle. Moves fast at first, while the starting value is only a guess. */
export function newRating(rating, puzzle, solved, played) {
  const expected = 1 / (1 + 10 ** ((puzzle - rating) / 400));
  const k = played < 10 ? 80 : played < 30 ? 40 : 20;
  return Math.max(400, Math.min(3000, Math.round(rating + k * ((solved ? 1 : 0) - expected))));
}

/** A puzzle near `target` that isn't in `done`; list is sorted by rating. */
export function choose(list, target, done, random = Math.random) {
  const near = list.filter((p) => !(p.id in done)).sort((a, b) => Math.abs(a.rating - target) - Math.abs(b.rating - target)).slice(0, 25);
  return near[Math.floor(random() * near.length)] || null;
}

/** Is `m` right? The listed move is, and so is any checkmate. */
export const isRight = (m, solution) => m.lan === solution || m.san.endsWith('#');

/**
 * Why a wrong move is wrong, without saying what the right one is.
 * `line` is the engine's view after the move, from the opponent's side. No move numbers: they mean nothing in a puzzle.
 */
export function whyNot(m, line) {
  const reply = pvMoves(m.after, line.pv);
  const them = colorName(m.color === 'w' ? 'b' : 'w');
  const out = settledOutcome(m.before, [m.lan, ...line.pv], m.color);
  if (line.mate > 0) return `${m.san} allows mate in ${line.mate}, starting with ${reply[0].san}.`;
  if (out.delta <= -1) return `After ${m.san}, ${out.moves.slice(1).map((x) => x.san).join(', ')} wins ${materialPhrase(out.lost, out.gained, -out.delta) || 'material'} for ${them}.`;
  const mine = line.mate < 0 ? Infinity : -line.cp; // centipawns for the player
  const verdict = mine < -100 ? 'leaves you worse off' : mine <= 100 ? 'leaves the game about even' : 'keeps you ahead';
  return `${them} can answer ${reply[0].san}, which ${verdict}. There is something much stronger.`;
}

/** app: { state, board, engine, show(game, orientation), analyse(game, color, ply), renderPosition, renderMoveList } */
export class Puzzles {
  constructor(app) {
    this.app = app;
    this.p = null; // the puzzle on the board
    this.token = 0;
    let saved = {};
    try {
      saved = JSON.parse(localStorage.getItem(STORE)) || {};
    } catch {
      // start afresh
    }
    // done: { id: 1 solved, 0 missed }
    this.data = { rating: 1000, played: 0, solved: 0, streak: 0, best: 0, done: {}, theme: '', level: 'normal', ...saved };
  }

  get on() {
    return !!this.p;
  }
  get atLive() {
    return this.on && this.app.state.ply === this.app.state.game.moves.length;
  }
  canMove(color) {
    return this.atLive && this.phase === 'solve' && color === this.color;
  }

  _save() {
    try {
      localStorage.setItem(STORE, JSON.stringify(this.data));
    } catch (e) {
      console.warn('Could not save puzzle progress', e);
    }
  }

  async _load() {
    if (this.all) return;
    const { themes, puzzles } = await (await fetch('data/puzzles.json')).json();
    this.all = puzzles.map(([id, fen, moves, rating, tags, game]) => ({ id, fen, moves: moves.split(' '), rating, themes: tags.map((t) => themes[t]), game }));
  }

  _pool() {
    const { theme, done } = this.data;
    if (theme === 'missed') return this.all.filter((p) => done[p.id] === 0);
    return theme ? this.all.filter((p) => p.themes.includes(theme)) : this.all;
  }

  leave() {
    this.token++;
    this.p = null;
  }

  async next() {
    try {
      await this._load();
    } catch {
      alert('The puzzles could not be loaded.');
      return;
    }
    const { data } = this;
    const last = this.p?.id;
    let p;
    if (data.theme === 'missed') {
      // oldest first, without repeating the one just seen
      const ids = Object.keys(data.done).filter((id) => data.done[id] === 0 && id !== last);
      p = this.all.find((x) => x.id === ids[0]) || (data.done[last] === 0 ? this.p : null);
    } else p = choose(this._pool(), data.rating + LEVELS[data.level][1], data.done);
    if (p) return this._start(p);
    const missed = data.theme === 'missed';
    data.theme = '';
    this._save();
    this.app.toast(missed ? 'No missed puzzles left. Back to the mix.' : 'You have done every puzzle on that theme. Back to the mix.');
    p = choose(this.all, data.rating, data.done);
    if (p) this._start(p);
  }

  async _start(p) {
    const token = ++this.token;
    this.p = p;
    this.color = p.fen.split(' ')[1] === 'w' ? 'b' : 'w'; // the opponent moves first
    this.failed = false; // a wrong try, a hint or the solution
    this.counted = p.id in this.data.done; // only the first go is rated
    this.hinted = 0;
    this.wrong = null;
    this.change = null;
    this.phase = 'wait'; // wait | solve | done
    this.app.show({ headers: { Event: 'Puzzle' }, moves: [], fens: [p.fen], clocks: null, tc: null }, this.color);
    this.chess = new Chess(p.fen);
    await sleep(600);
    if (token !== this.token) return;
    this._play(p.moves[0]);
    this.phase = 'solve';
    this._render();
  }

  _play(lan) {
    const { state } = this.app;
    const m = this.chess.move({ from: lan.slice(0, 2), to: lan.slice(2, 4), promotion: lan[4] });
    state.game.moves.push(m);
    state.game.fens.push(m.after);
    state.ply = state.game.moves.length;
    return m;
  }

  _render() {
    this.app.renderPosition();
    this.app.renderMoveList();
  }

  _count(solved) {
    if (this.counted) {
      if (solved && !this.failed) this.data.done[this.p.id] = 1; // a missed one, now solved cleanly
      return this._save();
    }
    this.counted = true;
    const d = this.data;
    const rating = newRating(d.rating, this.p.rating, solved, d.played);
    this.change = rating - d.rating;
    d.rating = rating;
    d.played++;
    d.solved += solved ? 1 : 0;
    d.streak = solved ? d.streak + 1 : 0;
    d.best = Math.max(d.best, d.streak);
    d.done[this.p.id] = solved ? 1 : 0;
    this._save();
  }

  _fail() {
    this._count(false);
    this.failed = true;
  }

  async userMove({ from, to, promotion }) {
    if (this.phase !== 'solve') return;
    const token = ++this.token;
    const { game } = this.app.state;
    const m = new Chess(this.chess.fen()).move({ from, to, promotion });
    const i = game.moves.length;
    if (!isRight(m, this.p.moves[i])) {
      this._fail();
      this.wrong = { move: m, text: '' };
      this._render();
      return this._refute(m, token);
    }
    this.wrong = null;
    this.hinted = 0;
    this._play(m.lan);
    if (m.san.endsWith('#') || i + 1 >= this.p.moves.length) return this._done();
    this.phase = 'wait';
    this._render();
    await sleep(450);
    if (token !== this.token) return;
    this._play(this.p.moves[i + 1]);
    this.phase = 'solve';
    this._render();
  }

  /** Let the engine say what is wrong with a move. */
  async _refute(m, token) {
    let text;
    if (new Chess(m.after).isDraw()) text = `${m.san} is a draw, and there is more in this position.`;
    else {
      const res = await this.app.engine.analyse(m.after, { depth: 14, tag: 'puzzle', cancelled: () => token !== this.token });
      if (token !== this.token || !res.lines[0]) return;
      text = whyNot(m, res.lines[0]);
    }
    this.wrong = { move: m, text };
    this._render();
  }

  _done() {
    this._count(!this.failed);
    this.phase = 'done';
    this._render();
  }

  /** First the piece, then its square to go to. A hint counts as missing the puzzle. */
  hint() {
    if (this.phase !== 'solve' || this.hinted >= 2) return;
    this._fail();
    this.hinted++;
    this.wrong = null;
    this.app.state.ply = this.app.state.game.moves.length;
    this._render();
  }

  async solution() {
    if (this.phase !== 'solve') return;
    const token = ++this.token;
    this._fail();
    this.wrong = null;
    this.phase = 'wait';
    while (this.app.state.game.moves.length < this.p.moves.length) {
      this._play(this.p.moves[this.app.state.game.moves.length]);
      this._render();
      await sleep(700);
      if (token !== this.token) return;
    }
    this._done();
  }

  // ---------------------------------------------------------------- drawing

  boardOpts() {
    const opts = { arrows: [] };
    const { moves } = this.app.state.game;
    const last = moves[moves.length - 1];
    if (last) opts.lastMove = { from: last.from, to: last.to };
    const lan = this.p.moves[moves.length];
    if (this.phase === 'solve' && this.hinted) opts.hint = lan.slice(0, 2);
    if (this.phase === 'solve' && this.hinted > 1) opts.arrows.push({ from: lan.slice(0, 2), to: lan.slice(2, 4), color: '#81b64c' });
    if (this.wrong) opts.arrows.push({ from: this.wrong.move.from, to: this.wrong.move.to, color: '#ca3431' });
    return opts;
  }

  renderPanel(el) {
    const { p, data, phase } = this;
    const { moves } = this.app.state.game;
    const missed = Object.values(data.done).filter((x) => x === 0).length;
    const btn = (act, label, cls = '', off = false) => `<button class="btn ${cls}" data-act="${act}"${off ? ' disabled' : ''}>${label}</button>`;
    let body;
    if (phase === 'done') {
      const themes = p.themes.map((t) => LABEL[t]).filter(Boolean);
      const change = this.change == null ? '' : ` <span class="${this.change < 0 ? 'err' : 'gain'}">${this.change < 0 ? '−' : '+'}${Math.abs(this.change)}</span>`;
      const line = moves.slice(1).map((m) => m.san).join(', ');
      body = `<p class="over">${this.failed ? 'Finished' : 'Solved!'}</p><p>Your rating: <b>${data.rating}</b>${change} · Puzzle: ${p.rating}</p>
        <p>${esc(line)}</p>${themes.length ? `<p class="muted">What it was about: ${esc(themes.join(', ').toLowerCase())}.</p>` : ''}
        <p class="small"><a href="https://lichess.org/${esc(p.game)}" target="_blank" rel="noreferrer">The game it comes from, on lichess</a></p>`;
    } else {
      body = `<p><b>${colorName(this.color)} to play.</b> ${moves.length > 2 ? 'Right! Keep going.' : 'Find the best move.'}</p>`;
      if (this.wrong) body += `<p class="threat"><b>Not ${esc(this.wrong.move.san)}.</b> ${this.wrong.text ? `${esc(this.wrong.text)} Try again.` : '<span class="spinner"></span>'}</p>`;
      if (phase === 'solve' && this.hinted) {
        const m = pvMoves(this.chess.fen(), [p.moves[moves.length]])[0];
        body += `<p class="tip">${this.hinted > 1 ? `The move is ${esc(m.san)}.` : `Look at your ${NAME[m.piece]} on ${m.from}.`}</p>`;
      }
    }
    const buttons = phase === 'done'
      ? btn('next', 'Next puzzle', 'primary') + btn('analyse', 'Analyse') + btn('again', 'Do it again')
      : btn('hint', this.hinted ? 'Show the move' : 'Hint', '', phase !== 'solve' || this.hinted > 1) + btn('solution', 'Give up', '', phase !== 'solve');
    const option = (v, label, now) => `<option value="${v}"${v === now ? ' selected' : ''}>${label}</option>`;
    const html = `<div class="coach-head"><b>Puzzle</b><span class="muted small">Your rating ${data.rating} · ${data.solved} of ${data.played} solved · streak ${data.streak} (best ${data.best})</span></div>
      <div class="bubble" aria-live="polite">${body}</div>
      <div class="coach-btns">${buttons}</div>
      <div class="two"><label class="field"><span>Theme</span><select data-set="theme">${option('', 'A mix of everything', data.theme)}${missed || data.theme === 'missed' ? option('missed', `Puzzles you missed (${missed})`, data.theme) : ''}${Object.entries(THEMES).map(([g, list]) => `<optgroup label="${g}">${Object.entries(list).map(([k, l]) => option(k, l, data.theme)).join('')}</optgroup>`).join('')}</select></label>
      <label class="field"><span>Difficulty</span><select data-set="level">${Object.entries(LEVELS).map(([k, [l]]) => option(k, l, data.level)).join('')}</select></label></div>`;
    if (el.dataset.html === html && el.querySelector('[data-set]')) return;
    el.innerHTML = html;
    el.dataset.html = html;
    const acts = {
      next: () => this.next(), hint: () => this.hint(), solution: () => this.solution(), again: () => this._start(p),
      analyse: () => this.app.analyse({ headers: { Event: 'Puzzle', Site: `https://lichess.org/${p.game}` }, moves: moves.slice(), fens: this.app.state.game.fens.slice() }, this.color),
    };
    el.querySelectorAll('[data-act]').forEach((b) => b.addEventListener('click', acts[b.dataset.act]));
    el.querySelectorAll('[data-set]').forEach((x) =>
      x.addEventListener('change', () => {
        data[x.dataset.set] = x.value;
        this._save();
        this.next();
      })
    );
  }
}
