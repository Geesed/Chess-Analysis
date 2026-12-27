// Minimal interactive chessboard: renders a FEN, highlights, arrows, badges, click/drag to move.
import { Chess } from './chessutil.js';

const FILES = 'abcdefgh';
// Right-click annotation colours (chess.com-like): plain = red, Shift = green, Ctrl = blue, Alt = yellow
const MARK = {
  red:    { sq: 'rgba(235, 97, 80, .8)',  arrow: '#e8763c' },
  green:  { sq: 'rgba(120, 190, 70, .8)', arrow: '#15781b' },
  blue:   { sq: 'rgba(70, 140, 220, .8)', arrow: '#2a6fd6' },
  yellow: { sq: 'rgba(240, 200, 40, .85)', arrow: '#e6b800' },
};
const markColor = (e) => (e.shiftKey ? 'green' : e.ctrlKey || e.metaKey ? 'blue' : e.altKey ? 'yellow' : 'red');

const GLYPH = { k: '♚', q: '♛', r: '♜', b: '♝', n: '♞', p: '♟' };

export class Board {
  constructor(el, { onMove, canMove, onMarks, keepMarks } = {}) {
    this.el = el;
    this.onMarks = onMarks; // (squares, arrows) => the player drew or wiped something
    this.keepMarks = keepMarks || (() => false); // do drawings survive a click on the board?
    this.onMove = onMove;
    this.canMove = canMove || (() => true); // (color) => may pieces of this colour be moved now?
    this.orientation = 'w';
    this.fen = new Chess().fen();
    this.selected = null;
    this.opts = {};
    this.pieceSet = 'cburnett';
    this.marks = { squares: new Map(), arrows: new Map() };
    el.addEventListener('contextmenu', (e) => e.preventDefault());
    el.classList.add('board');
    el.innerHTML = '';
    this.grid = document.createElement('div');
    this.grid.className = 'grid';
    this.svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    this.svg.setAttribute('viewBox', '0 0 8 8');
    this.svg.classList.add('arrows');
    el.append(this.grid, this.svg);
    this.squares = {};
    for (let i = 0; i < 64; i++) {
      const sq = document.createElement('div');
      sq.className = 'sq';
      sq.addEventListener('pointerdown', (e) => this._down(e, sq.dataset.sq));
      this.grid.appendChild(sq);
    }
    window.addEventListener('pointerup', (e) => this._up(e));
    window.addEventListener('pointermove', (e) => this._dragMove(e));
    window.addEventListener('pointercancel', () => this._cancel()); // the phone took over the touch
  }

  /** Draw with every press instead of moving pieces, in this colour; null to stop. */
  setInk(color) {
    this.ink = color;
    this.el.classList.toggle('inking', !!color);
  }

  setPieceSet(name) {
    this.pieceSet = name;
    this.render();
  }

  clearMarks(rerender = true) {
    const had = this.marks.squares.size || this.marks.arrows.size;
    this.marks.squares.clear();
    this.marks.arrows.clear();
    if (had && rerender) this.render();
  }

  flip() {
    this.orientation = this.orientation === 'w' ? 'b' : 'w';
    this._closePromotion();
    this.render();
  }

  /** opts: { lastMove: {from,to}, arrows: [{from,to,color}], badge: {sq, sym, color}, hint: square, marks: {squares, arrows} (saved drawings) } */
  set(fen, opts = {}) {
    const moved = fen !== this.fen;
    if (moved) this.clearMarks(false);
    this.fen = fen;
    this.opts = opts;
    if (opts.marks) this.marks = { squares: new Map(Object.entries(opts.marks.squares || {})), arrows: new Map(Object.entries(opts.marks.arrows || {})) };
    if (moved) {
      this.selected = null;
      this.drag = null;
      this._closePromotion();
    }
    // same position, new arrows: don't redraw the piece out of the player's hand
    if (this.drag) this._drawArrows();
    else this.render();
  }

  /** New arrows on the same position, leaving pieces and choices alone. */
  setArrows(arrows) {
    this.opts = { ...this.opts, arrows };
    this._drawArrows();
  }

