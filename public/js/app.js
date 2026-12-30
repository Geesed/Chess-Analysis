import { Engine, FALLBACK_ENGINE } from './engine.js';
import { Board } from './board.js';
import { Chess, pvMoves, formatLine, colorName, other, nullMove, legalMoveCount } from './chessutil.js';
import {
  CLASSES, CLASS_ORDER, BAD, evaluateMove, terminalResult, positionEval, winPct, formatEval, gameAccuracy,
} from './analyzer.js';
import { performance as playedLike, chesscomElo } from './rating.js';
import { explainMove, moveDetails, positionOverview, THEMES } from './explain.js';
import { Play, COACHES, AIDS, DEFAULT_AIDS, levelName, finishedGames, unfinishedGame } from './play.js';
import { bookAt, bookLength, openingName } from './opening.js';
import { planFor } from './position.js';
import { parseNotes } from './notes.js';
import { Notebook } from './notebook.js';
import { StartPicker } from './startpos.js';
import { Puzzles } from './puzzles.js';
import { Openings } from './openings.js';
import { Explorer } from './explorer.js';
import { voices, chooseVoice, chosenVoice, setVoice, say } from './voice.js';
import { ReportScreen } from './reportui.js';
import { parseClocks, timeSpent as spentOnMove } from './clocks.js';
import { setupOffline, saveForOffline, checkForUpdate } from './pwa.js';
import { setupMobile, showInList, isTouch } from './mobile.js';

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

const state = {
  game: null,          // { headers, moves: Move[], fens: string[] }
  results: [],         // engine result per mainline position
  records: [],         // classification per mainline move
  ply: 0,              // 0 = start position
  variation: null,     // { base, moves: Move[], records: [], idx (>=1) }
  analysing: false,
  gameToken: 0,
  liveToken: 0,
  depth: +(localStorage.getItem('depth') || 16),
  showLines: localStorage.getItem('showLines') !== '0',
  cache: new Map(),    // fen -> engine result
  live: null,          // { fen, lines }
  pov: null,           // the user's colour, when we know it: explanations then say "you"
  book: {},            // epd -> [eco, name, named?]
};

const engine = new Engine();
const play = new Play({
  state, engine, getResult, computeRecord, enrich, showLive: (...a) => {
    puzzles.leave();
    openings.leave();
    showLive(...a);
  },
  renderPosition, renderMoveList,
  renderLive: () => (renderLines(), renderEvalBar()),
  renderClocks: renderHeader,
  review: reviewPlayed,
  openSetup: () => openSetup(),
  okToLeave: () => notebook.okToLeave(),
});
const board = new Board($('#board'), {
  onMove: userMove,
  canMove: (color) => (puzzles.on ? puzzles : openings.on ? openings : play).canMove(color),
  onMarks: (squares, arrows) => notebook.setMarks(squares, arrows),
  // drawings on a game under review are notes; elsewhere a click wipes them
  keepMarks: () => !!state.game && !state.variation && !play.atLive && !studying(),
});
const puzzles = new Puzzles({
  state, board, engine, renderPosition, renderMoveList,
  toast: (text) => notebook.toast(text),
  show: (game, color) => {
    play.leave();
    openings.leave();
    showLive(game, color);
  },
  analyse: (game, color) => {
    setGame(game, color);
    goto(1);
  },
});
const openings = new Openings({
  state, engine, renderAll,
  toast: (text) => notebook.toast(text),
  miniBoard: (...a) => notebook.miniBoard(...a),
  mayLeave: () => mayLeave(),
  openSetup: () => openSetup(positionHere()),
  show: (game, color) => {
    play.leave();
    puzzles.leave();
    openings.leave();
    showLive(game, color);
  },
});
/** Puzzles and openings share the board, but have no game to review or keep notes on. */
const studying = () => puzzles.on || openings.on;
const notebook = new Notebook({
  puzzling: studying,
  state, board, play, current, goto, openLine, renderPosition, renderMoveList,
  openSetup: (start) => openSetup(start),
  openPgn: (pgn, pov, orientation) => {
    if (!loadPgn(pgn, { orientation: pov })) return false;
    if (orientation && orientation !== board.orientation) $('#flip').click();
    return true;
  },
});

const explorer = new Explorer({
  state, engine, openings, getResult, current, renderPosition, renderMoveList, renderGraph, renderAll, runLive,
  badge: badgeHtml,
  toast: (text) => notebook.toast(text),
  mayLeave: () => mayLeave(),
  saved: () => notebook.update(),
  setUp: (use) => starts.openEditor(use, current().fen),
  show: (game) => {
    play.leave();
    puzzles.leave();
    openings.leave();
    showLive(game, null);
  },
});

// ------------------------------------------------------------------ engine

async function getResult(fen, { depth = state.depth, multipv = 2, tag, cancelled, onInfo } = {}) {
  const term = terminalResult(fen);
  if (term) return term;
  const hit = state.cache.get(fen);
  if (hit && hit.depth >= depth && hit.multipv >= multipv) return hit;
  const res = await engine.analyse(fen, { depth, multipv, tag, cancelled, onInfo });
  if (res.cancelled) return null;
  res.depth = res.lines.length ? Math.min(...res.lines.map((l) => l.depth)) : 0;
  // with fewer legal moves than lines asked for, a full search still counts as complete
  res.multipv = res.lines.length === legalMoveCount(fen) ? 500 : res.lines.length;
  if (!hit || res.depth >= hit.depth) state.cache.set(fen, res);
  return res;
}

// ------------------------------------------------------------------ game

/** Returns whether the game was loaded. */
function loadPgn(pgn, { orientation } = {}) {
  if (!notebook.okToLeave()) return false;
  const chess = new Chess();
  try {
    chess.loadPgn(pgn.trim());
  } catch (e) {
    try {
      // maybe it's a bare FEN
      const c = new Chess(pgn.trim());
      explorer.start({ fen: c.fen() }); // nothing to review, so a board to try things on
      return true;
    } catch {
      alert('Could not read that PGN: ' + e.message);
      return false;
    }
  }
  const moves = chess.history({ verbose: true });
  const fens = moves.length ? [moves[0].before, ...moves.map((m) => m.after)] : [chess.fen()];
  const headers = chess.getHeaders();
  setGame({ headers, moves, fens, ...parseClocks(chess, moves, headers), notes: parseNotes(pgn, moves) }, orientation);
  return true;
}

/** Clock state at mainline ply p: remaining time for each side, plus time spent on the move into p. */
function clockAt(p) {
  const g = state.game;
  if (!g || !g.clocks) return null;
  if (play.on && p === g.moves.length) return play.clock();
  const base = g.tc ? g.tc.base : null;
  const left = { w: base, b: base };
  for (let i = 0; i < p; i++) if (g.clocks[i] != null) left[g.moves[i].color] = g.clocks[i];
  return left;
}

function timeSpent(i) {
  return spentOnMove(state.game?.clocks, state.game?.tc, i);
}

