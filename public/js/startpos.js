// Where a game against the bot starts: the normal position, an opening, a bookmark, the position on the board,
// or one the player sets up. A start is { fen, moves: [uci], name }: the moves are played from fen before the game begins.
import { Chess, formatLine, pvMoves } from './chessutil.js';

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const FILES = 'abcdefgh';
const START = new Chess().fen();
const PIECE = { k: 'king', q: 'queen', r: 'rook', b: 'bishop', n: 'knight', p: 'pawn' };

/** The position a start leads to. */
export function startFen({ fen, moves = [] }) {
  const line = pvMoves(fen, moves);
  return line.length ? line[line.length - 1].after : fen;
}

/** Why a game can't be played from this position, or ''. */
export function problemWith(fen) {
  const rows = fen.split(' ')[0].split('/');
  const text = rows.join('');
  const count = (re) => (text.match(re) || []).length;
  if (count(/K/g) !== 1 || count(/k/g) !== 1) return 'Each side needs exactly one king.';
  if (/p/i.test(rows[0] + rows[7])) return 'Pawns can’t stand on the first or last rank.';
  if (count(/P/g) > 8 || count(/p/g) > 8) return 'A side can’t have more than eight pawns.';
  if (count(/[A-Z]/g) > 16 || count(/[a-z]/g) > 16) return 'A side can’t have more than 16 pieces.';
  let c;
  try {
    c = new Chess(fen);
  } catch (e) {
    return `That position isn’t valid: ${e.message.replace(/^Invalid FEN:\s*/i, '')}.`;
  }
  const waiting = c.turn() === 'w' ? 'b' : 'w';
  const king = c.board().flat().find((p) => p?.type === 'k' && p.color === waiting);
  if (c.isAttacked(king.square, c.turn())) return `${waiting === 'w' ? 'White' : 'Black'} is in check, so it has to be ${waiting === 'w' ? 'White' : 'Black'}’s move.`;
  if (c.isGameOver()) return 'The game is already over in this position.';
  return '';
}

/** FEN from the editor. pieces: { e4: 'P' }. Castling rights only stay where king and rook are at home. */
export function buildFen(pieces, turn, castling) {
  const rows = [];
  for (let r = 8; r >= 1; r--) {
    let row = '';
    let gap = 0;
    for (const f of FILES) {
      const p = pieces[f + r];
      if (!p) gap++;
      else {
        row += (gap || '') + p;
        gap = 0;
      }
    }
    rows.push(row + (gap || ''));
  }
  const rights = [...'KQkq'].filter((x) => castling.includes(x) && canCastle(pieces, x)).join('');
  return `${rows.join('/')} ${turn} ${rights || '-'} - 0 1`;
}

export function canCastle(pieces, right) {
  const white = right === right.toUpperCase();
  const rank = white ? 1 : 8;
  return pieces[`e${rank}`] === (white ? 'K' : 'k') && pieces[`${/k/i.test(right) ? 'h' : 'a'}${rank}`] === (white ? 'R' : 'r');
}

export function readPieces(fen) {
  const out = {};
  fen.split(' ')[0].split('/').forEach((row, i) => {
    let f = 0;
    for (const ch of row) {
      if (/\d/.test(ch)) f += +ch;
      else out[FILES[f++] + (8 - i)] = ch;
    }
  });
  return out;
}

/** app: { miniBoard(fen, orientation), bookmarks(), here() } */
export class StartPicker {
  constructor(app) {
    this.app = app;
    this.start = null; // null: the normal starting position
    this._wireEditor();
    $('#start-kind').addEventListener('change', () => this._kind($('#start-kind').value));
    $('#opening-search').addEventListener('input', () => this._openings());
    // Enter in the search box picks the first result instead of starting the game
    $('#opening-search').addEventListener('keydown', (e) => {
      if (e.key !== 'Enter') return;
      e.preventDefault();
      $('#opening-list button')?.click();
    });
    $('#start-bookmark').addEventListener('change', (e) => this._bookmark(+e.target.value));
    $('#edit-start').addEventListener('click', () => this.openEditor());
  }

  /** Called when the play window opens; start: a position chosen elsewhere. */
  open(start = null) {
    const here = this.app.here();
    const marks = this.app.bookmarks();
    $('#start-kind option[value=here]').hidden = $('#start-kind option[value=here]').disabled = !here;
    $('#start-kind option[value=bookmark]').hidden = $('#start-kind option[value=bookmark]').disabled = !marks.length;
    $('#start-kind').value = start ? 'chosen' : 'normal';
    $('#start-kind option[value=chosen]').hidden = !start;
    this._kind(start ? 'chosen' : 'normal', start);
  }

