import { Engine } from './engine.js';
import { Board } from './board.js';
import { Chess, pvMoves, formatLine, colorName, other, nullMove } from './chessutil.js';
import {
  CLASSES, CLASS_ORDER, BAD, evaluateMove, terminalResult, positionEval, winPct, formatEval, gameAccuracy,
} from './analyzer.js';
import { explainMove } from './explain.js';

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
  book: {},            // epd -> [eco, name, named?]
};

const START_EPD = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -';
const epd = (fen) => fen.split(' ').slice(0, 4).join(' ');

/** Book info for the move into fens[k], if every position from the start was book. */
function bookAt(fenList, k) {
  if (epd(fenList[0]) !== START_EPD) return null;
  for (let i = 1; i <= k; i++) if (!state.book[epd(fenList[i])]) return null;
  // name = deepest *named* position so far
  for (let i = k; i >= 1; i--) {
    const b = state.book[epd(fenList[i])];
    if (b[2]) return { eco: b[0], name: b[1] };
  }
  const b = state.book[epd(fenList[k])];
  return { eco: b[0], name: b[1] };
}

/** Opening name for the game: deepest named book position reached. */
function openingName() {
  const fens = state.game?.fens || [];
  if (!fens.length || epd(fens[0]) !== START_EPD) return null;
  let found = null;
  for (let i = 1; i < fens.length && state.book[epd(fens[i])]; i++) {
    const b = state.book[epd(fens[i])];
    if (b[2]) found = `${b[1]} (${b[0]})`;
  }
  return found;
}

const engine = new Engine();
const board = new Board($('#board'), { onMove: userMove });

// ------------------------------------------------------------------ engine

async function getResult(fen, { depth = state.depth, multipv = 2, tag, cancelled, onInfo } = {}) {
  const term = terminalResult(fen);
  if (term) return term;
  const hit = state.cache.get(fen);
  if (hit && hit.depth >= depth && hit.multipv >= multipv) return hit;
  const res = await engine.analyse(fen, { depth, multipv, tag, cancelled, onInfo });
  if (res.cancelled) return null;
  res.depth = res.lines.length ? Math.min(...res.lines.map((l) => l.depth)) : 0;
  res.multipv = res.lines.length;
  if (!hit || res.depth >= hit.depth) state.cache.set(fen, res);
  return res;
}

// ------------------------------------------------------------------ game

function loadPgn(pgn, { orientation } = {}) {
  const chess = new Chess();
  try {
    chess.loadPgn(pgn.trim());
  } catch (e) {
    try {
      // maybe it's a bare FEN
      const c = new Chess(pgn.trim());
      return setGame({ headers: { FEN: c.fen() }, moves: [], fens: [c.fen()] });
    } catch {
      alert('Could not read that PGN: ' + e.message);
      return;
    }
  }
  const moves = chess.history({ verbose: true });
  const fens = moves.length ? [moves[0].before, ...moves.map((m) => m.after)] : [chess.fen()];
  const headers = chess.getHeaders();
  setGame({ headers, moves, fens, ...parseClocks(chess, moves, headers) }, orientation);
}

/** Clock times from [%clk h:mm:ss] comments. Returns { clocks: [sec|null per move], tc: {base, inc} | null } */
function parseClocks(chess, moves, headers) {
  const byFen = new Map();
  for (const { fen, comment } of chess.getComments()) {
    const m = comment && comment.match(/\[%clk\s+(\d+):(\d+):(\d+(?:\.\d+)?)\]/);
    if (m) byFen.set(fen, +m[1] * 3600 + +m[2] * 60 + +m[3]);
  }
  const clocks = moves.map((m) => (byFen.has(m.after) ? byFen.get(m.after) : null));
  if (!clocks.some((c) => c != null)) return { clocks: null, tc: null };
  const t = (headers.TimeControl || '').match(/^(\d+)(?:\+(\d+(?:\.\d+)?))?/);
  const tc = t ? { base: +t[1], inc: +(t[2] || 0) } : null;
  return { clocks, tc };
}

/** Clock state at mainline ply p: remaining time for each side, plus time spent on the move into p. */
function clockAt(p) {
  const g = state.game;
  if (!g || !g.clocks) return null;
  const base = g.tc ? g.tc.base : null;
  const left = { w: base, b: base };
  for (let i = 0; i < p; i++) if (g.clocks[i] != null) left[g.moves[i].color] = g.clocks[i];
  return left;
}