function fmtClock(sec) {
  if (sec == null) return '';
  if (sec < 20) return `0:${sec.toFixed(1).padStart(4, '0')}`;
  sec = Math.floor(sec);
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = String(sec % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}

function fmtSpent(sec) {
  if (sec == null) return '';
  if (sec < 10) return sec.toFixed(1) + 's';
  if (sec < 60) return Math.round(sec) + 's';
  return `${Math.floor(sec / 60)}m${String(Math.round(sec % 60)).padStart(2, '0')}s`;
}

function setGame(game, orientation) {
  play.leave();
  puzzles.leave();
  openings.leave();
  resetGame(game, orientation);
  analyseGame();
}

/** Show a game that is being played now: like setGame, but nothing gets analysed unless the coach asks. */
function showLive(game, orientation) {
  resetGame(game, orientation);
  state.ply = game.moves.length;
  state.analysing = false;
}

/** From a finished game against the bot to its full review. */
function reviewPlayed() {
  play.leave();
  state.gameToken++;
  state.results = [];
  state.records = [];
  goto(0);
  analyseGame();
}

function resetGame(game, orientation) {
  state.gameToken++;
  engine.stop();
  state.game = game;
  notebook.reset();
  state.pov = orientation || null;
  state.live = null;
  state.results = [];
  state.records = [];
  state.variation = null;
  state.ply = 0;
  board.orientation = orientation || 'w';
  $('#import-dialog').close();
  $('#play-dialog').close();
  $('#empty').hidden = true;
  $('#review').hidden = false;
  renderAll();
}

async function analyseGame() {
  const token = state.gameToken;
  const { fens, moves } = state.game;
  state.analysing = true;
  engine.newGame();
  const t0 = performance.now();
  for (let i = 0; i < fens.length; i++) {
    const res = await getResult(fens[i], { depth: state.depth, multipv: 2, cancelled: () => token !== state.gameToken });
    if (token !== state.gameToken) return;
    state.results[i] = res;
    if (i > 0) computeRecord(i - 1);
    const pct = Math.round(((i + 1) / fens.length) * 100);
    $('#progress').style.width = pct + '%';
    $('#progress-text').textContent = `Analysing… ${i + 1}/${fens.length} positions`;
    renderGraph();
    renderMoveList();
    if (state.ply === i || state.ply === i + 1) renderPosition();
  }
  state.analysing = false;
  const secs = ((performance.now() - t0) / 1000).toFixed(1);
  $('#progress-text').textContent = `Analysis complete · depth ${state.depth} · ${secs}s`;
  renderAll();
}

function computeRecord(k) {
  const { moves, fens } = state.game;
  state.records[k] = evaluateMove({
    fenBefore: fens[k],
    move: moves[k],
    resBefore: state.results[k],
    resAfter: state.results[k + 1],
    prev: state.records[k - 1],
    book: bookAt(state.book, fens, k + 1),
  });
}

// ------------------------------------------------------------------ navigation

function current() {
  const v = state.variation;
  if (v) {
    const move = v.moves[v.idx - 1];
    const fenBefore = v.idx === 1 ? state.game.fens[v.base] : v.moves[v.idx - 2].after;
    return { fen: move.after, fenBefore, prevMove: v.idx === 1 ? state.game.moves[v.base - 1] : v.moves[v.idx - 2], move, rec: v.records[v.idx - 1], prev: v.idx === 1 ? state.records[v.base - 1] : v.records[v.idx - 2], inVar: true };
  }
  const p = state.ply;
  if (!state.game) return { fen: new Chess().fen() };
  if (p === 0) return { fen: state.game.fens[0] };
  return { fen: state.game.fens[p], fenBefore: state.game.fens[p - 1], prevMove: state.game.moves[p - 2], move: state.game.moves[p - 1], rec: state.records[p - 1], prev: state.records[p - 2] };
}

function goto(ply) {
  if (!state.game) return;
  state.variation = null;
  state.ply = Math.max(0, Math.min(state.game.moves.length, ply));
  renderPosition();
  renderMoveList();
  renderGraph();
}

function step(d) {
  const v = state.variation;
  if (v) {
    const idx = v.idx + d;
    if (idx < 1) return goto(v.base);
    v.idx = Math.min(v.moves.length, idx);
    renderPosition();
    return;
  }
  goto(state.ply + d);
}

function nextKeyMoment(dir = 1) {
  const recs = state.records;
  for (let p = state.ply + dir; p >= 1 && p <= recs.length; p += dir) {
    const r = recs[p - 1];
    if (r && (BAD.has(r.cls) || r.cls === 'brilliant' || r.cls === 'great')) return goto(p);
  }
}

function userMove({ from, to, promotion }) {
  if (puzzles.on) return puzzles.userMove({ from, to, promotion });
  if (openings.on) return openings.userMove({ from, to, promotion });
  if (play.on && !play.exploring) return play.userMove({ from, to, promotion });
  if (explorer.on) return explorer.userMove({ from, to, promotion });
  const cur = current();
  const c = new Chess(cur.fen);
  let m;
  try {
    m = c.move({ from, to, promotion });
  } catch {
    return;
  }
  // Playing the game move just advances along the main line.
  if (!state.variation && state.game && state.game.moves[state.ply] && state.game.moves[state.ply].lan === m.lan) return goto(state.ply + 1);
  startVariation(cur, [m]);
}

/** Start (or extend) an exploration line from the current view. */
function startVariation(cur, newMoves) {
  if (!state.game) return;
  if (state.variation) {
    const v = state.variation;
    v.moves = v.moves.slice(0, v.idx).concat(newMoves);
    v.records = v.records.slice(0, v.idx);
    v.idx = v.idx + 1;
  } else {
    state.variation = { base: state.ply, moves: newMoves, records: [], idx: 1 };
  }
  renderPosition();
}

function playLine(fen, pv, fromBefore) {
  // Show a line (best move / threat) as an exploration variation.
  const moves = pvMoves(fen, pv, 12);
  if (!moves.length) return;
  if (fromBefore) {
    // line starts from the position *before* the current move
    if (state.variation) {
      const v = state.variation;
      v.idx -= 1;
      if (v.idx < 1) {
        state.variation = null;
        state.ply = v.base;
      }
    } else state.ply -= 1;
  }
  if (state.variation) {
    const v = state.variation;
    v.moves = v.moves.slice(0, v.idx).concat(moves);
    v.records = v.records.slice(0, v.idx);
    v.idx += 1;
  } else {
    state.variation = { base: state.ply, moves, records: [], idx: 1 };
  }
  renderPosition();
  renderMoveList();
}

/** Show a side line (moves as uci) that starts from mainline position `base`, at its idx-th move. */
function openLine(base, ucis, idx) {
  const moves = pvMoves(state.game.fens[base], ucis);
  if (!moves.length) return;
  state.variation = { base, moves, records: [], idx: Math.min(idx, moves.length) };
  renderPosition();
  renderMoveList();
}

/** What may be shown right now: during a game that depends on the help the user chose. */
function helpNow() {
  if (!play.on) return { rate: true, tell: true, judge: true };
  const { feedback, advice, evalbar, lines } = play.aids;
  // moves already played can be looked back on, except the one the coach asks to try again
  const retry = play.s.phase === 'paused' && state.ply >= state.game.moves.length && !play.s.notes.move?.arrow;
  const tell = state.variation && play.exploring ? !!advice && !retry : !retry;
  return { rate: !play.exploring || !!feedback, tell, judge: !play.exploring || !!(feedback || evalbar || lines) };
}

async function ensureVarRecord() {
  const v = state.variation;
  if (!v || v.records[v.idx - 1]) return;
  const i = v.idx;
  const cur = current();
  const depth = Math.min(state.depth, 16);
  const opts = { depth, multipv: 2, tag: 'var', cancelled: () => state.variation !== v };
  const resBefore = await getResult(cur.fenBefore, opts);
  const resAfter = await getResult(cur.fen, opts);
  if (state.variation !== v || !resBefore || !resAfter) return;
  const line = state.game.fens.slice(0, v.base + 1).concat(v.moves.slice(0, i).map((m) => m.after));
  v.records[i - 1] = evaluateMove({ fenBefore: cur.fenBefore, move: cur.move, resBefore, resAfter, prev: cur.prev, book: bookAt(state.book, line, line.length - 1) });
  if (state.variation === v && v.idx === i) renderPosition();
}

// ------------------------------------------------------------------ live engine lines

async function runLive() {
  const token = ++state.liveToken;
  engine.stop('live');
  if (studying()) return renderLines(); // no peeking
  const exploring = play.exploring && play.aids.lines;
  if (play.on && !exploring) return renderLines(); // the coach runs its own analysis
  const cur = current();
  if (!(exploring || state.showLines) || state.analysing || !state.game) {
    renderLines();
    return;
  }
  state.live = { fen: cur.fen, lines: [] };
  renderLines();
  const fen = cur.fen;
  const res = await getResult(fen, {
    depth: explorer.on ? Math.max(22, state.depth) : 22,
    multipv: 3,
    tag: 'live',
    cancelled: () => token !== state.liveToken,
    onInfo: (lines) => {
      if (token !== state.liveToken) return;
      state.live = { fen, lines: lines.slice() };
      renderLines();
      renderEvalBar();
      if (explorer.on) board.setArrows(explorer.arrows());
    },
  });
  if (res && res.lines && token === state.liveToken) {
    state.live = { fen, lines: res.lines };
    renderLines();
    renderEvalBar();
  }
}

// ------------------------------------------------------------------ rendering

function cleanHeaders(h = {}) {
  const out = {};
  for (const [k, v] of Object.entries(h)) if (v && v !== '?' && v !== '????.??.??') out[k] = v;
  return out;
}

function renderAll() {
  document.body.classList.toggle('playing', play.on || studying());
  document.body.classList.toggle('puzzling', studying());
  document.body.classList.toggle('exploring', explorer.on);
  renderHeader();
  renderPosition();
  renderMoveList();
  renderGraph();
  renderSummary();
}

const PIECE_VALUE = { p: 1, n: 3, b: 3, r: 5, q: 9 };
const PIECE_NAME = { p: 'Pawn', n: 'Knight', b: 'Bishop', r: 'Rook', q: 'Queen' };
const START_COUNT = { p: 8, n: 2, b: 2, r: 2, q: 1 };
const GLYPHS = { p: '♟', n: '♞', b: '♝', r: '♜', q: '♛' };

/** Count pieces on the board -> captured lists and material totals for both sides. */
function materialInfo(fen) {
  const count = { w: { p: 0, n: 0, b: 0, r: 0, q: 0 }, b: { p: 0, n: 0, b: 0, r: 0, q: 0 } };
  for (const ch of fen.split(' ')[0]) {
    const t = ch.toLowerCase();
    if (t in START_COUNT) count[ch === t ? 'b' : 'w'][t]++;
  }
  const total = (c) => Object.entries(count[c]).reduce((s, [t, n]) => s + n * PIECE_VALUE[t], 0);
  // captured[c] = enemy pieces that side c has taken (promotions can make counts exceed the start; clamp)
  const captured = { w: {}, b: {} };
  for (const c of ['w', 'b']) {
    const enemy = other(c);
    for (const t of ['q', 'r', 'b', 'n', 'p']) captured[c][t] = Math.max(0, START_COUNT[t] - count[enemy][t]);
  }
  return { captured, total: { w: total('w'), b: total('b') } };
}

function capturedHtml(mat, color) {
  const enemy = other(color);
  let html = '<span class="captured">';
  for (const t of ['p', 'n', 'b', 'r', 'q']) {
    const n = mat.captured[color][t];
    if (!n) continue;
    const title = `${n} ${PIECE_NAME[t]}${n > 1 ? 's' : ''} captured · worth ${PIECE_VALUE[t]} each (${n * PIECE_VALUE[t]} total)`;
    html += `<span class="cap-group" title="${title}">`;
    for (let i = 0; i < n; i++) {
      html +=
        board.pieceSet === 'glyph'
          ? `<span class="cap-glyph ${enemy === 'w' ? 'white' : 'black'}">${GLYPHS[t]}&#xFE0E;</span>`
          : `<img class="cap-img" alt="" src="pieces/${board.pieceSet}/${enemy}${t.toUpperCase()}.svg">`;
    }
    html += '</span>';
  }
  const diff = mat.total[color] - mat.total[enemy];
  if (diff > 0) html += `<span class="adv" title="Material: ${mat.total[color]} vs ${mat.total[enemy]} (pawn 1, knight/bishop 3, rook 5, queen 9)">+${diff}</span>`;
  return html + '</span>';
}

function renderHeader() {
  const h = cleanHeaders(state.game?.headers);
  const w = `${h.White || 'White'}${h.WhiteElo ? ` (${h.WhiteElo})` : ''}`;
  const b = `${h.Black || 'Black'}${h.BlackElo ? ` (${h.BlackElo})` : ''}`;
  const top = board.orientation === 'w' ? b : w;
  const bottom = board.orientation === 'w' ? w : b;
  const topColor = board.orientation === 'w' ? 'b' : 'w';
  const botColor = other(topColor);
  const mat = materialInfo(current().fen);
  const ply = state.variation ? state.variation.base : state.ply;
  const clk = clockAt(ply);
  const toMove = state.game ? state.game.fens[ply].split(' ')[1] : 'w';
  const over = state.game && ply === state.game.moves.length;
  const clockHtml = (c) =>
    clk && clk[c] != null ? `<span class="clock ${c === 'w' ? 'cw' : 'cb'}${!over && toMove === c ? ' active' : ''}${clk[c] < 30 ? ' low' : ''}">${fmtClock(clk[c])}</span>` : '';
  $('#player-top').innerHTML = `<span class="swatch ${topColor === 'w' ? 'white' : 'black'}"></span><span class="pname">${esc(top)}</span>${capturedHtml(mat, topColor)}${clockHtml(topColor)}`;
  $('#player-bottom').innerHTML = `<span class="swatch ${botColor === 'w' ? 'white' : 'black'}"></span><span class="pname">${esc(bottom)}</span>${capturedHtml(mat, botColor)}${clockHtml(botColor)}`;
  const opening = openingName(state.book, state.game?.fens || []) || h.Opening || (h.ECOUrl ? decodeURIComponent(h.ECOUrl.split('/').pop()).replace(/-/g, ' ') : '');
  $('#game-meta').textContent = [h.Event && h.Event !== '?' ? h.Event : '', h.Date && h.Date !== '????.??.??' ? h.Date : '', opening, h.Result]
    .filter(Boolean)
    .join(' · ');
  $('#study-opening').hidden = play.on || studying() || !bookLength(state.book, state.game?.fens || []);
}

function renderPosition() {
  const cur = current();
  const opts = play.atLive ? play.boardOpts() : puzzles.atLive ? puzzles.boardOpts() : openings.on ? openings.boardOpts() : { arrows: [] };
  const help = helpNow();
  if (!cur.inVar && !studying()) opts.marks = state.game?.notes?.[state.ply] || {};
  if (cur.move && !play.atLive && !puzzles.atLive && !openings.on) {
    opts.lastMove = { from: cur.move.from, to: cur.move.to };
    if (cur.rec && help.rate) {
      const c = CLASSES[cur.rec.cls];
      opts.badge = { sq: cur.move.to, sym: c.sym, color: c.color, label: c.label };
      if (help.tell && !explorer.on && cur.rec.bestUci && cur.rec.bestUci !== cur.rec.played)
        opts.arrows.push({ from: cur.rec.bestUci.slice(0, 2), to: cur.rec.bestUci.slice(2, 4), color: '#81b64c' });
    }
  }
  if (explorer.on) opts.arrows = explorer.arrows();
  board.set(cur.fen, opts);
  renderHeader();
  renderEvalBar();
  renderExplanation();
  renderVarBar();
  explorer.renderBook();
  notebook.render();
  $('#to-move').textContent = '';
  if (cur.inVar && !cur.rec && help.judge) {
    // explain the move first; live lines start once it's done (ensureVarRecord re-renders)
    state.liveToken++;
    engine.stop('live');
    ensureVarRecord();
  } else if (!cur.inVar && explorer.todo()) {
    state.liveToken++;
    engine.stop('live');
    renderLines();
    explorer.work();
  } else runLive();
}

function currentEval() {
  if (openings.on) return openings.eval();
  const cur = current();
  if (state.live && state.live.fen === cur.fen && state.live.lines.length) {
    const t = cur.fen.split(' ')[1] === 'w' ? 1 : -1;
    const l = state.live.lines[0];
    return { cp: l.cp == null ? null : l.cp * t, mate: l.mate == null ? null : l.mate * t };
  }
  const res = state.cache.get(cur.fen) || terminalResult(cur.fen);
  return positionEval(res, cur.fen);
}

function renderEvalBar() {
  $('#evalbar').classList.toggle('off', puzzles.on || (openings.on && !openings.showsEval) || (play.on && !play.aids.evalbar));
  // while the bot's move is still being looked at, keep showing the last known evaluation
  const ev = currentEval() || (play.on ? state.lastEval : null);
  state.lastEval = ev;
  const wp = ev ? winPct(ev) : 50;
  const fill = $('#evalbar .white');
  const flipped = board.orientation === 'b';
  $('#evalbar').classList.toggle('flipped', flipped);
  fill.style.setProperty('--white', wp + '%'); // the height, or on a phone the width
  const txt = ev ? formatEval(ev).replace('+', '').replace('−', '') : '';
  const label = $('#evalbar .label');
  label.textContent = txt;
  label.className = 'label ' + (wp >= 50 ? 'on-white' : 'on-black');
}

function badgeHtml(cls, small) {
  const c = CLASSES[cls];
  return `<span class="cbadge${small ? ' small' : ''}" style="background:${c.color}" title="${c.label}">${c.sym}</span>`;
}

/** What would the side to move play in this position? { fen, pv, mate } */
async function idea(chess, depth, cancelled) {
  if (!chess || chess.isGameOver()) return null;
  const fen = chess.fen();
  const line = (await engine.analyse(fen, { depth, multipv: 1, tag: 'idea', cancelled })).lines[0];
  return line ? { fen, pv: line.pv, mate: line.mate } : null;
}

/**
 * Two "what if someone passed" searches that make explanations concrete:
 * - prevented: what the opponent would have done had the mover passed, i.e. what the move stops
 * - threat (bad moves only): what the opponent's best reply threatens next
 */
async function enrich(rec, fenBefore, move, cancelled) {
  rec.enriched = true;
  const reply = BAD.has(rec.cls) && rec.replyPv[0] && pvMoves(move.after, [rec.replyPv[0]])[0];
  // queue both at once, ahead of the long-running engine lines
  [rec.prevented, rec.threat] = await Promise.all([idea(nullMove(fenBefore), 12, cancelled), idea(reply && nullMove(reply.after), 14, cancelled)]);
}

function renderExplanation() {
  const el = $('#explain');
  const cur = current();
  if (!state.game) return (el.innerHTML = '');
  if (puzzles.on) return puzzles.renderPanel(el);
  if (openings.on) return openings.renderPanel(el);
  if (play.atLive) return play.renderPanel(el);
  const help = helpNow();
  if (play.exploring && (!cur.inVar || !help.rate)) {
    el.innerHTML = `<div class="ex-empty">Your game is waiting${play.s.cfg.tc ? ', and the clock is stopped' : ''}.<br>Move the pieces for both sides to try things out. Step back to start from an earlier position.${help.rate ? '' : '<br>Moves aren’t rated, because that help is switched off for this game.'}</div>`;
    return;
  }
  if (play.on && !cur.inVar && !cur.rec) {
    el.innerHTML = `<div class="ex-empty">Looking back at an earlier position.<br><button class="btn small">Back to the game</button></div>`;
    el.querySelector('button').addEventListener('click', () => goto(Infinity));
    return;
  }
  if (!cur.move) {
    if (explorer.on) return (el.innerHTML = explorer.introHtml());
    el.innerHTML = `<div class="ex-empty">Starting position. Use ${isTouch() ? '▶' : '→'} or ${isTouch() ? 'tap' : 'click'} a move to step through the game.</div>`;
    return;
  }
  if (!cur.rec) {
    el.innerHTML = `<div class="ex-empty"><span class="spinner"></span> Analysing ${esc(cur.move.san)}…</div>`;
    return;
  }
  if (!cur.rec.enriched && !state.analysing) {
    const { rec } = cur;
    enrich(rec, cur.fenBefore, cur.move, () => current().rec !== rec).then(() => {
      // skipped because the user moved on: try again next time it's on screen
      if (current().rec === rec) renderExplanation();
      else rec.enriched = false;
    });
  }
  const ex = explainMove({ fenBefore: cur.fenBefore, move: cur.move, rec: cur.rec, prev: cur.prev, prevMove: cur.prevMove, threat: cur.rec.threat, prevented: cur.rec.prevented, pov: state.pov, spoil: help.tell });
  const details = moveDetails({ fenBefore: cur.fenBefore, move: cur.move, rec: cur.rec, threat: cur.rec.threat, prevented: cur.rec.prevented }).filter((r) => help.tell || !r.spoiler);
  const plans = [...new Set([state.pov || cur.move.color, other(state.pov || cur.move.color)])].map((side) => [side, planFor(cur.fen, side, 2)]).filter(([, list]) => list.length);
  const c = CLASSES[ex.cls];
  el.innerHTML = `
    <div class="ex-head" style="--c:${c.color}">
      ${badgeHtml(ex.cls)}
      <div class="ex-title">${esc(ex.title)}</div>
      <div class="ex-eval" title="Evaluation: best possible → after this move">${esc(ex.evalText)}</div>
    </div>
    <ul class="ex-points">${ex.points.map((p) => `<li>${esc(p)}</li>`).join('')}</ul>
    <div class="ex-lines">
      ${ex.best ? `<button class="line-btn best" data-act="best"><b>Best:</b> ${esc(ex.best.line)}</button>` : ''}
      ${ex.threat ? `<button class="line-btn threat" data-act="threat"><b>Opponent's reply:</b> ${esc(ex.threat.line)}</button>` : ''}
    </div>
    ${plans.length ? `<details class="plans"${localStorage.getItem('plans') === '0' ? '' : ' open'}><summary>What to aim for from here</summary>${plans.map(([side, list]) => `<p><b>${side === state.pov ? 'You' : colorName(side)}:</b> ${esc(list.join('; '))}.</p>`).join('')}</details>` : ''}
    <details class="more"${localStorage.getItem('more') === '1' ? ' open' : ''}><summary>More detail</summary>
      ${detailRows(details)}
      <h4>The position after ${esc(cur.move.san)}</h4>
      ${detailRows(positionOverview(cur.fen, state.pov))}
    </details>
    ${cur.inVar ? `<div class="ex-note">${explorer.on ? 'Only a preview. Press “Keep this line”, or just play on from here, to add it to your moves.' : 'A side line: this move was not played in the game.'}</div>` : timeNote()}
  `;
  el.querySelector('.plans')?.addEventListener('toggle', (e) => localStorage.setItem('plans', e.target.open ? '1' : '0'));
  el.querySelector('.more').addEventListener('toggle', (e) => localStorage.setItem('more', e.target.open ? '1' : '0'));
  el.querySelectorAll('.more [data-row]').forEach((b) => b.addEventListener('click', () => playLine(cur.fenBefore, details[+b.dataset.row].pv, true)));
  el.querySelector('[data-act=best]')?.addEventListener('click', () => playLine(cur.fenBefore, cur.rec.bestPv, true));
  el.querySelector('[data-act=threat]')?.addEventListener('click', () => playLine(cur.fen, cur.rec.replyPv, false));
}

/** Rows of the "More detail" sections; lines that can be played out are buttons. */
function detailRows(rows) {
  return `<dl>${rows.map((r, i) => `<dt>${esc(r.label)}</dt><dd>${r.pv ? `<button class="mlink" data-row="${i}" title="Play this line on the board">${esc(r.text)}</button>` : esc(r.text)}</dd>`).join('')}</dl>`;
}

function timeNote() {
  const i = state.ply - 1;
  const spent = timeSpent(i);
  if (spent == null) return '';
  const left = state.game.clocks[i];
  const rushed = spent < 3 && BAD.has(state.records[i]?.cls) ? ' — a quick move; a few more seconds might have found the problem' : '';
  return `<div class="ex-time">⏱ ${fmtSpent(spent)} spent on this move · ${fmtClock(left)} left${rushed}</div>`;
}

function renderVarBar() {
  const v = state.variation;
  const bar = $('#varbar');
  const explore = $('#explore');
  explore.disabled = !play.canExplore;
  explore.classList.toggle('on', !!play.exploring);
  $('#var-title').textContent = play.exploring ? 'Exploring' : explorer.on ? 'Preview' : 'Side line';
  $('#var-keep').hidden = !v;
  $('#var-keep').textContent = explorer.on ? 'Keep this line' : 'Add to notes';
  $('#var-exit').innerHTML = `${explorer.on ? 'Back' : 'Back to game'}<span class="keys"> (Esc)</span>`;
  $('#varmoves').innerHTML = '';
  if (!v && play.exploring) {
    bar.hidden = false;
    return;
  }
  if (!v) {
    bar.hidden = true;
    return;
  }
  bar.hidden = false;
  const startFen = state.game.fens[v.base];
  const parts = [];
  let num = +startFen.split(' ')[5];
  let turn = startFen.split(' ')[1];
  v.moves.forEach((m, i) => {
    const label = turn === 'w' ? `${num}. ${m.san}` : i === 0 ? `${num}… ${m.san}` : m.san;
    parts.push(`<button class="vmove${i + 1 === v.idx ? ' cur' : ''}" data-i="${i + 1}">${esc(label)}</button>`);
    if (turn === 'b') num++;
    turn = turn === 'w' ? 'b' : 'w';
  });
  $('#varmoves').innerHTML = parts.join('');
  $('#varmoves').querySelectorAll('.vmove').forEach((b) =>
    b.addEventListener('click', () => {
      v.idx = +b.dataset.i;
      renderPosition();
    })
  );
}

function renderLines() {
  const el = $('#lines');
  if (studying() || (play.on ? !play.aids.lines : !state.showLines)) {
    el.innerHTML = '';
    return;
  }
  if (state.analysing) {
    el.innerHTML = '<div class="muted small">Engine lines appear once the game analysis finishes.</div>';
    return;
  }
  const cur = current();
  if (!state.live || state.live.fen !== cur.fen || (explorer.on && !state.live.lines.length)) {
    el.innerHTML = explorer.on ? `<div class="muted small">${new Chess(cur.fen).isGameOver() ? 'The game is over here.' : '<span class="spinner"></span> Looking for the best moves…'}</div>` : '';
    return;
  }
  const t = cur.fen.split(' ')[1] === 'w' ? 1 : -1;
  el.innerHTML = state.live.lines
    .map((l) => {
      const ev = { cp: l.cp == null ? null : l.cp * t, mate: l.mate == null ? null : l.mate * t };
      const moves = pvMoves(cur.fen, l.pv, 10);
      return `<div class="eline" data-mpv="${l.multipv}"><span class="ev ${winPct(ev) >= 50 ? 'w' : 'b'}">${formatEval(ev)}</span><span class="pv">${esc(formatLine(cur.fen, moves))}</span></div>`;
    })
    .join('') + (state.live.lines[0] ? `<div class="muted small">depth ${state.live.lines[0].depth}</div>` : '');
  el.querySelectorAll('.eline').forEach((d) =>
    d.addEventListener('click', () => {
      const l = state.live.lines.find((x) => x.multipv === +d.dataset.mpv);
      if (l) playLine(cur.fen, l.pv, false);
    })
  );
}

function renderMoveList() {
  const el = $('#moves');
  if (!state.game) return;
  if (explorer.on) return explorer.renderMoves(el);
  const { moves, fens } = state.game;
  const startNum = +fens[0].split(' ')[5] || 1;
  const blackFirst = fens[0].split(' ')[1] === 'b';
  let html = '';
  const cell = (i) => {
    if (i < 0 || i >= moves.length) return '<span class="mv empty"></span>';
    const r = state.records[i];
    const isCur = !state.variation && state.ply === i + 1;
    const spent = timeSpent(i);
    const t = spent != null ? `<span class="spent" title="Time spent on this move">${fmtSpent(spent)}</span>` : '';
    const n = state.game.notes?.[i + 1];
    const mine = n ? `${n.nag ? `<span class="nag">${n.nag}</span>` : ''}${n.text || n.lines?.length || Object.keys({ ...n.squares, ...n.arrows }).length ? `<span class="noted" title="${esc(n.text || 'Has notes')}">✎</span>` : ''}` : '';
    return `<span class="mv${isCur ? ' cur' : ''}" data-ply="${i + 1}">${r ? badgeHtml(r.cls, true) : ''}${esc(moves[i].san)}${mine}${t}</span>`;
  };
  const offset = blackFirst ? 1 : 0;
  const total = moves.length + offset;
  for (let row = 0; row * 2 < total; row++) {
    const wi = row * 2 - offset;
    html += `<div class="mrow"><span class="num">${startNum + row}.</span>${cell(wi)}${cell(wi + 1)}</div>`;
  }
  el.innerHTML = html;
  el.querySelectorAll('.mv[data-ply]').forEach((n) => n.addEventListener('click', () => goto(+n.dataset.ply)));
  showInList(el, el.querySelector('.mv.cur'));
}

function renderGraph() {
  const svg = $('#graph');
  if (!state.game) return;
  const n = state.game.fens.length - 1;
  const W = 600;
  const H = 90;
  const xs = (i) => (n ? (i / n) * W : 0);
  const pts = [];
  for (let i = 0; i <= n; i++) {
    const r = state.results[i];
    if (!r) break;
    const wp = winPct(positionEval(r, state.game.fens[i]));
    pts.push([xs(i), H - (wp / 100) * H]);
  }
  let html = `<rect x="0" y="0" width="${W}" height="${H}" class="g-bg"/>`;
  if (pts.length) {
    const d = `M0,${H} ` + pts.map(([x, y]) => `L${x.toFixed(1)},${y.toFixed(1)}`).join(' ') + ` L${pts[pts.length - 1][0].toFixed(1)},${H} Z`;
    html += `<path d="${d}" class="g-white"/>`;
  }
  html += `<line x1="0" y1="${H / 2}" x2="${W}" y2="${H / 2}" class="g-mid"/>`;
  state.records.forEach((r, k) => {
    if (!r || !(BAD.has(r.cls) || r.cls === 'brilliant' || r.cls === 'great')) return;
    const p = pts[k + 1];
    if (p) html += `<circle cx="${p[0]}" cy="${p[1]}" r="4" fill="${CLASSES[r.cls].color}" stroke="#222" stroke-width="1"><title>${esc(state.game.moves[k].san)} — ${CLASSES[r.cls].label}</title></circle>`;
  });
  const cx = xs(state.variation ? state.variation.base : state.ply);
  html += `<line x1="${cx}" y1="0" x2="${cx}" y2="${H}" class="g-cursor"/>`;
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.innerHTML = html;
}

function renderSummary() {
  const el = $('#summary');
  if (!state.game || explorer.on) return;
  const h = cleanHeaders(state.game.headers);
  const done = !state.analysing && state.records.length === state.game.moves.length;
  const acc = (c) => {
    const a = gameAccuracy(state.records, c);
    return a == null ? '–' : a.toFixed(1);
  };
  const counts = { w: {}, b: {} };
  state.records.forEach((r) => r && (counts[r.color][r.cls] = (counts[r.color][r.cls] || 0) + 1));
  const rows = CLASS_ORDER.filter((k) => k !== 'forced')
    .map(
      (k) => `<tr class="crow" data-cls="${k}"><td class="cw">${counts.w[k] || 0}</td><td class="cl">${badgeHtml(k, true)} ${CLASSES[k].label}</td><td class="cb">${counts.b[k] || 0}</td></tr>`
    )
    .join('');
  el.innerHTML = `
    <div class="acc">
      <div><div class="acc-name">${esc(h.White || 'White')}</div><div class="acc-val w">${acc('w')}</div></div>
      <div class="acc-label">Accuracy${done ? '' : '<br><span class="muted small">(so far)</span>'}</div>
      <div><div class="acc-name">${esc(h.Black || 'Black')}</div><div class="acc-val b">${acc('b')}</div></div>
    </div>
    ${done && !play.on && !studying() ? eloHtml(h) : ''}
    <table class="counts">${rows}</table>
    ${done && !play.on && !studying() ? coachNotes() : ''}
  `;
  el.querySelectorAll('[data-goto]').forEach((b) => b.addEventListener('click', () => goto(+b.dataset.goto)));
  el.querySelector('.elo-why')?.addEventListener('toggle', (e) => localStorage.setItem('eloWhy', e.target.open ? '1' : '0'));
  // clicking a category jumps to the next move of that type
  el.querySelectorAll('.crow').forEach((tr) =>
    tr.addEventListener('click', () => {
      const cls = tr.dataset.cls;
      const recs = state.records;
      for (let i = 0; i < recs.length; i++) {
        const p = ((state.ply + i) % recs.length) + 1;
        if (recs[p - 1]?.cls === cls) return goto(p);
      }
    })
  );
}

/** The level each side played at, and the moves that decided it. */
function eloHtml(h) {
  if (!state.ratingModel) return '';
  const { game, results } = state;
  const { moves, fens } = game;
  // worked out once per analysis: this runs again on every change of screen
  if (state.level?.records !== state.records || state.level.of !== moves.length) {
    state.level = {
      records: state.records,
      of: moves.length,
      ...playedLike(state.ratingModel, moves, fens.map((f, i) => positionEval(results[i], f)), { control: game.headers.TimeControl, legal: (k) => legalMoveCount(fens[k]) }),
    };
  }
  const level = state.level;
  if (!level.w && !level.b) return '';
  const lichess = /lichess\.org/.test(`${game.headers.Site} ${game.headers.Link}`);
  const show = (c) => (level[c] ? String(Math.round((lichess ? level[c].elo : chesscomElo(level[c].elo)) / 10) * 10) : '–');
  const label = (k) => `${fens[k].split(' ')[5]}${moves[k].color === 'w' ? '.' : '…'} ${moves[k].san}`;
  const links = (list) => list.map((m) => `<button class="mlink" data-goto="${m.k + 1}">${esc(label(m.k))}</button>`).join(' ');
  const why = (c) => {
    if (!level[c]) return '';
    const by = level[c].moves.slice().sort((a, b) => b.by - a.by);
    const up = by.filter((m) => m.by >= 10).slice(0, 4);
    const down = by.filter((m) => m.by <= -10).slice(-4).reverse();
    const rows = [up.length ? `<li>Raised it most: ${links(up)}</li>` : '', down.length ? `<li>Lowered it most: ${links(down)}</li>` : ''].join('');
    return rows ? `<h3>${esc(h[c === 'w' ? 'White' : 'Black'] || colorName(c))}</h3><ul class="notes">${rows}</ul>` : '';
  };
  return `<div class="acc elo">
      <div class="acc-val w">${show('w')}</div>
      <div class="acc-label">Estimated Elo</div>
      <div class="acc-val b">${show('b')}</div>
    </div>
    <details class="elo-why"${localStorage.getItem('eloWhy') === '1' ? ' open' : ''}><summary>What decided the Elo</summary>
      <p class="muted small">How well this game was played, not the player's real rating. Each move is compared with what players of every level do in positions like it, so a slip in a hard position costs less than the same slip in an easy one. On the ${lichess ? 'lichess' : 'chess.com'} scale.${level.w && level.b ? '' : ' A dash means too few moves to say.'}</p>
      ${why('w')}${why('b')}
    </details>`;
}

/** What a coach would say after the game: recurring kinds of mistakes, weakest phase, turning point. */
function coachNotes() {
  const { moves, fens } = state.game;
  const label = (k) => `${fens[k].split(' ')[5]}${moves[k].color === 'w' ? '.' : '…'} ${moves[k].san}`;
  const link = (k) => `<button class="mlink" data-goto="${k + 1}">${esc(label(k))}</button>`;
  const phase = (k) => {
    const heavy = fens[k].split(' ')[0].replace(/[^nbrqNBRQ]/g, '').split('').reduce((s, ch) => s + PIECE_VALUE[ch.toLowerCase()], 0);
    return heavy <= 26 ? 'endgame' : k < 20 ? 'opening' : 'middlegame';
  };
  let html = '';
  for (const c of state.pov ? [state.pov] : ['w', 'b']) {
    const mine = state.records.map((r, k) => ({ r, k })).filter((x) => x.r?.color === c);
    if (mine.length < 5) continue;
    const themes = {};
    for (const { r, k } of mine) {
      if (!BAD.has(r.cls)) continue;
      r.theme ||= explainMove({ fenBefore: fens[k], move: moves[k], rec: r, prev: state.records[k - 1], prevMove: moves[k - 1] }).theme || 'quiet';
      (themes[r.theme] ||= []).push(k);
    }
    const points = [];
    const total = Object.values(themes).reduce((n, l) => n + l.length, 0);
    const ranked = Object.entries(themes).sort((a, b) => b[1].length - a[1].length);
    if (!total) points.push('No real mistakes in this game.');
    for (const [t, list] of ranked.slice(0, 2)) points.push(`${list.length} of ${total} slip${total > 1 ? 's' : ''} came from <b>${THEMES[t]}</b>: ${list.slice(0, 5).map(link).join(' ')}`);
    const phases = ['opening', 'middlegame', 'endgame'].map((p) => ({ p, list: mine.filter((x) => phase(x.k) === p && x.r.cls !== 'book') })).filter((x) => x.list.length >= 4).map((x) => ({ p: x.p, acc: gameAccuracy(x.list.map((y) => y.r), c) })).sort((a, b) => a.acc - b.acc);
    if (phases.length > 1 && phases[phases.length - 1].acc - phases[0].acc >= 5) points.push(`Weakest phase: the ${phases[0].p} (${phases[0].acc.toFixed(0)}% accuracy). Strongest: the ${phases[phases.length - 1].p} (${phases[phases.length - 1].acc.toFixed(0)}%).`);
    const worst = mine.filter((x) => x.r.loss >= 15).sort((a, b) => b.r.loss - a.r.loss)[0];
    if (worst) points.push(`The move that cost the most: ${link(worst.k)}`);
    const fine = mine.filter((x) => x.r.cls === 'brilliant' || x.r.cls === 'great')[0];
    if (fine) points.push(`Worth remembering: ${link(fine.k)}`);
    html += `<h3>${state.pov ? 'Notes on your game' : `Notes for ${colorName(c)}`}</h3><ul class="notes">${points.map((p) => `<li>${p}</li>`).join('')}</ul>`;
  }
  return html;
}

// ------------------------------------------------------------------ playing

const starts = new StartPicker({ miniBoard: (...a) => notebook.miniBoard(...a), bookmarks: () => notebook.starts(), here: positionHere });

/** The position on the board as a place to start from, with the moves that led to it. */
function positionHere() {
  if (!state.game) return null;
  const { variation: v, ply } = state;
  const moves = [...state.game.moves.slice(0, v ? v.base : ply), ...(v ? v.moves.slice(0, v.idx) : [])];
  const last = moves[moves.length - 1];
  return { fen: state.game.fens[0], moves: moves.map((m) => m.lan), name: last ? `the position after ${formatLine(last.before, [last])}` : 'this position' };
}

function openSetup(start = null) {
  const dlg = $('#play-dialog');
  const saved = unfinishedGame();
  $('#play-resume').hidden = !saved || play.on;
  if (saved) $('#play-resume').textContent = `Resume your game against ${COACHES[saved.cfg.coach]?.name || 'the bot'} (move ${Math.floor(saved.moves.length / 2) + 1})`;
  starts.open(start);
  if (!dlg.open) dlg.showModal();
}

function setupPlayDialog() {
  const dlg = $('#play-dialog');
  const form = $('#play-form');
  const cfg = { color: 'w', elo: 800, coach: 'nora', tc: '', help: '1', ...JSON.parse(localStorage.getItem('play:setup') || '{}') };
  const aids = { ...DEFAULT_AIDS, ...JSON.parse(localStorage.getItem('play:aids') || '{}') };
  $('#coach-pick').innerHTML = Object.entries(COACHES)
    .map(([id, c]) => `<label><input type="radio" name="coach" value="${id}"><span class="avatar" style="background:${c.color}"><img alt="" src="pieces/cburnett/${c.piece}.svg"></span><b>${c.name}</b><span class="muted small">${c.about}</span></label>`)
    .join('');
  $('#aid-pick').innerHTML = Object.entries(AIDS)
    .map(([k, [label, info]]) => `<label><input type="checkbox" name="aid" value="${k}"><span>${label}<br><span class="muted small">${info}</span></span></label>`)
    .join('');
  for (const [k, v] of Object.entries(cfg)) if (form.elements[k]) form.elements[k].value = v;
  const sync = () => {
    $('#elo-out').textContent = `${form.elo.value} · ${levelName(+form.elo.value)}`;
    $('#aid-pick').hidden = form.elements.help.value !== '1';
    $('#voice-pick').hidden = $('#aid-pick').hidden || !form.querySelector('[value=voice]').checked;
  };
  const showVoices = () => {
    const list = voices();
    const best = chooseVoice(list);
    $('#voice-choice').innerHTML = best || list.length ? `<option value="">Best on this device${best ? ` (${esc(best.name)})` : ''}</option>${list.map((v) => `<option value="${esc(v.voiceURI)}">${esc(v.name)} · ${esc(v.lang)}${v.localService ? '' : ' · online'}</option>`).join('')}` : '<option value="">No usable voice found</option>';
    $('#voice-choice').value = list.some((v) => v.voiceURI === chosenVoice()) ? chosenVoice() : '';
    $('#voice-try').disabled = !list.length;
    $('#voice-hint').textContent = `${/iPhone|iPad|iPod/.test(navigator.userAgent) ? 'For a more natural voice, download one marked Premium or Enhanced in Settings → Accessibility → Read & Speak (Spoken Content on older systems) → Voices, then restart the app.' : /Mac/.test(navigator.userAgent) ? 'For a more natural voice, download one marked Premium or Enhanced in System Settings → Accessibility → Read & Speak (Spoken Content on older systems) → System voice, then restart the browser.' : 'More natural voices can be added in your system’s speech settings.'}${list.some((v) => !v.localService) ? ' Voices marked online send the text to the browser’s maker to be spoken.' : ''}`;
  };
  showVoices();
  self.speechSynthesis?.addEventListener?.('voiceschanged', showVoices); // browsers load them late
  $('#voice-choice').addEventListener('change', (e) => setVoice(e.target.value));
  $('#voice-try').addEventListener('click', () => say('Knight takes f6, check. That wins a pawn, but watch your back rank.'));
  form.addEventListener('input', sync);
  document.querySelectorAll('[data-open-play]').forEach((b) =>
    b.addEventListener('click', () => {
      Object.assign(aids, JSON.parse(localStorage.getItem('play:aids') || '{}')); // may have changed during a game
      form.querySelectorAll('[name=aid]').forEach((x) => (x.checked = aids[x.value]));
      sync();
      openSetup();
    })
  );
  form.querySelectorAll('[name=aid]').forEach((x) => (x.checked = aids[x.value]));
  sync();
  $('#close-play').addEventListener('click', () => dlg.close());
  $('#play-resume').addEventListener('click', () => notebook.okToLeave() && play.resume());
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (starts.problem) return alert(starts.problem);
    if (play.on && play.s.phase !== 'over' && state.game.moves.length > play.s.base + 1 && !confirm('Leave the game you are playing now?')) return;
    if (!notebook.okToLeave()) return;
    const f = form.elements;
    const chosen = { color: f.color.value, elo: +f.elo.value, coach: f.coach.value, tc: f.tc.value, help: f.help.value };
    form.querySelectorAll('[name=aid]').forEach((x) => (aids[x.value] = x.checked));
    localStorage.setItem('play:setup', JSON.stringify(chosen));
    localStorage.setItem('play:aids', JSON.stringify(aids));
    const [base, inc] = chosen.tc.split('+').map(Number);
    play.start({ ...chosen, tc: chosen.tc ? { base, inc } : null, help: chosen.help === '1', aids: { ...aids }, start: starts.start });
  });
}

// ------------------------------------------------------------------ import

function relDate(ts) {
  const d = new Date(ts);
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' });
}

async function fetchChessCom(user) {
  const list = $('#games-list');
  list.innerHTML = '<div class="muted"><span class="spinner"></span> Loading games…</div>';
  try {
    const r = await fetch(`https://api.chess.com/pub/player/${encodeURIComponent(user.toLowerCase())}/games/archives`);
    if (!r.ok) throw new Error(r.status === 404 ? 'User not found' : 'HTTP ' + r.status);
    const { archives } = await r.json();
    const recent = (archives || []).slice(-2).reverse();
    let games = [];
    for (const a of recent) {
      const [y, m] = a.split('/').slice(-2);
      const gr = await fetch(`https://api.chess.com/pub/player/${encodeURIComponent(user.toLowerCase())}/games/${y}/${m}`);
      if (gr.ok) games = games.concat((await gr.json()).games || []);
    }
    games = games.filter((g) => g.pgn && (g.rules || 'chess') === 'chess').sort((a, b) => b.end_time - a.end_time);
    saveGameList('chesscom', user,
      games.map((g) => {
        const meWhite = g.white.username.toLowerCase() === user.toLowerCase();
        const me = meWhite ? g.white : g.black;
        const opp = meWhite ? g.black : g.white;
        const res = me.result === 'win' ? 'win' : ['agreed', 'repetition', 'stalemate', 'insufficient', '50move', 'timevsinsufficient'].includes(me.result) ? 'draw' : 'loss';
        return { pgn: g.pgn, orientation: meWhite ? 'w' : 'b', opp: `${opp.username} (${opp.rating})`, res, kind: g.time_class, date: relDate(g.end_time * 1000) };
      })
    );
  } catch (e) {
    showLoadError('chesscom', user, e);
  }
}