  render() {
    const chess = new Chess(this.fen);
    const { lastMove, badge } = this.opts;
    const kingInCheck = chess.inCheck()
      ? chess.board().flat().find((p) => p && p.type === 'k' && p.color === chess.turn())?.square
      : null;
    const targets = this.selected ? chess.moves({ square: this.selected, verbose: true }).map((m) => m.to) : [];
    const cells = this.grid.children;
    this.squares = {};
    for (let i = 0; i < 64; i++) {
      const r = Math.floor(i / 8);
      const f = i % 8;
      const file = this.orientation === 'w' ? f : 7 - f;
      const rank = this.orientation === 'w' ? 8 - r : r + 1;
      const name = FILES[file] + rank;
      const cell = cells[i];
      cell.dataset.sq = name;
      this.squares[name] = cell;
      const light = (file + rank) % 2 === 0; // a1 (file 0, rank 1) is dark
      let cls = 'sq ' + (light ? 'light' : 'dark');
      if (lastMove && (lastMove.from === name || lastMove.to === name)) cls += ' last';
      if (this.selected === name) cls += ' sel';
      if (this.opts.hint === name) cls += ' hint';
      if (kingInCheck === name) cls += ' check';
      cell.className = cls;
      const p = chess.get(name);
      let html = '';
      if (p) {
        html +=
          this.pieceSet === 'glyph'
            ? `<span class="pc ${p.color === 'w' ? 'white' : 'black'}">${GLYPH[p.type]}&#xFE0E;</span>`
            : `<img class="pc img" draggable="false" alt="" src="pieces/${this.pieceSet}/${p.color}${p.type.toUpperCase()}.svg">`;
      }
      const mark = this.marks.squares.get(name);
      if (mark) html += `<span class="mark" style="background:${MARK[mark].sq}"></span>`;
      if (targets.includes(name)) html += `<span class="${p ? 'capture-ring' : 'dot'}"></span>`;
      if (f === 0) html += `<span class="coord rank">${rank}</span>`;
      if (r === 7) html += `<span class="coord file">${FILES[file]}</span>`;
      if (badge && badge.sq === name)
        html += `<span class="badge" style="background:${badge.color}" title="${badge.label || ''}">${badge.sym}</span>`;
      cell.innerHTML = html;
    }
    this._drawArrows();
  }

  _center(sq) {
    const f = FILES.indexOf(sq[0]);
    const r = +sq[1];
    const x = this.orientation === 'w' ? f : 7 - f;
    const y = this.orientation === 'w' ? 8 - r : r - 1;
    return [x + 0.5, y + 0.5];
  }

  _drawArrows() {
    const arrows = [
      ...(this.opts.arrows || []),
      ...(this.rdrag?.to ? [{ from: this.rdrag.from, to: this.rdrag.to, color: MARK[this.rdrag.color].arrow, opacity: 0.5 }] : []),
      ...[...this.marks.arrows].map(([k, c]) => ({ from: k.slice(0, 2), to: k.slice(2, 4), color: MARK[c].arrow, opacity: 0.9 })),
    ];
    let html = '<defs>';
    arrows.forEach((a, i) => {
      html += `<marker id="ah${i}" markerWidth="4" markerHeight="4" refX="2" refY="2" orient="auto" markerUnits="strokeWidth"><path d="M0,0 L4,2 L0,4 z" fill="${a.color}"/></marker>`;
    });
    html += '</defs>';
    arrows.forEach((a, i) => {
      const [x1, y1] = this._center(a.from);
      const [x2, y2] = this._center(a.to);
      // a knight's arrow goes round the corner: the two squares first, then the one
      const dx = Math.abs(x2 - x1);
      const dy = Math.abs(y2 - y1);
      const corner = dx * dy === 2 ? (dx === 2 ? [x2, y1] : [x1, y2]) : null;
      const [fx, fy] = corner || [x1, y1]; // where the last leg starts
      const len = Math.hypot(x2 - fx, y2 - fy);
      const k = (len - 0.45) / len; // stop short so the head sits inside the target square
      const points = [[x1, y1], ...(corner ? [corner] : []), [fx + (x2 - fx) * k, fy + (y2 - fy) * k]];
      html += `<polyline points="${points.join(' ')}" fill="none" stroke="${a.color}" stroke-width="0.16" stroke-linecap="round" stroke-linejoin="miter" opacity="${a.opacity ?? 0.85}" marker-end="url(#ah${i})"/>`;
    });
    this.svg.innerHTML = html;
  }

  // ---------------------------------------------------------------- input
  _down(e, sq) {
    e.preventDefault();
    if (!e.isPrimary) return; // a second finger
    if (e.button === 2 || (this.ink && e.button === 0)) {
      // start an annotation (square mark or arrow)
      this.rdrag = { from: sq, color: e.button === 2 ? markColor(e) : this.ink };
      return;
    }
    if (e.button !== 0) return;
    this._closePromotion();
    if (!this.keepMarks() && (this.marks.squares.size || this.marks.arrows.size)) {
      this.clearMarks();
      this._marksChanged();
    }
    const chess = new Chess(this.fen);
    const p = chess.get(sq);
    if (this.selected && this.selected !== sq) {
      const legal = chess.moves({ square: this.selected, verbose: true }).find((m) => m.to === sq);
      if (legal) {
        this._emit(this.selected, sq, legal);
        return;
      }
    }
    if (p && p.color === chess.turn() && this.canMove(p.color)) {
      this.selected = sq;
      this.render();
      // start drag
      const pc = this.squares[sq].querySelector('.pc');
      if (pc) {
        this.drag = { from: sq, el: pc, startX: e.clientX, startY: e.clientY };
      }
    } else {
      this.selected = null;
      this.render();
    }
  }

