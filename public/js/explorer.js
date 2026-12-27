// The explore board: move both sides freely from the starting position (or any other). Every line tried is kept,
// moves are rated and explained, and the engine and the opening database look on.
import { showInList } from './mobile.js';
import { Chess, formatLine } from './chessutil.js';
import { evaluateMove } from './analyzer.js';
import { bookAt, openingName } from './opening.js';
import { MoveTree } from './movetree.js';
import { toPgn } from './notes.js';

const STORE = 'explorer:last';
const START = new Chess().fen();
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const btn = (act, label, title = '') => `<button class="btn small" data-free="${act}"${title ? ` title="${title}"` : ''}>${label}</button>`;

/** app: { state, engine, openings, show, mayLeave, setUp, getResult, badge, saved, toast, renderPosition, renderMoveList, renderGraph, renderAll, runLive } */
export class Explorer {
  constructor(app) {
    this.app = app;
    this.token = 0; // goes up when running work is no longer wanted
    document.querySelectorAll('[data-open-explorer]').forEach((b) => b.addEventListener('click', () => this.app.mayLeave() && this.start()));
    document.addEventListener('click', (e) => {
      const act = e.target.closest?.('[data-free]')?.dataset.free;
      if (act && this.on) this._act(act);
    });
  }

  get on() {
    return !!this.tree && this.app.state.game?.free === this;
  }
  get here() {
    return this.tree.path[this.app.state.ply];
  }

  // ---------------------------------------------------------------- starting

  /** start: { fen, moves: [uci] }, by default the normal starting position. */
  start({ fen = START, moves = [] } = {}) {
    const tree = new MoveTree(fen);
    let node = tree.root;
    for (const m of moves) node = tree.add(node, new Chess(node.fen).move(m));
    this._open(tree, node);
  }

  resume() {
    try {
      const { tree, at } = MoveTree.fromJSON(JSON.parse(localStorage.getItem(STORE)));
      this._open(tree, at);
    } catch {
      localStorage.removeItem(STORE);
      this.app.toast('Those lines could not be read.');
      this.app.renderPosition();
    }
  }

  _open(tree, node) {
    this.token++;
    this.tree = tree;
    this.app.show({ headers: { Event: 'Explore board' }, moves: [], fens: [tree.root.fen], clocks: null, tc: null, notes: tree.root.note ? { 0: tree.root.note } : {}, free: this });
    this._goto(node);
    this.app.openings.load().then((ok) => ok && this.on && this.renderBook());
  }

  /** What "pick up where you left off" would bring back, or ''. */
  _last() {
    try {
      const { tree } = MoveTree.fromJSON(JSON.parse(localStorage.getItem(STORE)));
      const line = tree.main().slice(1, 7).map((n) => n.move);
      return line.length ? formatLine(tree.root.fen, line) + (tree.main().length > 7 ? ' …' : '') : '';
    } catch {
      return '';
    }
  }

  // ---------------------------------------------------------------- moving about

  /** Show a node, putting its line on the board. */
  _goto(node) {
    this._place(node);
    this.app.renderAll();
  }

  _place(node) {
    const { state } = this.app;
    const ply = this.tree.go(node);
    const { path } = this.tree;
    const g = state.game;
    g.moves = path.slice(1).map((n) => n.move);
    g.fens = path.map((n) => n.fen);
    g.notes = {};
    path.forEach((n, i) => n.note && (g.notes[i] = n.note));
    state.records = path.slice(1).map((n) => n.rec);
    state.results = path.map((n) => n.res);
    state.variation = null;
    state.ply = ply;
  }

  /** The line being previewed, up to the move on the board, becomes part of the tree. Returns its last node. */
  _adopt() {
    const v = this.app.state.variation;
    if (!v) return this.here;
    let node = this.tree.path[v.base];
    v.moves.slice(0, v.idx).forEach((m, i) => {
      node = this.tree.add(node, m);
      node.rec ||= v.records[i];
    });
    return node;
  }

  userMove(mv) {
    let m;
    const from = this._adopt();
    try {
      m = new Chess(from.fen).move(mv);
    } catch {
      return;
    }
    this._goto(this.tree.add(from, m));
    this.changed();
  }

  /** Keep the whole line being previewed. */
  keep() {
    const v = this.app.state.variation;
    if (!v) return;
    const { idx } = v;
    v.idx = v.moves.length;
    let node = this._adopt();
    for (let i = v.moves.length; i > idx; i--) node = node.parent;
    this._goto(node);
    this.changed();
    this.app.toast('Line kept');
  }