async function fetchLichess(user) {
  const list = $('#games-list');
  list.innerHTML = '<div class="muted"><span class="spinner"></span> Loading games…</div>';
  try {
    const r = await fetch(`https://lichess.org/api/games/user/${encodeURIComponent(user)}?max=40&pgnInJson=true&clocks=true&evals=false&opening=true`, {
      headers: { Accept: 'application/x-ndjson' },
    });
    if (!r.ok) throw new Error(r.status === 404 ? 'User not found' : 'HTTP ' + r.status);
    const text = await r.text();
    const games = text.split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((g) => g.variant === 'standard' && g.pgn);
    saveGameList('lichess', user,
      games.map((g) => {
        const wId = g.players.white.user?.name || 'Anonymous';
        const meWhite = wId.toLowerCase() === user.toLowerCase();
        const opp = meWhite ? g.players.black : g.players.white;
        const myColor = meWhite ? 'white' : 'black';
        const res = !g.winner ? 'draw' : g.winner === myColor ? 'win' : 'loss';
        return { pgn: g.pgn, orientation: meWhite ? 'w' : 'b', opp: `${opp.user?.name || (opp.aiLevel ? 'Stockfish lvl ' + opp.aiLevel : 'Anonymous')}${opp.rating ? ` (${opp.rating})` : ''}`, res, kind: g.speed, date: relDate(g.createdAt) };
      })
    );
  } catch (e) {
    showLoadError('lichess', user, e);
  }
}

