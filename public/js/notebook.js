// The notes card, bookmarks and the library of saved games. Everything is stored in this browser.
import { shareFile } from './mobile.js';
import { Chess, formatLine, pvMoves } from './chessutil.js';
import { startFen } from './startpos.js';
import { NAGS, countNotes, isEmptyNote, toPgn } from './notes.js';

const GAMES = 'library:games';
const MARKS = 'library:bookmarks';
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const NAG_NAME = { '!!': 'Brilliant', '!': 'Good move', '!?': 'Interesting', '?!': 'Dubious', '?': 'Mistake', '??': 'Blunder' };

function read(key) {
  try {
    return JSON.parse(localStorage.getItem(key)) || [];
  } catch {
    return [];
  }
}
function write(key, list) {
  try {
    localStorage.setItem(key, JSON.stringify(list));
    return true;
  } catch {
    alert("This couldn't be saved: the browser's storage is full. Delete some saved games, or download them first.");
    return false;
  }
}
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const day = (t) => new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

async function download(title, text) {
  const name = `${title.replace(/[^\p{L}\p{N} _-]+/gu, '').trim().slice(0, 60) || 'game'}.pgn`;
  const type = 'application/x-chess-pgn';
  if (await shareFile(name, text, type)) return;
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

/** app: { state, board, play, current, goto, openLine, openPgn, renderPosition, renderMoveList } */
export class Notebook {
  constructor(app) {
    this.app = app;
    this.savedId = null; // the library entry this game belongs to
    this.dirty = false; // notes that would be lost by leaving
    this.tab = 'games';
    this._wire();
  }

  get game() {
    return this.app.state.game;
  }
  /** A game against the bot keeps its notes itself until it is over. */
  get live() {
    const { play } = this.app;
    return play.on && play.s.phase !== 'over';
  }
  note(ply = this.app.state.ply) {
    return this.game?.notes?.[ply];
  }

  /** Another game is on the board. */
  reset() {
    this.savedId = null;
    this.dirty = false;
  }

  okToLeave() {
    return !this.dirty || confirm('Your notes on this game are not saved. Leave without saving them?');
  }

  // ---------------------------------------------------------------- notes

  _edit(change, ply = this.app.state.ply) {
    const notes = (this.game.notes ||= {});
    const n = (notes[ply] ||= {});
    change(n);
    if (isEmptyNote(n)) delete notes[ply];
    if (this.live) this.app.play.keep();
    else if (this.game.free) {
      this.dirty = !this.savedId && countNotes(notes) > 0;
      this.game.free.changed();
    }
    else if (this.savedId) this._store();
    else this.dirty = countNotes(notes) > 0;
    this.app.renderMoveList();
    this._status();
  }

  /** Drawings made on the board. Only positions of the game itself keep them. */
  setMarks(squares, arrows) {
    if (!this.game || this.app.state.variation || this.app.puzzling()) return;
    this._edit((n) => Object.assign(n, { squares, arrows }));
    this.render();
  }

  /** Draw with a finger, in this colour (null: moves pieces again). */
  _draw(ink) {
    this.app.board.setInk(ink);
    document.querySelectorAll('#draw [data-ink]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.ink === ink));
    $('#draw-hint').textContent = ink ? 'Drag to draw an arrow, tap to mark a square. Tap the colour again to stop.' : 'Pick a colour to draw arrows and mark squares on the board.';
  }

  addLine() {
    const v = this.app.state.variation;
    if (!v) return;
    if (this.game.free) return this.game.free.keep();
    const moves = v.moves.map((m) => m.lan);
    const had = this.note(v.base)?.lines || [];
    if (!had.some((l) => l.moves.join() === moves.join())) this._edit((n) => (n.lines = [...had, { moves }]), v.base);
    this.toast('Line added to your notes');
  }

  render() {
    const { state } = this.app;
    const card = $('#notes');
    const show = !!this.game && !state.variation && !this.app.puzzling();
    card.hidden = !show;
    this.renderStar();
    if (!show || !card.open) this._draw(null);
    if (!show) return;
    const n = this.note() || {};
    const p = state.ply;
    const move = p ? this.game.moves[p - 1] : null;
    $('#notes-title').textContent = move ? `Your notes on ${formatLine(move.before, [move])}` : 'Your notes on the starting position';
    const area = $('#note-text');
    if (area.dataset.ply !== String(p) || document.activeElement !== area) area.value = n.text || '';
    area.dataset.ply = p;
    $('#nags').hidden = !move;
    $('#nags').innerHTML = NAGS.map((x) => `<button class="btn small${n.nag === x ? ' on' : ''}" data-nag="${x}" title="${NAG_NAME[x]}" aria-pressed="${n.nag === x}">${x}</button>`).join('');
    const fen = this.game.fens[p];
    $('#note-lines').innerHTML = (n.lines || [])
      .map((l, i) => `<div class="note-line"><button class="mlink" data-line="${i}" title="Show this line on the board">${esc(formatLine(fen, pvMoves(fen, l.moves)))}</button><button class="mlink" data-drop="${i}" title="Remove this line" aria-label="Remove this line">✕</button>${l.text ? `<div class="muted small">${esc(l.text)}</div>` : ''}</div>`)
      .join('');
    $('#clear-marks').hidden = !Object.keys({ ...n.squares, ...n.arrows }).length;
    this._status();
  }

  _status() {
    const save = $('#save-game');
    save.hidden = this.live;
    save.textContent = this.savedId ? 'Saved ✓' : this.game.free ? 'Save to library' : 'Save annotated game';
    save.disabled = !!this.savedId;
    $('#note-status').textContent = this.live ? 'Kept with this game while you play.' : this.savedId ? 'Changes are saved as you make them.' : this.dirty ? 'Not saved yet.' : '';
  }

  // ---------------------------------------------------------------- saved games

  _title() {
    if (this.game.free) return this.game.free.title();
    const h = this.game.headers || {};
    const name = (x, d) => (x && x !== '?' ? x : d);
    return h.White || h.Black ? `${name(h.White, 'White')} vs ${name(h.Black, 'Black')}` : this.game.moves.length ? 'Untitled game' : 'Untitled position';
  }

  /** Write the game on the board to its library entry, or a new one. */
  _store() {
    const game = this.game.free ? this.game.free.game() : this.game;
    const list = read(GAMES);
    const old = list.find((g) => g.id === this.savedId);
    const entry = {
      id: old?.id || newId(), title: old?.title || this._title(), created: old?.created || Date.now(), updated: Date.now(),
      pgn: toPgn(game), orientation: this.app.board.orientation, pov: this.app.state.pov,
      fen: game.fens[game.fens.length - 1], moves: game.moves.length, notes: countNotes(game.notes), result: game.headers?.Result || '*',
    };
    if (!write(GAMES, [entry, ...list.filter((g) => g !== old)])) {
      this.dirty = true;
      return false;
    }
    this.savedId = entry.id;
    this.dirty = false;
    return true;
  }

  /** Lines were added or removed on the explore board. */
  update() {
    if (this.savedId) this._store();
    this._status();
  }

  saveGame() {
    if (!this.game || this.live) return;
    if (this._store()) this.toast('Saved. Find it under Library.');
    this._status();
  }

  _openGame(g) {
    if (!this.app.openPgn(g.pgn, g.pov, g.orientation)) return false;
    this.savedId = g.id;
    this.render();
    return true;
  }

  // ---------------------------------------------------------------- bookmarks

  _bookmark() {
    return read(MARKS).find((b) => b.fen === this.app.current().fen);
  }

  renderStar() {
    const on = !!this.game && !!this._bookmark();
    const b = $('#bookmark');
    b.textContent = on ? '★' : '☆';
    b.classList.toggle('on', on);
    b.title = `${on ? 'Edit the bookmark on' : 'Bookmark'} this position (B)`;
    b.setAttribute('aria-label', b.title);
  }

  askBookmark() {
    if (!this.game) return;
    const old = this._bookmark();
    const { move } = this.app.current();
    const form = $('#bookmark-form').elements;
    form.name.value = old?.name || `${this._title()}${move ? `, ${formatLine(move.before, [move])}` : ''}`;
    form.note.value = old?.note || '';
    $('#bookmark-remove').hidden = !old;
    $('#bookmark-dialog').showModal();
    form.name.select();
  }

  _saveBookmark() {
    const { state, current, board } = this.app;
    const form = $('#bookmark-form').elements;
    const { fen } = current();
    const v = state.variation;
    const list = read(MARKS);
    const old = list.find((b) => b.fen === fen);
    const entry = old || {
      id: newId(), fen, created: Date.now(), orientation: board.orientation, pov: state.pov, gameId: this.game.free?.offMain ? null : this.savedId,
      pgn: toPgn(this.game), ply: v ? v.base : state.ply, line: v ? v.moves.slice(0, v.idx).map((m) => m.lan) : [],
    };
    Object.assign(entry, { name: form.name.value.trim() || 'Untitled position', note: form.note.value.trim() });
    if (write(MARKS, old ? list : [entry, ...list])) this.toast(old ? 'Bookmark updated' : 'Bookmarked. Find it under Library.');
    this.renderStar();
  }

  _openBookmark(b) {
    // prefer the saved game, which has the latest notes, as long as it still leads to this position
    const saved = b.gameId && read(GAMES).find((g) => g.id === b.gameId);
    if (!(saved ? this._openGame(saved) : this.app.openPgn(b.pgn, b.pov, b.orientation))) return;
    this.app.goto(b.ply);
    if (b.line.length) this.app.openLine(b.ply, b.line, b.line.length);
  }

  // ---------------------------------------------------------------- library

  openLibrary() {
    this._renderLibrary();
    if (!$('#library-dialog').open) $('#library-dialog').showModal();
  }

  /** Bookmarks as places to start a game from. */
  starts() {
    return read(MARKS).map((b) => ({ name: b.name, start: this._start(b) }));
  }

  /** With the moves that led there if they can be read, so openings are still recognised. */
  _start(b) {
    const c = new Chess();
    try {
      c.loadPgn(b.pgn);
      const all = c.history({ verbose: true });
      const fen = all[0]?.before || c.fen();
      const moves = [...all.slice(0, b.ply).map((m) => m.lan), ...b.line];
      if (startFen({ fen, moves }) === b.fen) return { fen, moves, name: b.name };
    } catch {
      // fall through: the position alone will do
    }
    return { fen: b.fen, moves: [], name: b.name };
  }

  miniBoard(fen, orientation) {
    const c = new Chess(fen);
    const rows = c.board();
    if (orientation === 'b') rows.reverse().forEach((r) => r.reverse());
    return `<span class="mini" aria-hidden="true">${rows
      .flatMap((r, y) => r.map((p, x) => `<i class="${(x + y) % 2 ? 'd' : 'l'}">${p ? `<img alt="" src="pieces/cburnett/${p.color}${p.type.toUpperCase()}.svg">` : ''}</i>`))
      .join('')}</span>`;
  }

  _renderLibrary() {
    document.querySelectorAll('[data-lib]').forEach((t) => t.classList.toggle('active', t.dataset.lib === this.tab));
    $('#library-all').hidden = this.tab !== 'games' || !read(GAMES).length;
    this.renderList($('#library-list'), this.tab);
  }

  /** Draw the saved games or bookmarks (tab: 'games' | 'bookmarks') into an element of a dialog. */
  renderList(el, tab) {
    const games = tab === 'games';
    const list = read(games ? GAMES : MARKS);
    const again = () => (el.id === 'library-list' ? this._renderLibrary() : this.renderList(el, tab));
    if (!list.length) {
      el.innerHTML = `<p class="muted">${games ? 'No saved games yet. Add notes to a game, then press "Save annotated game".' : 'No bookmarks yet. Press ☆ under the board to keep a position.'}</p>`;
      return;
    }
    el.innerHTML = list
      .map((x, i) => {
        const about = games ? `${Math.ceil(x.moves / 2)} moves · ${x.notes} note${x.notes === 1 ? '' : 's'} · ${x.result === '*' ? 'no result' : x.result} · ${day(x.updated)}` : day(x.created);
        return `<div class="lib-item">
          <button class="lib-open" data-open="${i}">${this.miniBoard(x.fen, x.orientation)}<span><b>${esc(games ? x.title : x.name)}</b><span class="muted small">${esc(about)}</span>${x.note ? `<span class="small">${esc(x.note)}</span>` : ''}</span></button>
          <span class="lib-acts"><button class="btn small" data-rename="${i}">Rename</button>${games ? `<button class="btn small" data-down="${i}">Download PGN</button>` : `<button class="btn small" data-play="${i}">Play from here</button>`}<button class="btn small" data-del="${i}">Delete</button></span>
        </div>`;
      })
      .join('');
    const key = games ? GAMES : MARKS;
    const field = games ? 'title' : 'name';
    const on = (attr, fn) => el.querySelectorAll(`[data-${attr}]`).forEach((b) => b.addEventListener('click', () => fn(list[+b.dataset[attr]])));
    on('open', (x) => {
      if (this.live && !confirm('Leave the game you are playing? It stays saved, and you can resume it from Play.')) return;
      if (!this.okToLeave()) return;
      this.dirty = false; // already asked
      el.closest('dialog').close();
      games ? this._openGame(x) : this._openBookmark(x);
    });
    on('play', (x) => {
      el.closest('dialog').close();
      this.app.openSetup(this._start(x));
    });
    on('rename', (x) => {
      const name = prompt('New name', x[field])?.trim();
      if (!name) return;
      x[field] = name;
      write(key, list);
      again();
    });
    on('down', (x) => download(x.title, x.pgn));
    on('del', (x) => {
      if (!confirm(`Delete "${x[field]}"? This can't be undone.`)) return;
      write(key, list.filter((y) => y !== x));
      if (x.id === this.savedId) {
        this.savedId = null;
        this.dirty = countNotes(this.game?.notes) > 0;
      }
      again();
      if (this.game) this.render();
    });
  }

  // ---------------------------------------------------------------- wiring

  toast(text) {
    const el = $('#toast');
    el.textContent = text;
    el.classList.add('show');
    clearTimeout(this._toast);
    this._toast = setTimeout(() => el.classList.remove('show'), 2500);
  }

  _wire() {
    const area = $('#note-text');
    area.addEventListener('input', () => this._edit((n) => (n.text = area.value), +area.dataset.ply));
    $('#nags').addEventListener('click', (e) => {
      const x = e.target.dataset.nag;
      if (!x) return;
      this._edit((n) => (n.nag = n.nag === x ? '' : x));
      this.render();
    });
    $('#note-lines').addEventListener('click', (e) => {
      const { line, drop } = e.target.dataset;
      const { ply } = this.app.state;
      if (line) this.app.openLine(ply, this.note().lines[+line].moves, 1);
      if (drop) {
        this._edit((n) => (n.lines = n.lines.filter((_, i) => i !== +drop)));
        this.render();
      }
    });
    $('#clear-marks').addEventListener('click', () => {
      this._edit((n) => Object.assign(n, { squares: {}, arrows: {} }));
      this.app.renderPosition();
    });
    $('#save-game').addEventListener('click', () => this.saveGame());
    $('#var-keep').addEventListener('click', () => this.addLine());
    const card = $('#notes');
    card.open = localStorage.getItem('notesOpen') !== '0';
    card.addEventListener('toggle', () => {
      localStorage.setItem('notesOpen', card.open ? '1' : '0');
      if (!card.open) this._draw(null);
    });
    $('#draw').addEventListener('click', (e) => {
      const { ink } = e.target.dataset;
      if (ink) this._draw(this.app.board.ink === ink ? null : ink);
    });

    $('#bookmark').addEventListener('click', () => this.askBookmark());
    $('#bookmark-form').addEventListener('submit', () => this._saveBookmark()); // method=dialog closes it
    $('#bookmark-cancel').addEventListener('click', () => $('#bookmark-dialog').close());
    $('#bookmark-remove').addEventListener('click', () => {
      const { fen } = this.app.current();
      write(MARKS, read(MARKS).filter((b) => b.fen !== fen));
      $('#bookmark-dialog').close();
      this.renderStar();
      this.toast('Bookmark removed');
    });

    document.querySelectorAll('[data-open-library]').forEach((b) => b.addEventListener('click', () => this.openLibrary()));
    $('#close-library').addEventListener('click', () => $('#library-dialog').close());
    $('#library-all').addEventListener('click', () => download('annotated games', read(GAMES).map((g) => g.pgn).join('\n')));
    document.querySelectorAll('[data-lib]').forEach((t) =>
      t.addEventListener('click', () => {
        this.tab = t.dataset.lib;
        this._renderLibrary();
      })
    );
    window.addEventListener('beforeunload', (e) => this.dirty && e.preventDefault());
  }
}