  _kind(kind, start = null) {
    $('#start-opening').hidden = kind !== 'opening';
    $('#start-bookmark').hidden = kind !== 'bookmark';
    $('#edit-start').hidden = kind !== 'custom';
    if (kind === 'normal') this._set(null);
    else if (kind === 'chosen') this._set(start || this.chosen);
    else if (kind === 'here') this._set(this.app.here());
    else if (kind === 'bookmark') {
      this.marks = this.app.bookmarks();
      $('#start-bookmark').innerHTML = this.marks.map((b, i) => `<option value="${i}">${esc(b.name)}</option>`).join('');
      this._bookmark(0);
    } else if (kind === 'opening') {
      this._set(null, 'Pick an opening from the list.');
      this._openings();
      $('#opening-search').focus();
    } else {
      this._set(this.custom || null, 'Set up the board first.');
      if (!this.custom) this.openEditor();
    }
    if (kind === 'chosen') this.chosen = this.start;
  }

  _bookmark(i) {
    this._set(this.marks[i].start);
  }

  /** missing: what the player still has to do, which stops the game from starting. */
  _set(start, missing = '') {
    this.start = start;
    const fen = start && startFen(start);
    this.problem = start ? problemWith(fen) : missing;
    const el = $('#start-preview');
    el.hidden = !start && !missing;
    el.innerHTML = start
      ? `${this.app.miniBoard(fen, 'w')}<span><b>${esc(start.name)}</b><span class="muted small">${fen.split(' ')[1] === 'w' ? 'White' : 'Black'} to move</span>${start.moves.length ? `<span class="muted small">${esc(this._line(start))}</span>` : ''}${this.problem ? `<span class="err">${esc(this.problem)}</span>` : ''}</span>`
      : `<span class="muted">${esc(missing)}</span>`;
  }

  _line({ fen, moves }) {
    const line = pvMoves(fen, moves);
    const skip = Math.max(0, line.length - 10);
    return (skip ? '… ' : '') + formatLine(skip ? line[skip].before : fen, line.slice(skip));
  }