const listKey = (site, user) => `games:${site}:${user.toLowerCase()}`;

function saveGameList(site, user, games) {
  renderGameList(games);
  try {
    localStorage.setItem(listKey(site, user), JSON.stringify(games.slice(0, 100)));
  } catch (e) {
    console.warn('Could not save the game list', e);
  }
}

/** When offline (or the site is down), fall back to the last list we fetched. */
function showLoadError(site, user, err) {
  const list = $('#games-list');
  const why = navigator.onLine ? err.message : "you're offline";
  const saved = JSON.parse(localStorage.getItem(listKey(site, user)) || 'null');
  if (!saved?.length) {
    list.innerHTML = `<div class="err">Couldn't load games: ${esc(why)}</div>`;
    return;
  }
  renderGameList(saved);
  list.insertAdjacentHTML('afterbegin', `<div class="muted small">Couldn't load new games (${esc(why)}). Showing the last saved list.</div>`);
}

function renderGameList(games, none = 'No recent games found.') {
  const list = $('#games-list');
  if (!games.length) {
    list.innerHTML = `<div class="muted">${none}</div>`;
    return;
  }
  list.innerHTML = games
    .map(
      (g, i) => `<button class="game-item" data-i="${i}">
        <span class="res ${g.res}">${g.res === 'win' ? 'W' : g.res === 'loss' ? 'L' : '½'}</span>
        <span class="opp">vs ${esc(g.opp)}</span>
        <span class="muted small">${esc(g.kind || '')} · ${esc(g.date)}</span>
      </button>`
    )
    .join('');
  list.querySelectorAll('.game-item').forEach((b) =>
    b.addEventListener('click', () => {
      const g = games[+b.dataset.i];
      loadPgn(g.pgn, { orientation: g.orientation });
    })
  );
}