  _act(act) {
    const { app } = this;
    const node = this.here;
    if (act === 'new') return app.mayLeave() && this.start();
    if (act === 'resume') return app.mayLeave() && this.resume();
    if (act === 'setup') return app.setUp((fen) => app.mayLeave() && this.start({ fen }));
    if (act === 'pgn') return this._copy(toPgn(this.game()), 'PGN copied, side lines included');
    if (act === 'fen') return this._copy(app.current().fen, 'FEN copied');
    if (act === 'main') this.tree.promote(node);
    if (act === 'cut') {
      const lost = (n) => 1 + n.kids.reduce((s, k) => s + lost(k), 0);
      if (lost(node) > 3 && !confirm(`Delete ${node.move.san} and the ${lost(node) - 1} moves after it?`)) return;
      this._harvest();
      this._goto(this.tree.remove(node));
      return this.changed(false);
    }
    app.renderMoveList();
    this.changed();
  }

  async _copy(text, done) {
    try {
      await navigator.clipboard.writeText(text);
      this.app.toast(done);
    } catch {
      prompt('Copy this:', text);
    }
  }

  // ---------------------------------------------------------------- keeping

  /** Notes are edited on the game; the tree keeps them per move. */
  _harvest() {
    const { notes = {} } = this.app.state.game;
    this.tree.path.forEach((n, i) => (notes[i] ? (n.note = notes[i]) : delete n.note));
  }

  /** Something worth keeping has changed. */
  changed(harvest = true) {
    if (harvest) this._harvest();
    try {
      if (this.tree.root.kids.length) localStorage.setItem(STORE, JSON.stringify(this.tree.toJSON(this.here)));
    } catch {
      // no room: it just won't be there next time
    }
    this.app.saved();
  }

  /** The main line as a game, with the other lines as side lines. */
  game() {
    this._harvest();
    const path = this.tree.main();
    const notes = {};
    path.forEach((n, i) => n.note && (notes[i] = { ...n.note }));
    for (const { base, moves, text } of this.tree.sideLines()) {
      const n = (notes[base] ||= {});
      n.lines = [...(n.lines || []), { moves, ...(text && { text }) }];
    }
    const { headers } = this.app.state.game;
    return { headers, moves: path.slice(1).map((n) => n.move), fens: path.map((n) => n.fen), clocks: null, notes };
  }

  title() {
    const { book } = this.app.state;
    const name = openingName(book, this.tree.main().map((n) => n.fen));
    return name ? `Explored: ${name.replace(/ \([A-E]\d\d\)$/, '')}` : 'Explored lines';
  }

  /** Is the move on the board off the main line? Then its number means nothing in the saved game. */
  get offMain() {
    return !this.tree.isMain(this.here);
  }

  // ---------------------------------------------------------------- rating

  /** The next move to rate: the one on the board first, then any passed too quickly. */
  todo() {
    if (!this.on) return null;
    const unrated = (n) => n?.move && !n.rec;
    return unrated(this.here) ? this.here : this.tree.path.find(unrated);
  }

  async work() {
    if (this.busy) return;
    this.busy = true;
    let last = null;
    try {
      for (let node; (node = this.todo()); last = node) if ((await this._rate(node)) === false) break;
    } finally {
      this.busy = false;
    }
    // rating the move on the board draws it again, which starts the engine lines; otherwise do so now
    if (this.on && last && last !== this.here) this.app.runLive();
  }

  /** Returns false when it can't be done. */
  async _rate(node) {
    const { state, getResult } = this.app;
    const { token, tree } = this;
    const gone = () => token !== this.token || !this.on || !tree.path.includes(node);
    const opts = { depth: state.depth, multipv: 2, tag: 'rate', cancelled: gone };
    for (const n of [node.parent, node]) {
      const res = n.res || (await getResult(n.fen, opts));
      if (gone()) return true;
      if (!res) return false;
      n.res = res;
    }
    const i = tree.path.indexOf(node);
    node.rec = evaluateMove({
      fenBefore: node.parent.fen, move: node.move, resBefore: node.parent.res, resAfter: node.res, prev: node.parent.rec,
      book: bookAt(state.book, tree.path.slice(0, i + 1).map((n) => n.fen), i),
    });
    state.records[i - 1] = node.rec;
    state.results[i - 1] = node.parent.res;
    state.results[i] = node.res;
    if (node === this.here && !state.variation) this.app.renderPosition();
    this.app.renderMoveList();
    this.app.renderGraph();
    return true;
  }

  /** Another depth was chosen. */
  rateAgain() {
    this.token++;
    const clear = (n) => {
      delete n.rec;
      delete n.res;
      n.kids.forEach(clear);
    };
    clear(this.tree.root);
    this._harvest();
    this._goto(this.here);
  }

  // ---------------------------------------------------------------- drawing

