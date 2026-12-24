// Playing against the bot: turns, clocks, takebacks, saving, and the coach that comments as you go.
import { Chess, pvMoves, lineOutcome, materialPhrase, nullMove, hangingPieces, describeMove, NAME, other } from './chessutil.js';
import { BAD, CLASSES, forColor, mateFor, positionEval, threatsAgainst, winPct } from './analyzer.js';
import { explainMove, hintFor, moveIdeaText, moveDetails, positionOverview } from './explain.js';
import { planFor } from './position.js';
import { pickMove } from './bot.js';
import { toPgn } from './notes.js';
import { hush, say } from './voice.js';

const DEPTH = 14; // coach analysis per position: quick enough to talk between moves
const PAUSE_ON = new Set(['mistake', 'miss', 'blunder']);
const CURRENT = 'play:current';
const FINISHED = 'play:finished';

/** The coaches only differ in looks and tone; the analysis is the same. */
export const COACHES = {
  nora: {
    name: 'Nora', piece: 'wN', color: '#5d8a32', about: 'Warm and encouraging',
    hello: 'Good to see you! Play your game, and I will talk you through it.',
    good: ['Lovely.', 'Nice one!', 'I like that.'], best: ['Exactly right!', 'Beautiful, the best move.', 'You found it!'], bad: ["Let's look at that again.", 'Not quite, but we can fix it.', 'Careful here.'],
    win: 'Well played, you beat me!', loss: "I got this one, but you'll get the next.", draw: 'A draw. Well fought!',
  },
  theo: {
    name: 'Theo', piece: 'wB', color: '#8877b7', about: 'Calm and thoughtful',
    hello: 'Take your time. Before each move, ask what your opponent wants.',
    good: ['Sensible.', 'A sound choice.', 'Good.'], best: ['Precisely.', 'That is the move.', 'Very well judged.'], bad: ['Pause a moment.', 'Something was overlooked.', 'Think about what this allows.'],
    win: 'You earned that win. Well done.', loss: 'I won this time. There is plenty to learn from it.', draw: 'A draw. A fair result.',
  },
  viktor: {
    name: 'Viktor', piece: 'bR', color: '#a8483f', about: 'Blunt and demanding',
    hello: 'Sit. Play. I will tell you when it is bad.',
    good: ['Acceptable.', 'Fine.', 'It works.'], best: ['Good. Again like this.', 'Yes. Correct.', 'Strong.'], bad: ['No.', 'This is not good.', 'You did not check.'],
    win: 'You win. Do not get used to it.', loss: 'I win. Study the mistakes.', draw: 'Draw. Neither of us deserved more.',
  },
  iris: {
    name: 'Iris', piece: 'bQ', color: '#3f7fa8', about: 'Precise and to the point',
    hello: 'Ready. I will keep it short.',
    good: ['Solid.', 'Reasonable.', 'Fine.'], best: ['Top move.', 'Accurate.', 'Optimal.'], bad: ['Inaccurate.', 'That has a problem.', 'There was better.'],
    win: 'You won. Clean result.', loss: 'I won. The review will show where it turned.', draw: 'Drawn.',
  },
};

export const AIDS = {
  feedback: ['Move ratings', 'Rates each move you make and says how good it was, and why'],
  advice: ['Move suggestions', 'After your move, says what was better and what to aim for next'],
  pause: ['Stop me on mistakes', 'Waits so you can take the move back and try again'],
  tips: ['Pointers', 'Speaks up at critical moments, without giving the move away'],
  suggest: ['Suggestion arrows', 'Green arrows on moves worth considering'],
  threats: ['Threat arrows', 'Red arrows when your pieces are in danger'],
  evalbar: ['Evaluation bar', "Shows who's winning"],
  lines: ['Engine lines', 'What Stockfish is thinking'],
  voice: ['Voice', 'Reads the comments out loud'],
};
export const DEFAULT_AIDS = { feedback: true, advice: true, pause: true, tips: true, suggest: false, threats: false, evalbar: true, lines: false, voice: false };

export const levelName = (elo) =>
  elo < 600 ? 'new to chess' : elo < 1000 ? 'beginner' : elo < 1400 ? 'intermediate' : elo < 1800 ? 'club player' : elo < 2200 ? 'advanced' : elo < 2600 ? 'master' : elo < 3000 ? 'elite' : 'full engine';