// ------------------------------------------------------------------ wiring

/** Is it all right to replace what is on the board? */
function mayLeave() {
  if (notebook.live && !confirm('Leave the game you are playing? It stays saved, and you can resume it from Play.')) return false;
  return notebook.okToLeave();
}

/** theme: a kind of puzzle to practise; otherwise whatever was chosen last. */
function startPuzzles(theme) {
  if (!mayLeave()) return;
  if (theme) puzzles.data.theme = theme;
  puzzles.next();
}

const report = new ReportScreen({
  state,
  toast: (text) => notebook.toast(text),
  practise: startPuzzles,
  study: (name, color) => openings.study(name, color),
  openGame: (pgn, color, ply) => {
    if (notebook.live && !confirm('Leave the game you are playing? It stays saved, and you can resume it from Play.')) return false;
    if (!loadPgn(pgn, { orientation: color })) return false;
    goto(ply);
    return true;
  },
});

function setupUi() {
  const dlg = $('#import-dialog');
  setupPlayDialog();
  document.querySelectorAll('[data-open-import]').forEach((b) => b.addEventListener('click', () => {
    const tab = $('#import-dialog .tab.active');
    if (['mine', 'bookmarks', 'games'].includes(tab.dataset.tab)) tab.click(); // refresh the list
    dlg.showModal();
  }));
  $('#close-import').addEventListener('click', () => dlg.close());

  document.querySelectorAll('#import-dialog .tab').forEach((t) =>
    t.addEventListener('click', () => {
      document.querySelectorAll('#import-dialog .tab').forEach((x) => x.classList.toggle('active', x === t));
      document.querySelectorAll('.tab-panel').forEach((p) => (p.hidden = p.dataset.tab !== t.dataset.tab));
      if (t.dataset.tab === 'mine') renderGameList(finishedGames().map((g) => ({ ...g, date: relDate(g.time) })), 'Games you finish against the bot are kept here.');
      else if (['bookmarks', 'games'].includes(t.dataset.tab)) notebook.renderList($('#games-list'), t.dataset.tab);
      else $('#games-list').innerHTML = '';
      localStorage.setItem('importTab', t.dataset.tab);
    })
  );
  const savedTab = localStorage.getItem('importTab');
  if (savedTab) document.querySelector(`#import-dialog .tab[data-tab=${savedTab}]`)?.click();

  $('#pgn-load').addEventListener('click', () => loadPgn($('#pgn-input').value));
  for (const site of ['chesscom', 'lichess']) {
    const input = $(`#${site}-user`);
    input.value = localStorage.getItem(site + 'User') || '';
    const go = () => {
      const u = input.value.trim();
      if (!u) return;
      localStorage.setItem(site + 'User', u);
      site === 'chesscom' ? fetchChessCom(u) : fetchLichess(u);
    };
    $(`#${site}-go`).addEventListener('click', go);
    input.addEventListener('keydown', (e) => e.key === 'Enter' && go());
  }

  $('#first').addEventListener('click', () => goto(0));
  $('#prev').addEventListener('click', () => step(-1));
  $('#next').addEventListener('click', () => step(1));
  $('#last').addEventListener('click', () => goto(Infinity));
  $('#key-next').addEventListener('click', () => nextKeyMoment(1));
  $('#key-prev').addEventListener('click', () => nextKeyMoment(-1));
  $('#flip').addEventListener('click', () => {
    board.flip();
    renderHeader();
    renderEvalBar();
  });
  document.querySelectorAll('[data-open-puzzles]').forEach((b) => b.addEventListener('click', () => startPuzzles()));
  $('#study-opening').addEventListener('click', () => openings.studyGame(state.game, state.pov));
  $('#play-here').addEventListener('click', () => openSetup(positionHere()));
  $('#explore').addEventListener('click', () => (play.exploring ? play.stopExploring() : play.explore()));
  $('#var-exit').addEventListener('click', () => play.exploring ? play.stopExploring() : goto(play.on ? Infinity : state.variation ? state.variation.base : state.ply));

  const depthSel = $('#depth');
  depthSel.value = String(state.depth);
  depthSel.addEventListener('change', () => {
    state.depth = +depthSel.value;
    localStorage.setItem('depth', depthSel.value);
    if (state.game) {
      state.gameToken++;
      engine.stop();
      if (explorer.on) return explorer.rateAgain();
      state.results = [];
      state.records = [];
      renderAll();
      analyseGame();
    }
  });
  const pieceSel = $('#piece-set');
  pieceSel.value = localStorage.getItem('pieceSet') || 'cburnett';
  if (!pieceSel.value) pieceSel.value = 'cburnett';
  board.setPieceSet(pieceSel.value);
  pieceSel.addEventListener('change', () => {
    localStorage.setItem('pieceSet', pieceSel.value);
    board.setPieceSet(pieceSel.value);
    renderHeader();
  });
  const themeSel = $('#board-theme');
  themeSel.value = localStorage.getItem('boardTheme') || 'green';
  if (!themeSel.value) themeSel.value = 'green';
  document.body.dataset.board = themeSel.value;
  themeSel.addEventListener('change', () => {
    localStorage.setItem('boardTheme', themeSel.value);
    document.body.dataset.board = themeSel.value;
  });

  const linesChk = $('#show-lines');
  linesChk.checked = state.showLines;
  linesChk.addEventListener('change', () => {
    state.showLines = linesChk.checked;
    localStorage.setItem('showLines', state.showLines ? '1' : '0');
    runLive();
  });

  $('#graph').addEventListener('click', (e) => {
    if (!state.game) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const n = state.game.fens.length - 1;
    goto(Math.round(((e.clientX - rect.left) / rect.width) * n));
  });

  document.addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey || e.target.matches('input, textarea, select') || document.querySelector('dialog[open]')) return;
    if (e.key === 'ArrowLeft') step(-1);
    else if (e.key === 'ArrowRight') step(1);
    else if (e.key === 'ArrowUp' || e.key === 'Home') goto(0);
    else if (e.key === 'ArrowDown' || e.key === 'End') goto(Infinity);
    else if (e.key === 'f') $('#flip').click();
    else if (e.key === 'b') $('#bookmark').click();
    else if (e.key === 'Escape' && (state.variation || play.exploring)) $('#var-exit').click();
    else return;
    e.preventDefault();
  });
}