function timeSpent(i) {
  const g = state.game;
  if (!g || !g.clocks || g.clocks[i] == null) return null;
  const prev = i >= 2 ? g.clocks[i - 2] : g.tc ? g.tc.base : null;
  if (prev == null) return null;
  return Math.max(0, prev - g.clocks[i] + (g.tc ? g.tc.inc : 0));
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
  state.gameToken++;
  engine.stop();
  state.game = game;
  state.results = [];
  state.records = [];
  state.variation = null;
  state.ply = 0;
  board.orientation = orientation || 'w';
  $('#import-dialog').close();
  $('#empty').hidden = true;
  $('#review').hidden = false;
  renderAll();
  analyseGame();
}

async function analyseGame() {
  const token = state.gameToken;
  const { fens, moves } = state.game;
  state.analysing = true;
  engine.send('ucinewgame');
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
    book: bookAt(fens, k + 1),
  });
}

// ------------------------------------------------------------------ navigation

function current() {
  const v = state.variation;
  if (v) {
    const move = v.moves[v.idx - 1];
    const fenBefore = v.idx === 1 ? state.game.fens[v.base] : v.moves[v.idx - 2].after;
    return { fen: move.after, fenBefore, move, rec: v.records[v.idx - 1], prev: v.idx === 1 ? state.records[v.base - 1] : v.records[v.idx - 2], inVar: true };
  }
  const p = state.ply;
  if (!state.game) return { fen: new Chess().fen() };
  if (p === 0) return { fen: state.game.fens[0] };
  return { fen: state.game.fens[p], fenBefore: state.game.fens[p - 1], move: state.game.moves[p - 1], rec: state.records[p - 1], prev: state.records[p - 2] };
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

async function ensureVarRecord() {
  const v = state.variation;
  if (!v || v.records[v.idx - 1]) return;
  const i = v.idx;
  const cur = current();
  const depth = Math.min(state.depth, 16);
  const resBefore = await getResult(cur.fenBefore, { depth, multipv: 2 });
  const resAfter = await getResult(cur.fen, { depth, multipv: 2 });
  if (state.variation !== v || !resBefore) return;
  const line = state.game.fens.slice(0, v.base + 1).concat(v.moves.slice(0, i).map((m) => m.after));
  v.records[i - 1] = evaluateMove({ fenBefore: cur.fenBefore, move: cur.move, resBefore, resAfter, prev: cur.prev, book: bookAt(line, line.length - 1) });
  if (state.variation === v && v.idx === i) renderPosition();
}

// ------------------------------------------------------------------ live engine lines

async function runLive() {
  const token = ++state.liveToken;
  engine.stop('live');
  const cur = current();
  if (!state.showLines || state.analysing || !state.game) {
    renderLines();
    return;
  }
  state.live = { fen: cur.fen, lines: [] };
  renderLines();
  const fen = cur.fen;
  const res = await getResult(fen, {
    depth: 22,
    multipv: 3,
    tag: 'live',
    cancelled: () => token !== state.liveToken,
    onInfo: (lines) => {
      if (token !== state.liveToken) return;
      state.live = { fen, lines: lines.slice() };
      renderLines();
      renderEvalBar();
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
          : `<img class="cap-img" alt="" src="/pieces/${board.pieceSet}/${enemy}${t.toUpperCase()}.svg">`;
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
  const opening = openingName() || h.Opening || (h.ECOUrl ? decodeURIComponent(h.ECOUrl.split('/').pop()).replace(/-/g, ' ') : '');
  $('#game-meta').textContent = [h.Event && h.Event !== '?' ? h.Event : '', h.Date && h.Date !== '????.??.??' ? h.Date : '', opening, h.Result]
    .filter(Boolean)
    .join(' · ');
}

function renderPosition() {
  const cur = current();
  const opts = { arrows: [] };
  if (cur.move) {
    opts.lastMove = { from: cur.move.from, to: cur.move.to };
    if (cur.rec) {
      const c = CLASSES[cur.rec.cls];
      opts.badge = { sq: cur.move.to, sym: c.sym, color: c.color, label: c.label };
      if (cur.rec.bestUci && cur.rec.bestUci !== cur.rec.played)
        opts.arrows.push({ from: cur.rec.bestUci.slice(0, 2), to: cur.rec.bestUci.slice(2, 4), color: '#81b64c' });
    }
  }
  board.set(cur.fen, opts);
  renderHeader();
  renderEvalBar();
  renderExplanation();
  renderVarBar();
  $('#to-move').textContent = '';
  if (cur.inVar && !cur.rec) {
    // explain the move first; live lines start once it's done (ensureVarRecord re-renders)
    state.liveToken++;
    engine.stop('live');
    ensureVarRecord();
  } else runLive();
}

function currentEval() {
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
  const ev = currentEval();
  const wp = ev ? winPct(ev) : 50;
  const fill = $('#evalbar .white');
  const flipped = board.orientation === 'b';
  $('#evalbar').classList.toggle('flipped', flipped);
  fill.style.height = wp + '%';
  const txt = ev ? formatEval(ev).replace('+', '').replace('−', '') : '';
  const label = $('#evalbar .label');
  label.textContent = txt;
  label.className = 'label ' + (wp >= 50 ? 'on-white' : 'on-black');
}

function badgeHtml(cls, small) {
  const c = CLASSES[cls];
  return `<span class="cbadge${small ? ' small' : ''}" style="background:${c.color}" title="${c.label}">${c.sym}</span>`;
}

/**
 * What does the opponent's best reply threaten? Ask the engine what they'd play if
 * you passed. Catches threats that a one-move capture check misses (e.g. setting up a fork).
 */
async function computeThreat(rec, fen) {
  rec.threatChecked = true;
  const reply = rec.replyPv[0] && pvMoves(fen, [rec.replyPv[0]])[0];
  const nm = reply && nullMove(reply.after);
  if (!nm) return;
  const res = await engine.analyse(nm.fen(), { depth: 14, multipv: 1 });
  const line = res.lines[0];
  if (!line) return;
  rec.threat = { fen: nm.fen(), pv: line.pv, mate: line.mate };
  if (current().rec === rec) renderExplanation();
}

function renderExplanation() {
  const el = $('#explain');
  const cur = current();
  if (!state.game) return (el.innerHTML = '');
  if (!cur.move) {
    el.innerHTML = `<div class="ex-empty">Starting position. Use → or click a move to step through the game.</div>`;
    return;
  }
  if (!cur.rec) {
    el.innerHTML = `<div class="ex-empty"><span class="spinner"></span> Analysing ${esc(cur.move.san)}…</div>`;
    return;
  }
  if (BAD.has(cur.rec.cls) && !cur.rec.threatChecked) computeThreat(cur.rec, cur.fen);
  const ex = explainMove({ fenBefore: cur.fenBefore, move: cur.move, rec: cur.rec, prev: cur.prev, threat: cur.rec.threat });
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
    ${cur.inVar ? '<div class="ex-note">Exploring a side line — this move was not played in the game.</div>' : timeNote()}
  `;
  el.querySelector('[data-act=best]')?.addEventListener('click', () => playLine(cur.fenBefore, cur.rec.bestPv, true));
  el.querySelector('[data-act=threat]')?.addEventListener('click', () => playLine(cur.fen, cur.rec.replyPv, false));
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
  if (!state.showLines) {
    el.innerHTML = '';
    return;
  }
  if (state.analysing) {
    el.innerHTML = '<div class="muted small">Engine lines appear once the game analysis finishes.</div>';
    return;
  }
  const cur = current();
  if (!state.live || state.live.fen !== cur.fen) {
    el.innerHTML = '';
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
    return `<span class="mv${isCur ? ' cur' : ''}" data-ply="${i + 1}">${r ? badgeHtml(r.cls, true) : ''}${esc(moves[i].san)}${t}</span>`;
  };
  const offset = blackFirst ? 1 : 0;
  const total = moves.length + offset;
  for (let row = 0; row * 2 < total; row++) {
    const wi = row * 2 - offset;
    html += `<div class="mrow"><span class="num">${startNum + row}.</span>${cell(wi)}${cell(wi + 1)}</div>`;
  }
  el.innerHTML = html;
  el.querySelectorAll('.mv[data-ply]').forEach((n) => n.addEventListener('click', () => goto(+n.dataset.ply)));
  el.querySelector('.mv.cur')?.scrollIntoView({ block: 'nearest' });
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
  if (!state.game) return;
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
    <table class="counts">${rows}</table>
  `;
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

// ------------------------------------------------------------------ import

function relDate(ts) {
  const d = new Date(ts);
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' });
}

async function fetchChessCom(user) {
  const list = $('#games-list');
  list.innerHTML = '<div class="muted"><span class="spinner"></span> Loading games…</div>';
  try {
    const r = await fetch(`/api/chesscom/${encodeURIComponent(user)}/archives`);
    if (!r.ok) throw new Error(r.status === 404 ? 'User not found' : 'HTTP ' + r.status);
    const { archives } = await r.json();
    const recent = (archives || []).slice(-2).reverse();
    let games = [];
    for (const a of recent) {
      const [y, m] = a.split('/').slice(-2);
      const gr = await fetch(`/api/chesscom/${encodeURIComponent(user)}/${y}/${m}`);
      if (gr.ok) games = games.concat((await gr.json()).games || []);
    }
    games = games.filter((g) => g.pgn && (g.rules || 'chess') === 'chess').sort((a, b) => b.end_time - a.end_time);
    renderGameList(
      games.map((g) => {
        const meWhite = g.white.username.toLowerCase() === user.toLowerCase();
        const me = meWhite ? g.white : g.black;
        const opp = meWhite ? g.black : g.white;
        const res = me.result === 'win' ? 'win' : ['agreed', 'repetition', 'stalemate', 'insufficient', '50move', 'timevsinsufficient'].includes(me.result) ? 'draw' : 'loss';
        return { pgn: g.pgn, orientation: meWhite ? 'w' : 'b', opp: `${opp.username} (${opp.rating})`, res, kind: g.time_class, date: relDate(g.end_time * 1000) };
      })
    );
  } catch (e) {
    list.innerHTML = `<div class="err">Couldn't load games: ${esc(e.message)}</div>`;
  }
}

async function fetchLichess(user) {
  const list = $('#games-list');
  list.innerHTML = '<div class="muted"><span class="spinner"></span> Loading games…</div>';
  try {
    const r = await fetch(`/api/lichess/${encodeURIComponent(user)}?max=40`);
    if (!r.ok) throw new Error(r.status === 404 ? 'User not found' : 'HTTP ' + r.status);
    const text = await r.text();
    const games = text.split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((g) => g.variant === 'standard' && g.pgn);
    renderGameList(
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
    list.innerHTML = `<div class="err">Couldn't load games: ${esc(e.message)}</div>`;
  }
}

function renderGameList(games) {
  const list = $('#games-list');
  if (!games.length) {
    list.innerHTML = '<div class="muted">No recent games found.</div>';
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

function setupUi() {
  const dlg = $('#import-dialog');
  document.querySelectorAll('[data-open-import]').forEach((b) => b.addEventListener('click', () => dlg.showModal()));
  $('#close-import').addEventListener('click', () => dlg.close());

  document.querySelectorAll('.tab').forEach((t) =>
    t.addEventListener('click', () => {
      document.querySelectorAll('.tab').forEach((x) => x.classList.toggle('active', x === t));
      document.querySelectorAll('.tab-panel').forEach((p) => (p.hidden = p.dataset.tab !== t.dataset.tab));
      $('#games-list').innerHTML = '';
      localStorage.setItem('importTab', t.dataset.tab);
    })
  );
  const savedTab = localStorage.getItem('importTab');
  if (savedTab) document.querySelector(`.tab[data-tab=${savedTab}]`)?.click();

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
  $('#var-exit').addEventListener('click', () => goto(state.variation ? state.variation.base : state.ply));

  const depthSel = $('#depth');
  depthSel.value = String(state.depth);
  depthSel.addEventListener('change', () => {
    state.depth = +depthSel.value;
    localStorage.setItem('depth', depthSel.value);
    if (state.game) {
      state.gameToken++;
      engine.stop();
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
    if (e.target.matches('input, textarea, select') || dlg.open) return;
    if (e.key === 'ArrowLeft') step(-1);
    else if (e.key === 'ArrowRight') step(1);
    else if (e.key === 'ArrowUp' || e.key === 'Home') goto(0);
    else if (e.key === 'ArrowDown' || e.key === 'End') goto(Infinity);
    else if (e.key === 'f') $('#flip').click();
    else if (e.key === 'Escape' && state.variation) $('#var-exit').click();
    else return;
    e.preventDefault();
  });
}

async function main() {
  setupUi();
  board.set(new Chess().fen());
  $('#engine-status').textContent = 'Loading engine…';
  try {
    state.book = await (await fetch('/data/openings.json')).json();
  } catch (e) {
    console.warn('Opening book not available', e);
  }
  try {
    await engine.init();
    $('#engine-status').textContent = `${engine.name} · ${engine.threads} thread${engine.threads > 1 ? 's' : ''}`;
  } catch (e) {
    $('#engine-status').textContent = 'Engine failed to load: ' + e.message;
  }
  // ?pgn=... for quick testing / sharing
  const q = new URLSearchParams(location.search).get('pgn');
  if (q) loadPgn(q);
}

window.__review = state; // handy for debugging in the console
main();