const readJson = (key, fallback) => {
  try {
    return JSON.parse(localStorage.getItem(key)) ?? fallback;
  } catch {
    return fallback;
  }
};
const writeJson = (key, value) => {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch (e) {
    console.warn('Could not save the game', e);
  }
};
export const finishedGames = () => readJson(FINISHED, []);
export const unfinishedGame = () => readJson(CURRENT, null);

const pick = (list) => list[Math.floor(Math.random() * list.length)];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

/**
 * app: { state, engine, getResult, computeRecord, enrich, showLive, renderLive, renderPosition, renderMoveList, renderClocks, review, openSetup }
 */
export class Play {
  constructor(app) {
    this.app = app;
    this.s = null; // the session: see start()
    setInterval(() => this._tick(), 100);
  }

  get on() {
    return !!this.s;
  }
  get game() {
    return this.app.state.game;
  }
  get coach() {
    return COACHES[this.s.cfg.coach] || COACHES.nora;
  }
  get aids() {
    return this.s.cfg.help ? this.s.cfg.aids : {};
  }
  get atLive() {
    return this.on && !this.s.exploring && !this.app.state.variation && this.app.state.ply === this.game.moves.length;
  }
  get fen() {
    return this.game.fens[this.game.fens.length - 1];
  }
  /** Trying out lines while the game waits. */
  get exploring() {
    return this.on && this.s.exploring;
  }
  get canExplore() {
    return this.on && ['user', 'paused'].includes(this.s.phase);
  }
  canMove(color) {
    return !this.on || this.s.exploring || (this.atLive && this.s.phase === 'user' && color === this.s.user);
  }

  // ---------------------------------------------------------------- session