/** Is something running that stops when a phone turns its screen off? */
let touched = 0;
document.addEventListener('pointerdown', () => (touched = Date.now()), true);
const busy = () => !!report.run || state.analysing || (play.on && play.s.phase !== 'over' && Date.now() - touched < 5 * 60e3);

/** Would reloading lose nothing? */
const idle = () => !state.game && !document.querySelector('dialog[open]');

/** The Update button: looks for a new version, and restarts into it once it is here. */
const updates = {
  restart: null, // set when a new version is ready
  offer(restart) {
    updates.restart = () => {
      sessionStorage.setItem('updated', 'The app is up to date now');
      restart();
    };
    const b = $('#update');
    b.textContent = 'Update';
    b.title = 'A new version is ready: press to restart into it';
    b.classList.add('primary');
  },
  async press() {
    if (updates.restart) return updates.restart();
    const b = $('#update');
    b.disabled = true;
    b.textContent = 'Checking…';
    const found = await checkForUpdate();
    b.disabled = false;
    if (typeof found === 'function') updates.offer(found);
    if (updates.restart) {
      if (idle()) return updates.restart();
      return notebook.toast('The new version is ready. Press Update again to restart the app');
    }
    b.textContent = 'Update';
    if (found === 'local') {
      const text = 'This copy runs from the folder on this computer, so it always has what is in there';
      if (!idle()) return notebook.toast(text);
      sessionStorage.setItem('updated', text);
      return location.reload();
    }
    notebook.toast({ latest: 'You already have the latest version', offline: 'No connection, so there is no way to check right now' }[found] || 'The update didn’t come through. Try again in a moment');
  },
};