  /** The engine's choice in the position on the board. */
  arrows() {
    const { state } = this.app;
    const { fen } = this.app.current();
    const lines = state.live?.fen === fen && state.live.lines.length ? state.live.lines : state.cache.get(fen)?.lines;
    const uci = state.showLines && lines?.[0]?.pv?.[0];
    return uci ? [{ from: uci.slice(0, 2), to: uci.slice(2, 4), color: '#4a90d9', opacity: 0.8 }] : [];
  }

  /** The panel while there is no move to explain. */
  introHtml() {
    const fresh = !this.tree.root.kids.length;
    const last = fresh && this._last();
    return `<div class="ex-empty">${fresh ? 'Move the pieces for both sides. Every move is rated and explained, and every line you try is kept: step back and play something else to start another.' : 'Step forward, or play a different first move to start another line.'}
      ${last ? `<div class="free-last">${btn('resume', 'Pick up where you left off')} <span class="muted small">${esc(last)}</span></div>` : ''}</div>`;
  }

  renderMoves(el) {
    const { state } = this.app;
    const nodes = [];
    const cur = state.variation ? null : this.here;
    this._harvest();
    const cell = (n, num = '') => {
      const note = n.note;
      const extra = note ? `${note.nag ? `<span class="nag">${note.nag}</span>` : ''}${note.text || Object.keys({ ...note.squares, ...note.arrows }).length ? `<span class="noted" title="${esc(note.text || 'Has notes')}">✎</span>` : ''}` : '';
      return `<span class="mv${n === cur ? ' cur' : ''}" data-node="${nodes.push(n) - 1}">${num}${n.rec ? this.app.badge(n.rec.cls, true) : ''}${esc(n.move.san)}${extra}</span>`;
    };
    const number = (n) => n.parent.fen.split(' ')[5];
    // a line off the main one, its own branches in brackets
    const line = (first) => {
      let out = '';
      let restart = true;
      for (let n = first; n; n = n.kids[0]) {
        const white = n.move.color === 'w';
        out += cell(n, white || restart ? `<span class="muted">${number(n)}${white ? '.' : '…'}</span>&nbsp;` : '');
        const others = n === first ? [] : n.parent.kids.slice(1);
        out += others.map((o) => `<span class="sub">(${line(o)})</span>`).join('');
        restart = others.length > 0;
      }
      return out;
    };
    let html = '';
    let row = null;
    const flush = () => {
      if (row) html += `<div class="mrow"><span class="num">${row[0]}.</span>${row[1]}${row[2] || '<span class="mv empty"></span>'}</div>`;
      row = null;
    };
    for (const n of this.tree.main().slice(1)) {
      if (n.move.color === 'w') row = [number(n), cell(n)];
      else (row ||= [number(n), '<span class="mv empty">…</span>'])[2] = cell(n);
      const others = n.parent.kids.slice(1);
      if (others.length || n.move.color === 'b') flush();
      if (others.length) html += `<div class="alts">${others.map((o) => `<div>${line(o)}</div>`).join('')}</div>`;
    }
    flush();
    el.innerHTML = html || '<div class="muted small">No moves yet.</div>';
    el.querySelectorAll('[data-node]').forEach((s) => s.addEventListener('click', () => this._goto(nodes[+s.dataset.node])));
    showInList(el, el.querySelector('.mv.cur'));
    $('#free-bar').innerHTML =
      (cur?.move && this.offMain ? btn('main', 'Make this the main line') : '') + (cur?.move ? btn('cut', 'Delete from here', 'Remove this move and all that follow it') : '') +
      btn('pgn', 'Copy PGN') + btn('fen', 'Copy FEN') + btn('setup', 'Set up a position') + btn('new', 'New board');
  }

  /** What people play here, and what the opening is about. */
  renderBook() {
    const el = $('#book');
    const { state, openings } = this.app;
    const on = this.on && openings.tree && this.tree.root.fen === START;
    let html = '';
    if (on) {
      const v = state.variation;
      const line = [...state.game.moves.slice(0, v ? v.base : state.ply), ...(v ? v.moves.slice(0, v.idx) : [])];
      html = openings.bookHtml(line.map((m) => m.san), [START, ...line.map((m) => m.after)]);
    }
    el.hidden = !html;
    if (el.dataset.html === html) return;
    el.dataset.html = html;
    el.innerHTML = html;
    openings.watchSections(el);
    el.querySelectorAll('[data-san]').forEach((b) =>
      b.addEventListener('click', () => {
        const m = new Chess(this.app.current().fen).move(b.dataset.san);
        this.userMove({ from: m.from, to: m.to, promotion: m.promotion });
      })
    );
  }
}