  async _openings() {
    const el = $('#opening-list');
    try {
      this.lines ||= await (await fetch('data/lines.json')).json();
    } catch {
      el.innerHTML = '<div class="err">The list of openings could not be loaded.</div>';
      return;
    }
    const plain = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/defence/g, 'defense');
    const words = plain($('#opening-search').value).split(/\s+/).filter(Boolean);
    // shorter names first, so "sicilian" offers the Sicilian itself before its variations
    const hits = this.lines.filter(([eco, name]) => words.every((w) => plain(`${eco} ${name}`).includes(w))).sort((a, b) => a[2].split(' ').length - b[2].split(' ').length || a[1].length - b[1].length);
    el.innerHTML = hits.slice(0, 30).map((l) => `<button type="button" class="opening" data-i="${this.lines.indexOf(l)}"><b>${esc(l[1])}</b> <span class="muted small">${l[0]} · ${esc(l[2])}</span></button>`).join('') || '<div class="muted">No opening with that name.</div>';
    el.querySelectorAll('.opening').forEach((b) =>
      b.addEventListener('click', () => {
        const [, name, sans] = this.lines[+b.dataset.i];
        const c = new Chess();
        el.querySelectorAll('.opening').forEach((x) => x.classList.toggle('on', x === b));
        this._set({ fen: START, moves: sans.split(' ').map((s) => c.move(s).lan), name });
      })
    );
  }

  // ---------------------------------------------------------------- setting up a board

  /** use(fen): called instead of keeping the position for a game. from: the position to begin with. */
  openEditor(use = null, from = null) {
    this.use = use;
    this._load(from || startFen(this.start || this.custom || { fen: START }));
    this.tool = 'move';
    this.held = null;
    this._drawEditor();
    $('#editor-dialog').showModal();
  }

  _load(fen) {
    this.pieces = readPieces(fen);
    this.turn = fen.split(' ')[1] === 'b' ? 'b' : 'w';
    this.castling = fen.split(' ')[2] || '-';
  }

  _drawEditor(fromFen = false) {
    const fen = buildFen(this.pieces, this.turn, this.castling);
    const img = (p) => `<img alt="" draggable="false" src="pieces/cburnett/${p === p.toUpperCase() ? 'w' : 'b'}${p.toUpperCase()}.svg">`;
    let html = '';
    for (let r = 8; r >= 1; r--)
      for (const f of FILES) {
        const p = this.pieces[f + r];
        html += `<button type="button" class="${(FILES.indexOf(f) + r) % 2 ? 'd' : 'l'}${this.held === f + r ? ' held' : ''}" data-esq="${f}${r}" aria-label="${f}${r}${p ? `, ${p === p.toUpperCase() ? 'white' : 'black'} ${PIECE[p.toLowerCase()]}` : ''}">${p ? img(p) : ''}</button>`;
      }
    $('#editor-board').innerHTML = html;
    const tool = (id, label, content) => `<button type="button" class="btn tool${this.tool === id ? ' on' : ''}" data-tool="${id}" title="${label}" aria-label="${label}" aria-pressed="${this.tool === id}">${content}</button>`;
    $('#editor-tools').innerHTML =
      [...'KQRBNP', ...'kqrbnp'].map((p) => tool(p, `Place a ${p === p.toUpperCase() ? 'white' : 'black'} ${PIECE[p.toLowerCase()]}`, img(p))).join('') + tool('move', 'Move pieces', 'Move') + tool('erase', 'Remove pieces', 'Erase');
    const form = $('#editor-form').elements;
    form.turn.value = this.turn;
    for (const x of 'KQkq') {
      form[`castle-${x}`].disabled = !canCastle(this.pieces, x);
      form[`castle-${x}`].checked = fen.split(' ')[2].includes(x);
    }
    if (!fromFen) form.fen.value = fen;
    const problem = problemWith(fen);
    $('#editor-problem').textContent = problem;
    $('#editor-ok').disabled = !!problem;
    this.fen = fen;
  }

  _wireEditor() {
    const board = $('#editor-board');
    const at = (e) => document.elementFromPoint(e.clientX, e.clientY)?.closest?.('[data-esq]')?.dataset.esq;
    const put = (sq, p) => (p ? (this.pieces[sq] = p) : delete this.pieces[sq]);
    const movePiece = (from, to) => {
      put(to, this.pieces[from]);
      put(from, null);
      this.held = null;
    };
    const use = (sq) => {
      if (this.tool === 'erase') put(sq, null);
      else if (this.tool !== 'move') put(sq, this.tool);
      else if (this.held && this.held !== sq) movePiece(this.held, sq);
      else this.held = this.held === sq || !this.pieces[sq] ? null : sq;
      this._drawEditor();
    };
    let down = null;
    board.addEventListener('pointerdown', (e) => {
      const sq = at(e);
      if (!sq || e.button) return;
      e.preventDefault();
      down = sq;
      use(sq);
    });
    // painting: hold and sweep with a piece or the eraser
    board.addEventListener('pointermove', (e) => {
      const sq = down && this.tool !== 'move' && at(e);
      if (!sq || sq === down) return;
      down = sq;
      use(sq);
    });
    window.addEventListener('pointerup', (e) => {
      if (!down) return;
      const sq = at(e);
      if (this.tool === 'move' && this.held === down && sq !== down) {
        if (sq) movePiece(down, sq);
        else {
          put(down, null); // dragged off the board
          this.held = null;
        }
        this._drawEditor();
      }
      down = null;
    });
    // keyboard: the pointer events above don't fire for Enter and Space
    board.addEventListener('click', (e) => {
      const sq = e.target.closest('[data-esq]')?.dataset.esq;
      if (e.detail || !sq) return;
      use(sq);
      board.querySelector(`[data-esq=${sq}]`).focus();
    });
    $('#editor-tools').addEventListener('click', (e) => {
      const id = e.target.closest('[data-tool]')?.dataset.tool;
      if (!id) return;
      this.tool = id;
      this.held = null;
      this._drawEditor();
    });
    const form = $('#editor-form');
    form.addEventListener('change', (e) => {
      if (e.target.name === 'fen') return;
      this.turn = form.elements.turn.value;
      this.castling = [...'KQkq'].filter((x) => form.elements[`castle-${x}`].checked).join('');
      this._drawEditor();
    });
    form.elements.fen.addEventListener('input', () => {
      const fen = form.elements.fen.value.trim();
      const ok = /^([1-8kqrbnp]+\/){7}[1-8kqrbnp]+(\s|$)/i.test(fen) && fen.split(' ')[0].split('/').every((r) => [...r].reduce((n, c) => n + (+c || 1), 0) === 8);
      if (!ok) {
        $('#editor-problem').textContent = 'That FEN can’t be read.';
        $('#editor-ok').disabled = true;
        return;
      }
      this._load(fen);
      this._drawEditor(true);
    });
    $('#editor-reset').addEventListener('click', () => (this._load(START), this._drawEditor()));
    $('#editor-clear').addEventListener('click', () => (this._load('8/8/8/8/8/8/8/8 w - - 0 1'), this._drawEditor()));
    $('#editor-cancel').addEventListener('click', () => $('#editor-dialog').close());
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      if (problemWith(this.fen)) return;
      if (this.use) {
        $('#editor-dialog').close();
        return this.use(this.fen);
      }
      this.custom = { fen: this.fen, moves: [], name: 'Your own position' };
      this._set(this.custom);
      $('#editor-dialog').close();
    });
  }
}