async function main() {
  setupUi();
  setupMobile({ fen: () => board.fen, busy });
  const status = (text, short = text) => {
    $('#engine-status').textContent = text;
    $('#install-status').textContent = short;
  };
  $('#update').hidden = !('serviceWorker' in navigator);
  $('#update').addEventListener('click', updates.press);
  const news = sessionStorage.getItem('updated');
  if (news) {
    sessionStorage.removeItem('updated');
    notebook.toast(news);
  }
  board.set(new Chess().fen());
  status('Loading engine…');
  await setupOffline({
    idle,
    offer: updates.offer,
  });
  try {
    state.book = await (await fetch('data/openings.json')).json();
  } catch (e) {
    console.warn('Opening book not available', e);
  }
  try {
    state.ratingModel = await (await fetch('data/rating-model.json')).json();
  } catch (e) {
    console.warn('No Elo estimates', e);
  }
  try {
    await engine.init();
    const label = `${engine.name} · ${engine.threads} thread${engine.threads > 1 ? 's' : ''}`;
    status(label);
    // the report uses the small engine, also for games against the bot when offline
    saveForOffline([...new Set([...engine.files, FALLBACK_ENGINE.js, ...FALLBACK_ENGINE.wasm])], (s) => status(`${label} · ${s}`, s[0].toUpperCase() + s.slice(1)));
  } catch (e) {
    status('Engine failed to load: ' + e.message);
  }
  // ?pgn=... for quick testing / sharing
  const q = new URLSearchParams(location.search).get('pgn');
  if (q) loadPgn(q);
}

window.addEventListener('pagehide', () => self.speechSynthesis?.cancel());

window.__review = state; // handy for debugging in the console
window.__play = play;
window.__puzzles = puzzles;
window.__report = report;
window.__openings = openings;
window.__explorer = explorer;
window.__notebook = notebook;
main();