  /** cfg: { color: 'w'|'b'|'random', elo, coach, tc: {base, inc}|null, help: bool, aids } */
  start(cfg, saved) {
    this.leave();
    cfg = { ...cfg, aids: { ...DEFAULT_AIDS, ...cfg.aids } }; // games saved before an option existed
    const user = saved?.user || (cfg.color === 'random' ? pick(['w', 'b']) : cfg.color);
    // cfg.start: { fen, moves, name } to begin somewhere else; its moves count as already played
    const fen = cfg.start?.fen || new Chess().fen();
    const chess = new Chess(fen);
    const moves = (saved?.moves || cfg.start?.moves || []).map((u) => chess.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] }));
    const base = cfg.tc ? cfg.tc.base : null;
    this.s = {
      cfg, user, chess, token: 0, phase: 'idle', // idle | user | judging | paused | bot | over
      left: saved?.left || { w: base, b: base }, since: 0,
      hints: saved?.hints || 0, undos: saved?.undos || 0,
      base: cfg.start?.moves.length || 0, // moves that were there before the game began
      result: null, res: null, hint: 0, notes: {}, lastPlan: '',
    };
    const me = { name: 'You' };
    const bot = { name: `${this.coach.name} (bot)`, elo: String(cfg.elo) };
    const [w, b] = user === 'w' ? [me, bot] : [bot, me];
    const headers = { Event: cfg.help ? 'Coach game' : 'Game vs bot', Date: new Date().toISOString().slice(0, 10).replace(/-/g, '.'), White: w.name, Black: b.name };
    if (w.elo) headers.WhiteElo = w.elo;
    if (b.elo) headers.BlackElo = b.elo;
    if (cfg.start) headers.StartedFrom = cfg.start.name;
    if (cfg.tc) headers.TimeControl = `${cfg.tc.base}+${cfg.tc.inc}`;
    this.app.showLive({ headers, moves, fens: [fen, ...moves.map((m) => m.after)], clocks: cfg.tc ? saved?.clocks || moves.map(() => null) : null, tc: cfg.tc, notes: saved?.notes || {} }, user);
    this.s.notes = { hello: saved ? 'Welcome back. We carry on where we stopped.' : cfg.start ? `${this.coach.hello} We start from ${cfg.start.name === 'Your own position' ? 'your own position' : cfg.start.name}.` : this.coach.hello };
    this._speak(this.s.notes.hello);
    this._next();
  }

  resume() {
    const saved = unfinishedGame();
    if (saved) this.start(saved.cfg, saved);
  }

  /** Stop playing (another game was loaded, or the review starts). An unfinished game stays saved. */
  leave() {
    if (!this.on) return;
    this.s.token++;
    this.s = null;
    this.app.engine.stop();
    hush();
  }

  _save() {
    const { cfg, user, left, hints, undos } = this.s;
    writeJson(CURRENT, { cfg, user, left, hints, undos, moves: this.game.moves.map((m) => m.lan), clocks: this.game.clocks, notes: this.game.notes });
  }

  /** The user's notes changed: keep them with the unfinished game. */
  keep() {
    if (this.on && this.s.phase !== 'over') this._save();
  }

  // ---------------------------------------------------------------- exploring

  /** Set the game aside, clock stopped, and let the user move the pieces for both sides. */
  explore() {
    const s = this.s;
    if (!this.canExplore || s.exploring) return;
    s.left = this.clock() || s.left;
    s.exploring = true;
    // seeing the engine's opinion on a line is help, like a hint
    if (this.aids.feedback || this.aids.evalbar || this.aids.lines) s.hints++;
    hush();
    this._save();
    this._render();
  }

  stopExploring() {
    const s = this.s;
    if (!this.exploring) return;
    const { state, engine } = this.app;
    s.exploring = false;
    s.since = performance.now();
    state.variation = null;
    state.ply = this.game.moves.length;
    state.liveToken++;
    // don't make the bot wait for searches nobody needs any more
    engine.stop('var');
    engine.stop('live');
    this._render();
  }

  // ---------------------------------------------------------------- turns

  _next() {
    const { chess, user } = this.s;
    if (chess.isGameOver()) return this._finishByRule();
    this.s.res = null;
    this.s.hint = 0;
    this.s.hintInfo = null;
    this.s.threat = null;
    this.s.since = performance.now();
    if (chess.turn() === user) this._userTurn();
    else this._botTurn();
  }

  _commit(m) {
    const { left, chess, cfg } = this.s;
    const move = chess.move({ from: m.from, to: m.to, promotion: m.promotion });
    if (cfg.tc) {
      if (this.game.moves.length > this.s.base) left[move.color] = Math.max(0, left[move.color] - (performance.now() - this.s.since) / 1000) + cfg.tc.inc;
      this.game.clocks.push(left[move.color]);
    }
    const follow = this.atLive;
    this.game.moves.push(move);
    this.game.fens.push(move.after);
    if (follow) this.app.state.ply = this.game.moves.length;
    this._save();
    return move;
  }

  async _userTurn() {
    this.s.phase = 'user';
    this._render();
    const { feedback, tips, suggest, evalbar, lines } = this.aids;
    if (feedback || tips || suggest || evalbar || lines) await this._think();
  }

  /** Analyse the position the user is looking at: used for hints, pointers, arrows and the eval bar. */
  async _think() {
    const s = this.s;
    const token = s.token;
    const { state } = this.app;
    const fen = this.fen;
    const k = this.game.moves.length;
    const res = await this.app.getResult(fen, {
      depth: DEPTH, multipv: 3, tag: 'play',
      cancelled: () => this.s !== s || token !== s.token,
      onInfo: (l) => {
        if (this.s !== s || token !== s.token) return;
        state.live = { fen, lines: l.slice() };
        this.app.renderLive();
      },
    });
    if (!res || this.s !== s || token !== s.token) return null;
    s.res = res;
    state.results[k] = res;
    state.live = { fen, lines: res.lines };
    if (this.aids.tips && s.phase === 'user' && !s.notes.tip) {
      s.notes.tip = this._pointer(res, k);
      if (s.notes.tip) this._speak(s.notes.tip, true);
    }
    this._render();
    return res;
  }

  async userMove({ from, to, promotion }) {
    const s = this.s;
    if (s.phase !== 'user') return;
    s.token++;
    this.app.engine.stop();
    const k = this.game.moves.length;
    const hadTip = s.notes.challenge;
    this._commit({ from, to, promotion });
    s.notes = {};
    s.hint = 0;
    s.threat = null;
    if (this.aids.feedback || this.aids.advice || this.aids.pause) {
      const over = s.chess.isGameOver();
      s.phase = 'judging';
      this._render();
      const rec = await this._judge(k);
      if (!rec) return;
      const pause = !over && this.aids.pause && PAUSE_ON.has(rec.cls);
      this._comment(k, rec, hadTip, pause);
      if (pause) {
        s.phase = 'paused';
        this._render();
        return;
      }
    }
    this._next();
  }

  /** Rate the user's move k. Also fills in the bot's move before it, which would have given hints earlier. */
  async _judge(k) {
    const s = this.s;
    const token = s.token;
    const stale = () => this.s !== s || token !== s.token;
    const { state, getResult } = this.app;
    for (const i of [k - 1, k, k + 1]) {
      if (i < 0) continue;
      const res = await getResult(this.game.fens[i], { depth: DEPTH, multipv: 2, tag: 'play', cancelled: stale });
      if (stale() || !res) return null;
      state.results[i] = res;
    }
    if (k > 0 && !state.records[k - 1]) this.app.computeRecord(k - 1);
    this.app.computeRecord(k);
    const rec = state.records[k];
    await this.app.enrich(rec, this.game.fens[k], this.game.moves[k], stale);
    return stale() ? null : rec;
  }

  /** pausing: the user may try again, so suggestions mustn't give the better move away. */
  _comment(k, rec, hadTip, pausing) {
    const s = this.s;
    const { feedback, advice } = this.aids;
    const ex = this._explain(k, rec, false);
    const bad = BAD.has(rec.cls);
    const top = ['best', 'great', 'brilliant'].includes(rec.cls);
    const opener = hadTip && top ? pick(['You spotted it!', "That's the one."]) : pick(this.coach[bad ? 'bad' : top ? 'best' : 'good']);
    const verdict = ex.points.filter((x) => !ex.advice.includes(x)).slice(0, bad ? 3 : 2);
    const suggestions = !advice ? [] : (pausing ? ex : this._explain(k, rec, true)).advice.slice(0, 2);
    s.notes.move = { k, cls: rec.cls, title: ex.title, rated: feedback, rec, opener: feedback ? opener : '', points: feedback ? verdict : [], advice: suggestions };
    const spoken = [...s.notes.move.points.slice(0, 2), ...suggestions.slice(0, 1)];
    if (spoken.length) this._speak([s.notes.move.opener, ...spoken].join(' '));
  }

  _explain(k, rec, spoil) {
    const { moves, fens } = this.game;
    return explainMove({ fenBefore: fens[k], move: moves[k], rec, prev: this.app.state.records[k - 1], prevMove: moves[k - 1], threat: rec.threat, prevented: rec.prevented, pov: this.s.user, spoil });
  }

  async _botTurn() {
    const s = this.s;
    const token = s.token;
    const stale = () => this.s !== s || token !== s.token;
    s.phase = 'bot';
    this._render();
    const { engine, state } = this.app;
    const t0 = performance.now();
    const mv = this.game.moves;
    const uci = await pickMove(engine.analyse.bind(engine), this.fen, s.cfg.elo, { lastMove: mv[mv.length - 1], book: state.book, cancelled: stale, tag: 'bot' });
    // answering instantly feels wrong; answer fast when short of time
    const short = s.cfg.tc && s.left[other(s.user)] < 20;
    await sleep((short ? 150 : 500 + Math.random() * 700) - (performance.now() - t0));
    if (stale()) return;
    const legal = s.chess.moves({ verbose: true });
    const m = legal.find((x) => x.lan === uci) || pick(legal);
    const move = this._commit(m);
    if (this.aids.feedback) {
      const why = moveIdeaText(move.before, move, mv[mv.length - 2], s.user);
      s.notes.bot = `I played ${move.san}${why ? `: it ${why.replaceAll(s.user === 'w' ? "Black's" : "White's", 'my').replaceAll(s.user === 'w' ? 'Black' : 'White', 'me')}` : ''}.`;
    }
    this._next();
  }

  /** Something worth saying before the user moves, without giving the move away. */
  _pointer(res, k) {
    const s = this.s;
    const me = s.user;
    const line = res.lines[0];
    if (!line) return '';
    const best = pvMoves(this.fen, [line.pv[0]])[0];
    const now = forColor(winPct(positionEval(res, this.fen)), me);
    const before = this.app.state.results[k - 1];
    const was = before ? forColor(winPct(positionEval(before, this.game.fens[k - 1])), me) : now;
    s.notes.challenge = true;
    if (line.mate > 0 && line.mate <= 5) return `Challenge: you have a forced mate in ${line.mate}. Can you find it?`;
    const last = this.game.moves[k - 1];
    const recapture = best?.captured && last?.captured && best.to === last.to;
    const out = lineOutcome(this.fen, line.pv, me);
    if (now - was >= 12 && !recapture) return out.delta >= 1 ? 'Challenge: my last move was a mistake, and it costs me material. What did I miss?' : 'Challenge: my last move was a mistake. How do you take advantage?';
    const second = res.lines[1] && forColor(winPct(positionEval({ lines: [res.lines[1]] }, this.fen)), me);
    if (second != null && now - second >= 15 && now > 25 && !recapture) return `Critical moment: only one move ${now > 60 ? 'keeps your advantage' : 'holds the position'}. Take your time.`;
    s.notes.challenge = false;
    if (s.chess.inCheck()) return '';
    const hung = hangingPieces(this.fen, me)[0];
    if (hung && hung.gain >= 2) return `Careful: your ${NAME[hung.type]} on ${hung.sq} is under attack.`;
    // now and then, when nothing is going on, point at the longer-term aim
    const plan = k >= 4 && k % 8 < 2 ? planFor(this.fen, me, 1)[0] : '';
    if (!plan || plan === s.lastPlan) return '';
    s.lastPlan = plan;
    return `Something to aim for now is to ${plan}.`;
  }

  // ---------------------------------------------------------------- the user's tools

  takeBack() {
    const s = this.s;
    if (!s.cfg.help || s.phase === 'over') return;
    const n = this.game.moves.length;
    // undo the user's own last move, plus the bot's answer if it came
    const drop = s.chess.turn() === s.user ? 2 : 1;
    if (n - drop < s.base) return;
    s.token++;
    this.app.engine.stop();
    hush();
    for (let i = 0; i < drop; i++) s.chess.undo();
    const keep = n - drop;
    const { state } = this.app;
    this.game.moves.length = keep;
    this.game.fens.length = keep + 1;
    for (const k of Object.keys(this.game.notes)) if (+k > keep) delete this.game.notes[k];
    state.results.length = Math.min(state.results.length, keep + 1);
    state.records.length = Math.min(state.records.length, keep);
    if (s.cfg.tc) {
      this.game.clocks.length = keep;
      s.left = { w: s.cfg.tc.base, b: s.cfg.tc.base };
      this.game.moves.forEach((m, i) => (s.left[m.color] = this.game.clocks[i] ?? s.left[m.color]));
    }
    state.variation = null;
    state.ply = keep;
    s.undos++;
    s.notes = { hello: 'Move taken back. What else could you play?' };
    this._save();
    this._next();
  }

  playOn() {
    if (this.s.phase === 'paused') this._next();
  }

  /** After a mistake: show what was better. */
  reveal() {
    const s = this.s;
    const note = s.notes.move;
    if (!note || s.phase !== 'paused') return;
    s.hints++;
    const rec = this.app.state.records[note.k];
    const ex = this._explain(note.k, rec, true);
    const best = pvMoves(this.game.fens[note.k], [rec.bestUci])[0];
    note.advice = ex.advice.some((x) => x.includes(best.san)) ? ex.advice : [...ex.advice, `The best move was ${best.san}.`];
    note.arrow = rec.bestUci;
    this._render();
    this._speak(note.advice[note.advice.length - 1]);
  }

  /** Each press gives a bit more away: the goal, then the piece, then the move. */
  async hint() {
    const s = this.s;
    if (s.phase !== 'user' || s.hint >= 3) return;
    const token = s.token;
    s.hint++;
    s.hints++;
    this._render();
    const res = s.res || (await this._think());
    if (!res || token !== s.token) return;
    s.hintInfo = hintFor(this.fen, res);
    this._save();
    this._render();
    if (s.hintInfo) this._speak([s.hintInfo.goal, s.hintInfo.piece.text, s.hintInfo.move.text][s.hint - 1]);
  }

  async showThreat() {
    const s = this.s;
    if (s.phase !== 'user' || s.threat) return;
    const token = s.token;
    const nm = nullMove(this.fen);
    s.hints++;
    s.threat = { text: nm ? 'Let me think about what I would play…' : "You're in check: that's the threat to deal with first." };
    this._render();
    if (!nm) return;
    const res = await this.app.engine.analyse(nm.fen(), { depth: DEPTH, tag: 'play' });
    if (this.s !== s || token !== s.token) return;
    const line = res.lines[0];
    const m = line && pvMoves(nm.fen(), [line.pv[0]])[0];
    if (!m) s.threat = { text: "I don't have a move that worries you." };
    else {
      const out = lineOutcome(nm.fen(), line.pv, m.color);
      const d = describeMove(nm.fen(), line.pv[0])?.motifs.find((x) => x.weight >= 30);
      const why = d ? `, which ${d.text}` : '';
      s.threat = {
        from: m.from, to: m.to,
        text: line.mate > 0 ? `I'm threatening mate in ${line.mate}, starting with ${m.san}.`
          : out.delta >= 1 ? `I'm threatening ${m.san}${why}. That would win ${materialPhrase(out.gained, out.lost, out.delta) || 'material'}.`
          : `Nothing that wins at once. If it were my turn I'd play ${m.san}${why}.`,
      };
    }
    this._render();
    this._speak(s.threat.text);
  }

  resign() {
    if (this.s.phase !== 'over') this._finish(this.s.user === 'w' ? '0-1' : '1-0', 'by resignation');
  }

  setAid(key, value) {
    this.s.cfg.aids[key] = value;
    writeJson('play:aids', this.s.cfg.aids);
    if (key === 'voice' && !value) hush();
    if (this.s.phase === 'user' && value && !this.s.res) this._think();
    this._render();
  }

  // ---------------------------------------------------------------- clocks and results

  /** Remaining time right now, or null when playing without a clock. */
  clock() {
    const s = this.s;
    if (!s.cfg.tc) return null;
    const left = { ...s.left };
    if (!s.exploring && ['user', 'bot'].includes(s.phase) && this.game.moves.length > s.base) {
      const c = s.chess.turn();
      left[c] = Math.max(0, left[c] - (performance.now() - s.since) / 1000);
    }
    return left;
  }

  _tick() {
    if (!this.on || this.s.exploring || !this.s.cfg.tc || !['user', 'bot'].includes(this.s.phase)) return;
    const left = this.clock();
    const c = this.s.chess.turn();
    if (left[c] <= 0) {
      this.s.left = left;
      // a lone king can't win on time
      const canWin = this.fen.split(' ')[0].replace(/[^a-zA-Z]/g, '').split('').some((ch) => ch.toLowerCase() !== 'k' && (ch === ch.toLowerCase() ? 'b' : 'w') !== c);
      this._finish(!canWin ? '1/2-1/2' : c === 'w' ? '0-1' : '1-0', 'on time');
    } else this.app.renderClocks();
  }

  _finishByRule() {
    const c = this.s.chess;
    if (c.isCheckmate()) return this._finish(c.turn() === 'w' ? '0-1' : '1-0', 'by checkmate');
    this._finish('1/2-1/2', c.isStalemate() ? 'by stalemate' : c.isInsufficientMaterial() ? 'by insufficient material' : c.isThreefoldRepetition() ? 'by repetition' : 'by the fifty-move rule');
  }

  _finish(result, how) {
    const s = this.s;
    s.token++;
    s.phase = 'over';
    this.app.engine.stop();
    const won = result === (s.user === 'w' ? '1-0' : '0-1');
    const draw = result === '1/2-1/2';
    s.result = { result, how, won, draw, crowns: won ? this._crowns() : 0 };
    Object.assign(this.game.headers, { Result: result, Termination: `${draw ? 'Drawn' : won ? 'You won' : `${this.coach.name} won`} ${how}` });
    localStorage.removeItem(CURRENT);
    if (this.game.moves.length >= s.base + 2) {
      const list = finishedGames();
      list.unshift({ pgn: toPgn(this.game), orientation: s.user, opp: `${this.coach.name} (${s.cfg.elo})`, res: draw ? 'draw' : won ? 'win' : 'loss', base: s.base, kind: s.cfg.help ? 'coach' : 'bot', time: Date.now() });
      writeJson(FINISHED, list.slice(0, 100));
    }
    s.notes = { move: s.notes.move, hello: draw ? this.coach.draw : won ? this.coach.win : this.coach.loss };
    this._speak(s.notes.hello);
    this._render();
  }

  /** Three crowns for a win on your own, fewer the more help was used. */
  _crowns() {
    const { hints, undos } = this.s;
    const a = this.aids;
    if (a.suggest || a.lines || hints + undos >= 4) return 1;
    return hints + undos || a.feedback || a.advice || a.tips || a.threats || a.evalbar ? 2 : 3;
  }

  // ---------------------------------------------------------------- drawing

  _render() {
    this.app.renderPosition();
    this.app.renderMoveList();
  }

  /** Arrows, badge and highlighted square for the live position. */
  boardOpts() {
    const s = this.s;
    const opts = { arrows: [] };
    const k = this.game.moves.length - 1;
    const last = this.game.moves[k];
    if (last) opts.lastMove = { from: last.from, to: last.to };
    const note = s.notes.move;
    if (note && note.k === k) {
      const c = CLASSES[note.cls];
      if (note.rated) opts.badge = { sq: last.to, sym: c.sym, color: c.color, label: c.label };
      if (note.arrow) opts.arrows.push({ from: note.arrow.slice(0, 2), to: note.arrow.slice(2, 4), color: '#81b64c' });
    }
    if (s.phase !== 'user') return opts;
    if (this.aids.threats) threatsAgainst(this.fen, s.user).forEach((a) => opts.arrows.push({ ...a, color: '#ca3431', opacity: 0.75 }));
    if (this.aids.suggest && s.res?.lines.length) {
      const wp = (l) => forColor(winPct(positionEval({ lines: [l] }, this.fen)), s.user);
      const top = wp(s.res.lines[0]);
      s.res.lines.filter((l) => top - wp(l) < 6).forEach((l, i) => opts.arrows.push({ from: l.pv[0].slice(0, 2), to: l.pv[0].slice(2, 4), color: '#81b64c', opacity: 0.9 - i * 0.25 }));
    }
    if (s.threat?.from) opts.arrows.push({ from: s.threat.from, to: s.threat.to, color: '#ca3431' });
    if (s.hintInfo && s.hint >= 2) opts.hint = s.hintInfo.piece.sq;
    if (s.hintInfo && s.hint >= 3) opts.arrows.push({ from: s.hintInfo.move.from, to: s.hintInfo.move.to, color: '#81b64c' });
    return opts;
  }

  renderPanel(el) {
    const s = this.s;
    const c = this.coach;
    const n = s.notes;
    const help = s.cfg.help;
    const badge = (cls) => `<span class="cbadge small" style="background:${CLASSES[cls].color}">${CLASSES[cls].sym}</span>`;
    let body = '';
    const p = (text, cls = '') => (body += `<p class="${cls}">${esc(text)}</p>`);
    if (s.result) {
      const { how, won, draw, crowns } = s.result;
      body += `<p class="over">${draw ? 'Draw' : won ? 'You won' : `${esc(c.name)} won`} ${how}</p>`;
      if (won) body += `<p class="crowns" title="Three crowns for a win without help, fewer the more help you used">${'♛'.repeat(crowns)}<span>${'♛'.repeat(3 - crowns)}</span></p>`;
    }
    if (n.hello) p(n.hello);
    if (s.phase === 'judging') body += '<p class="muted"><span class="spinner"></span> Looking at your move…</p>';
    const list = (items) => (items.length ? `<ul>${items.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : '');
    const m = n.move;
    // a paused game always says why it stopped, even with ratings switched off
    if (m && (m.rated || s.phase === 'paused')) body += `<p>${badge(m.cls)}<b>${esc(m.title)}.</b> ${esc(m.opener)}</p>${list(m.points)}`;
    if (m?.advice.length) body += `<p class="muted small">Suggestions</p>${list(m.advice)}`;
    if (n.bot) p(n.bot, 'bot');
    if (n.tip && s.phase === 'user') p(n.tip, 'tip');
    if (s.threat) p(s.threat.text, 'threat');
    if (s.hint) {
      const h = s.hintInfo;
      if (!h) body += '<p class="muted"><span class="spinner"></span> Thinking of a hint…</p>';
      else [h.goal, h.piece.text, h.move.text].slice(0, s.hint).forEach((t) => p(t, 'tip'));
    }
    const more = this._details();
    if (!body) p(s.phase === 'bot' ? 'Thinking…' : 'Your move.', 'muted');

    const btn = (act, label, cls = '', off = false) => `<button class="btn ${cls}" data-act="${act}"${off ? ' disabled' : ''}>${label}</button>`;
    let buttons = '';
    if (s.phase === 'over') buttons = btn('review', 'Review game', 'primary') + btn('rematch', 'Rematch') + btn('new', 'New game');
    else if (s.phase === 'paused') buttons = btn('undo', 'Try again', 'primary') + btn('reveal', 'Show best move', '', !!n.move?.arrow) + btn('on', 'Play on') + btn('explore', 'Explore lines');
    else {
      if (help) {
        buttons += btn('hint', ['Hint', 'Which piece?', 'Show the move', 'Hint'][s.hint], '', s.phase !== 'user' || s.hint >= 3);
        buttons += btn('threat', 'What are you threatening?', '', s.phase !== 'user' || !!s.threat);
        buttons += btn('undo', 'Take back', '', this.game.moves.length - s.base < (s.chess.turn() === s.user ? 2 : 1));
      }
      buttons += btn('explore', 'Explore lines', '', !this.canExplore) + btn('resign', 'Resign');
    }
    const open = el.querySelector('.aids')?.open;
    const moreOpen = el.querySelector('.more')?.open;
    const toggles = help && s.phase !== 'over'
      ? `<details class="aids"${open ? ' open' : ''}><summary>Help settings</summary>${Object.entries(AIDS).map(([k, [label, info]]) => `<label title="${esc(info)}"><input type="checkbox" data-aid="${k}"${s.cfg.aids[k] ? ' checked' : ''}> ${label}</label>`).join('')}</details>`
      : '';
    const html = `
      <div class="coach-head"><span class="avatar" style="background:${c.color}"><img alt="" src="pieces/cburnett/${c.piece}.svg"></span>
        <div><b>${esc(c.name)}</b><div class="muted small">rated about ${s.cfg.elo} · ${levelName(s.cfg.elo)}</div></div></div>
      <div class="bubble" aria-live="polite">${body}</div>
      ${more ? `<details class="more"${moreOpen ? ' open' : ''}><summary>More detail</summary>${more}</details>` : ''}
      <div class="coach-btns">${buttons}</div>${toggles}`;
    if (el.dataset.html === html && el.firstElementChild?.className === 'coach-head') return; // keep focus and hover when nothing changed
    el.innerHTML = html;
    el.dataset.html = html;
    const acts = {
      hint: () => this.hint(), threat: () => this.showThreat(), undo: () => this.takeBack(), explore: () => this.explore(), on: () => this.playOn(), reveal: () => this.reveal(),
      resign: () => confirm('Resign this game?') && this.resign(),
      review: () => this.app.review(), rematch: () => this.app.okToLeave() && this.start(s.cfg), new: () => this.app.openSetup(),
    };
    el.querySelectorAll('[data-act]').forEach((b) => b.addEventListener('click', acts[b.dataset.act]));
    el.querySelectorAll('[data-aid]').forEach((b) => b.addEventListener('change', () => this.setAid(b.dataset.aid, b.checked)));
  }

  /** The lines behind the coach's comment and an overview of the board, following the help settings. */
  _details() {
    const s = this.s;
    const { feedback, advice, threats } = this.aids;
    if (!feedback && !advice) return '';
    const rows = (list) => `<dl>${list.map((r) => `<dt>${esc(r.label)}</dt><dd>${esc(r.text)}</dd>`).join('')}</dl>`;
    const note = s.notes.move;
    let html = '';
    if (note) {
      const { moves, fens } = this.game;
      const all = moveDetails({ fenBefore: fens[note.k], move: moves[note.k], rec: note.rec, threat: note.rec.threat, prevented: note.rec.prevented });
      // better moves only as suggestions, and never while the user may still try again
      const mayTell = note.arrow || (advice && s.phase !== 'paused');
      const list = all.filter((r) => (r.spoiler ? mayTell : feedback));
      if (list.length) html += `<h4>Your move ${esc(moves[note.k].san)}</h4>${rows(list)}`;
    }
    if (s.overview?.fen !== this.fen || s.overview.threats !== threats) s.overview = { fen: this.fen, threats, rows: positionOverview(this.fen, s.user, { danger: !!threats }) };
    return `${html}<h4>The position now</h4>${rows(s.overview.rows)}`;
  }

  _speak(text, queue = false) {
    if (this.aids.voice) say(text, queue);
  }
}