  _squareAt(e) {
    const t = document.elementsFromPoint(e.clientX, e.clientY).find((n) => n.classList?.contains('sq'));
    return t && this.el.contains(t) ? t : null;
  }

  _dragMove(e) {
    if (!e.isPrimary) return;
    if (this.rdrag) {
      const to = this._squareAt(e)?.dataset.sq;
      const was = this.rdrag.to;
      this.rdrag.to = to === this.rdrag.from ? null : to;
      if (this.rdrag.to !== was) this._drawArrows();
      return;
    }
    if (!this.drag) return;
    const dx = e.clientX - this.drag.startX;
    const dy = e.clientY - this.drag.startY;
    const touch = e.pointerType === 'touch';
    if (touch && !this.drag.moved && Math.hypot(dx, dy) < 6) return; // a tap is never quite still
    this.drag.moved = true;
    // under a finger, show the piece larger and above it, and mark the square it would land on
    this.drag.el.style.transform = touch ? `translate(${dx}px, ${dy - this.el.clientHeight / 10}px) scale(1.6)` : `translate(${dx}px, ${dy}px)`;
    this.drag.el.classList.add('dragging');
    if (touch) this._over(this._squareAt(e));
  }

  _over(cell) {
    if (this.over === cell) return;
    this.over?.classList.remove('over');
    cell?.classList.add('over');
    this.over = cell;
  }

  _cancel() {
    this._over(null);
    if (!this.drag && !this.rdrag) return;
    this.drag = null;
    this.rdrag = null;
    this.render();
  }

  _up(e) {
    if (!e.isPrimary) return;
    this._over(null);
    if (this.rdrag) {
      const r = this.rdrag;
      this.rdrag = null;
      const t = this._squareAt(e);
      if (!t) return this._drawArrows();
      const to = t.dataset.sq;
      const map = to === r.from ? this.marks.squares : this.marks.arrows;
      const key = to === r.from ? to : r.from + to;
      if (map.get(key) === r.color) map.delete(key);
      else map.set(key, r.color);
      this.render();
      this._marksChanged();
      return;
    }
    if (!this.drag) return;
    const drag = this.drag;
    this.drag = null;
    drag.el.style.transform = '';
    drag.el.classList.remove('dragging');
    this.render();
    const target = this._squareAt(e);
    if (!target || target.dataset.sq === drag.from) return;
    const chess = new Chess(this.fen);
    const legal = chess.moves({ square: drag.from, verbose: true }).find((m) => m.to === target.dataset.sq);
    if (legal) this._emit(drag.from, target.dataset.sq, legal);
  }

  _marksChanged() {
    this.onMarks?.(Object.fromEntries(this.marks.squares), Object.fromEntries(this.marks.arrows));
  }

  _emit(from, to, legal) {
    this.selected = null;
    if (legal.promotion) return this._askPromotion(from, to, legal.color);
    this.onMove && this.onMove({ from, to });
  }

  _closePromotion() {
    this.promo?.remove();
    this.promo = null;
  }

  /** Let the player pick a piece, next to the promotion square. */
  _askPromotion(from, to, color) {
    this.render();
    this._closePromotion();
    const [x, y] = this._center(to);
    const el = (this.promo = document.createElement('div'));
    el.className = 'promo';
    el.style.left = `${(x - 0.5) * 12.5}%`;
    el.style[y < 4 ? 'top' : 'bottom'] = '0';
    for (const t of ['q', 'n', 'r', 'b']) {
      const b = document.createElement('button');
      b.title = { q: 'Queen', n: 'Knight', r: 'Rook', b: 'Bishop' }[t];
      b.innerHTML =
        this.pieceSet === 'glyph'
          ? `<span class="pc ${color === 'w' ? 'white' : 'black'}">${GLYPH[t]}&#xFE0E;</span>`
          : `<img class="pc img" alt="${b.title}" src="pieces/${this.pieceSet}/${color}${t.toUpperCase()}.svg">`;
      b.addEventListener('click', () => {
        this._closePromotion();
        this.onMove && this.onMove({ from, to, promotion: t });
      });
      el.append(b);
    }
    this.el.append(el);
  }
}
