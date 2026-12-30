// The openings screen: finding an opening, looking round in it, and learning lines by heart.
import { Chess, colorName, formatLine, materialPhrase, nullMove, other, pvMoves, settledOutcome } from './chessutil.js';
import { formatEval } from './analyzer.js';
import { moveIdeaText } from './explain.js';
import { facts, planFor } from './position.js';
import { bookLength, epd, openingName } from './opening.js';
import { INFO, PICKS, SYSTEMS, guideFor, infoFor } from './openinginfo.js';
import { branchOf, familyOf, folders } from './families.js';
import { BUNDLES } from './bundles.js';
import { breakText, goalNow, pawnBreaks, tension, reasonHolds } from './midgame.js';
import { Tree, FEW, SOUND, buildLines, buildSet, cardKey, grade, pickNext, progress, scoreOf, trouble } from './repertoire.js';

const $ = (s) => document.querySelector(s);
const STORE = 'openings';
const STEP = 10; // lines a course starts with, and grows by
const MOST = 100;
const LENGTHS = { 16: 'Short: 8 moves', 24: 'Normal: 12 moves', 36: 'Deep: 18 moves' };
const LENGTH = 24;
// a set is a course made of many openings: a whole folder, or a bundle
const SET = { step: 20, start: 24, most: 200, length: 16 };
const titleOf = (c) => (c.set?.startsWith('folder:') ? `${c.name}: all variations` : c.name);
const CODE = / \([A-E]\d\d\)$/;
const bare = (san) => san.replace(/[+#]/g, '');
const START = new Chess().fen();
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const plain = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/defence/g, 'defense').replace(/[’']/g, '');
const pct = (x) => (x >= 0.995 ? '100%' : x < 0.01 ? '<1%' : `${Math.round(100 * x)}%`);
const btn = (act, label, cls = '') => `<button class="btn ${cls}" data-act="${act}">${label}</button>`;
/** The tree stores a mate as 10000 minus its distance. */
const evOf = (cp) => (Math.abs(cp) > 9000 ? { cp: null, mate: Math.sign(cp) * Math.max(1, 10000 - Math.abs(cp)) } : { cp, mate: null });
const inWords = (cp) => {
  const x = Math.abs(cp);
  const side = cp > 0 ? 'White' : 'Black';
  return x <= 25 ? 'about equal' : x <= 70 ? `slightly better for ${side}` : x <= 150 ? `better for ${side}` : `winning chances for ${side}`;
};
const when = (t) => {
  const days = Math.ceil((t - Date.now()) / 864e5);
  return days <= 1 ? 'tomorrow' : `in ${days} days`;
};

function movesOf(sans) {
  const c = new Chess();
  return sans.map((s) => c.move(s));
}
/** "1. e4 e5 2. Nf3" */
const lineText = (sans) => formatLine(START, movesOf(sans));

/**
 * What is wrong with a move, from the engine's reply to it. loss: centipawns against the best move.
 * Always names something that can be checked on the board.
 */
export function moveVerdict(m, line, loss) {
  const them = colorName(other(m.color));
  const reply = pvMoves(m.after, line.pv);
  if (line.mate > 0) return `${m.san} allows mate in ${line.mate}, starting with ${reply[0].san}.`;
  const out = settledOutcome(m.before, [m.lan, ...line.pv], m.color);
  if (loss > 80 && out.delta <= -1) return `After ${m.san}, ${out.moves.slice(1).map((x) => x.san).join(', ')} wins ${materialPhrase(out.lost, out.gained, -out.delta) || 'material'} for ${them}.`;
  if (loss > 60) return `${m.san} gives away about ${(loss / 100).toFixed(1)} pawns’ worth. ${them}’s best answer is ${reply[0].san}.`;
  return `${m.san} is playable, but it isn’t known theory here.`;
}

/** app: { state, engine, board, show, renderPosition, renderMoveList, toast, openSetup, mayLeave, miniBoard } */
export class Openings {
  constructor(app) {
    this.app = app;
    this.mode = null; // null | 'explore' | 'learn'
    this.token = 0;
    let saved = {};
    try {
      saved = JSON.parse(localStorage.getItem(STORE)) || {};
    } catch {
      // start afresh
    }
    // courses: [{ name, color, root: "e4 e5 ...", size, plies, system }], or with set: 'folder:<key>' | 'bundle:<id>' instead of root; cards: see repertoire.js, prefs: { w: { epd: san }, b }
    this.data = { courses: [], cards: {}, ...saved, prefs: { w: {}, b: {}, ...saved.prefs } };
    this._wire();
  }

  get on() {
    return !!this.mode;
  }
  get _game() {
    return this.app.state.game;
  }
  canMove(color) {
    if (this.mode === 'explore') return true;
    return this.phase === 'ask' && color === this.course.color && this.app.state.ply === this._game.moves.length;
  }

  leave() {
    this.token++;
    this.mode = null;
  }

  _save() {
    try {
      localStorage.setItem(STORE, JSON.stringify(this.data));
    } catch (e) {
      console.warn('Could not save opening progress', e);
    }
    this._count();
  }

  /** The number of lines waiting, on the button that opens this screen. */
  _count() {
    const due = Object.values(this.data.cards).filter((c) => !c.stale && c.due <= Date.now()).length;
    $('#openings-due').textContent = due || '';
    $('#openings-due').hidden = !due;
  }

  async load() {
    this.loading ||= Promise.all(['data/opening-tree.json', 'data/lines.json'].map(async (f) => (await fetch(f)).json())).then(([tree, lines]) => {
      this.tree = new Tree(tree);
      this.names = lines.map(([eco, name, moves]) => {
        const sans = moves.split(' ');
        return { eco, name, sans, n: this.tree.node(this.tree.walk(sans).at(-1)).n };
      });
      this.kinds = folders(this.names);
      this._sync();
    });
    try {
      await this.loading;
      return true;
    } catch {
      this.loading = null;
      alert('The openings could not be loaded.');
      return false;
    }
  }

  // ---------------------------------------------------------------- the window

  async open(search = '') {
    if (!(await this.load())) return;
    $('#openings-search').value = search;
    this._renderDialog();
    if (!$('#openings-dialog').open) $('#openings-dialog').showModal();
  }

  /** Lines change with the length of a course, a preferred move or new data. What was learned stays known, but isn't asked any more. */
  _sync() {
    const live = new Set(this.data.courses.flatMap((x) => this._lines(x).map((l) => cardKey(x.color, l.sans))));
    for (const [k, c] of Object.entries(this.data.cards)) {
      if (live.has(k)) delete c.stale;
      else c.stale = true;
    }
    this._save();
  }

  /** The openings in a set: { name, items, strict (the main opening's moves), about }, or null if it no longer exists. */
  _members(set) {
    const [kind, key] = [set.slice(0, set.indexOf(':')), set.slice(set.indexOf(':') + 1)];
    const families = this.kinds.flatMap((k) => k.families);
    if (kind === 'bundle') {
      const b = BUNDLES.find((x) => x.id === key);
      if (!b) return null;
      const items = b.members.map((m) => families.find((f) => f.name === m)?.main || this.names.filter((o) => o.name === m).sort((x, y) => y.n - x.n)[0]).filter(Boolean);
      return { name: b.name, about: b.about, color: b.color, items };
    }
    const [family, branch] = key.split('|');
    const f = families.find((x) => x.name === family);
    const items = branch ? f?.branches.find((b) => b.name === branch)?.items : f?.items;
    if (!items) return null;
    const main = branch ? [...items].sort((a, b) => a.sans.length - b.sans.length || b.n - a.n)[0] : f.main;
    return { name: branch ? main.name.split(',')[0] : family, items, strict: main.sans };
  }

  /** The lines of a set: see buildSet. */
  _set({ set, color, plies = SET.length }) {
    const prefs = this.data.prefs[color];
    const key = [set, color, plies, JSON.stringify(prefs)].join('|');
    this.sets ||= new Map();
    if (!this.sets.has(key)) {
      const m = this._members(set);
      this.sets.set(key, m ? buildSet(this.tree, m.items, color, { max: SET.most, plies, strict: m.strict, prefs: this._prefsByPosition(prefs), keyOf: (i) => i }) : { lines: [], cover: 0, members: [] });
    }
    return this.sets.get(key);
  }

  /** The moves a course starts from. */
  _root(c) {
    if (!c.set) return c.root ? c.root.split(' ') : [];
    return this._members(c.set)?.strict || [];
  }

  _lines(course, size = course.size) {
    if (course.set) return this._set(course).lines.slice(0, size);
    const root = course.root ? course.root.split(' ') : [];
    const prefs = this.data.prefs[course.color];
    const plies = course.plies || LENGTH;
    const key = [course.root, course.color, plies, course.system, JSON.stringify(prefs)].join('|');
    this.built ||= new Map();
    if (!this.built.has(key)) {
      const chosen = this._prefsByPosition(prefs);
      this.built.set(key, buildLines(this.tree, root, course.color, { max: MOST, plies, system: course.system, prefs: chosen, keyOf: (i) => i }));
    }
    return this.built.get(key).slice(0, size);
  }

  /** prefs are kept by position text, so they survive a new edition of the tree. */
  _prefsByPosition(prefs) {
    const out = {};
    for (const [line, san] of PICKS) out[this.tree.walk(line.split(' ')).at(-1)] = san;
    for (const [key, { line, san }] of Object.entries(prefs)) {
      const path = this.tree.walk(line ? line.split(' ') : []);
      if (path.length === (line ? line.split(' ').length : 0) + 1) out[path.at(-1)] = san;
      else console.warn('No longer in the tree', key);
    }
    return out;
  }

  /** The side an opening is chosen by. */
  _side(o) {
    return (INFO.get(o.name) || infoFor(o.name))?.side || (o.sans.length % 2 ? 'w' : 'b');
  }

  /** One opening in a list. label: its name within the folder it is shown in. */
  _row(o, label = o.name) {
    const path = this.tree.walk(o.sans);
    const node = this.tree.node(path.at(-1));
    const side = this._side(o);
    const score = scoreOf(node, side);
    const about = [o.eco, node.n ? `${pct(node.n / this.tree.node(0).n)} of games` : 'rare', score == null ? '' : `${colorName(side)} scores ${Math.round(score)}%`, inWords(node.cp)].filter(Boolean).join(' · ');
    const c = `data-line="${esc(o.sans.join(' '))}" data-name="${esc(o.name)}" data-color="${side}"`;
    return `<div class="lib-item"><button class="lib-open" data-do="explore" ${c}>${this.app.miniBoard(movesOf(o.sans).at(-1).after, side)}<span><b>${esc(label)}</b><span class="small">${esc(lineText(o.sans))}</span><span class="muted small">${esc(about)}</span></span></button>
      <span class="lib-acts"><button class="btn small primary" data-do="learn" ${c}>Learn as ${colorName(side)}</button><button class="btn small" data-do="explore" ${c}>Explore</button></span></div>`;
  }

  /** A folder; its contents are drawn when it is opened. */
  _folder(key, title, count, note = '', open = false) {
    return `<details class="folder" data-folder="${esc(key)}"${open ? ' open' : ''}><summary><b>${esc(title)}</b> <span class="muted small">${note ? `${note} · ` : ''}${count} opening${count === 1 ? '' : 's'}</span></summary><div class="folder-in">${open ? this._folderHtml(key) : ''}</div></details>`;
  }

  /** key: "family" or "family|branch". A search only shows what it found. */
  _folderHtml(key) {
    if (key === '*bundles') return this._bundles().map((b) => this._bundleRow(b)).join('');
    const [family, branch] = key.split('|');
    const f = this.shown.get(family);
    const short = (o) => (o.name.startsWith(`${family}: `) ? o.name.slice(family.length + 2) : o.name);
    if (branch) {
      const { items } = f.branches.find((b) => b.name === branch);
      return this._wholeHtml(key, items[0]) + items.map((o) => this._row(o, short(o))).join('');
    }
    const sys = SYSTEMS[family];
    const all = branch ? '' : this._wholeHtml(key, f.main);
    const whole = sys
      ? `<div class="folder-top"><span>One course for the whole system, whatever ${colorName(other(sys.color))} plays.</span><button class="btn small primary" data-do="system" data-name="${esc(family)}">Learn it all as ${colorName(sys.color)}</button></div>`
      : '';
    const top = f.items.filter((o) => !branchOf(o.name));
    const rest = f.branches.map((b) => (b.items.length > 1 ? this._folder(`${family}|${b.name}`, b.name.replace(`${family}: `, ''), b.items.length) : this._row(b.items[0], short(b.items[0]))));
    return whole + all + top.map((o) => this._row(o)).join('') + rest.join('');
  }

  /** On top of a folder: learn everything in it. */
  _wholeHtml(key, main) {
    const set = `folder:${key}`;
    const side = this._side(main);
    const { members, cover } = this._set({ set, color: side });
    if (members.length < 2) return '';
    return `<div class="folder-top"><span><b>Learn the whole folder</b><br><span class="small">${members.length} variations people really play, covered by ${cover} line${cover === 1 ? '' : 's'}</span></span><span class="folder-acts">${this._setBtn(set, side, 'primary')}${this._setBtn(set, other(side))}</span></div>`;
  }

  _setBtn(set, color, cls = '') {
    const has = this.data.courses.some((c) => c.set === set && c.color === color);
    return `<button class="btn small ${cls}" data-do="set" data-set="${esc(set)}" data-color="${color}">${has ? 'Continue' : 'Learn'} as ${colorName(color)}</button>`;
  }

  /** The bundles that fit the search. */
  _bundles() {
    const words = plain($('#openings-search').value.trim()).split(/\s+/).filter(Boolean);
    return BUNDLES.filter((b) => words.every((w) => plain(`${b.name} ${b.members.join(' ')}`).includes(w)));
  }

  _bundleRow(b) {
    // "Classical Variation" says nothing by itself, unless they are all variations of one opening
    const one = new Set(b.members.map((m) => m.split(':')[0])).size === 1;
    const short = (m) => (one || !/Variation$/.test(m) ? m.replace(/^.*: /, '') : m);
    const set = `bundle:${b.id}`;
    return `<div class="lib-item bundle"><span><b>${esc(b.name)}</b><span class="small">${esc(b.about)}</span><span class="muted small">${esc(b.members.map(short).join(' · '))}</span></span><span class="lib-acts">${this._setBtn(set, b.color, 'primary')}</span></div>`;
  }

  _coursesHtml() {
    const { courses, cards } = this.data;
    if (!courses.length) return '';
    const state = courses.map((c) => progress(this._lines(c), cards, c.color));
    const due = state.reduce((n, p) => n + p.due, 0);
    const list = courses.map((c, i) => {
      const p = state[i];
      const lengths = Object.entries(LENGTHS).map(([v, l]) => `<option value="${v}"${+v === (c.plies || (c.set ? SET.length : LENGTH)) ? ' selected' : ''}>${l}</option>`).join('');
      return `<div class="lib-item"><button class="lib-open" data-do="continue" data-i="${i}">${this.app.miniBoard(movesOf(this._root(c)).at(-1)?.after || START, c.color)}<span><b>${esc(titleOf(c))}</b><span class="small">as ${colorName(c.color)}${c.set ? ` · ${this._set(c).members.length} openings` : ''}</span>
        <span class="course-bar" role="img" aria-label="${p.learned} of ${p.total} lines learned"><i style="width:${p.total ? (100 * p.learned) / p.total : 0}%"></i></span>
        <span class="muted small">${p.learned} of ${p.total} lines learned${p.due ? ` · <b>${p.due} due now</b>` : p.learned ? ` · next review ${when(p.next)}` : ''}</span></span></button>
        <span class="lib-acts"><button class="btn small primary" data-do="continue" data-i="${i}">${p.due ? 'Review' : p.learned < p.total ? 'Learn' : 'Practise'}</button><select class="small" data-length="${i}" aria-label="How long the lines are">${lengths}</select><button class="btn small" data-do="drop" data-i="${i}">Remove</button></span></div>`;
    });
    return `<div class="row between"><h3>What you are learning</h3>${due ? `<button class="btn small primary" data-do="review">Review all that is due (${due})</button>` : ''}</div>${list.join('')}`;
  }

  _bundleFolder(open) {
    const n = this._bundles().length;
    return `<details class="folder" data-folder="*bundles"${open ? ' open' : ''}><summary><b>Bundles</b> <span class="muted small">${n} set${n === 1 ? '' : 's'} of openings that share ideas</span></summary><div class="folder-in">${open ? this._folderHtml('*bundles') : ''}</div></details>`;
  }

  _renderDialog() {
    const el = $('#openings-list');
    const q = plain($('#openings-search').value.trim());
    const open = new Set([...el.querySelectorAll('.folder[open]')].map((d) => d.dataset.folder));
    const words = q.split(/\s+/).filter(Boolean);
    const kinds = q ? folders(this.names.filter((o) => words.every((w) => plain(`${o.eco} ${o.name} ${familyOf(o.name)}`).includes(w)))) : this.kinds;
    this.shown = new Map(kinds.flatMap((k) => k.families).map((f) => [f.name, f]));
    const folder = (f, isOpen) => this._folder(f.name, f.name, f.items.length, `${pct(f.n / this.tree.node(0).n)} of games${guideFor(f.name) ? ' · with guide' : ''}`, isOpen);
    let html;
    if (q) {
      const found = kinds.flatMap((k) => k.families).sort((a, b) => b.n - a.n);
      // few folders: show what is in them straight away
      const bundles = this._bundles().length ? this._bundleFolder(open.has('*bundles') || !found.length) : '';
      html = found.map((f, i) => folder(f, i < 2 || found.length < 4)).join('') + bundles || '<p class="muted">No opening with that name.</p>';
      if (found.length > 3) html = bundles + found.map((f, i) => folder(f, i < 2)).join('');
    } else {
      html = `${this._coursesHtml()}<h3>Train similar openings together</h3>${this._bundleFolder(open.has('*bundles'))}<div class="row between"><h3>All openings</h3><button class="btn small" data-do="explore" data-line="" data-name="" data-color="w">Explore from the first move</button></div>`;
      html += kinds.map((k) => `<h4>${k.kind}</h4>${k.families.map((f) => folder(f, open.has(f.name))).join('')}`).join('');
    }
    el.innerHTML = html;
    const m = this.tree.meta;
    $('#openings-source').textContent = `From ${m.games.toLocaleString()} games between players rated ${m.rating} or more${m.strong ? ` and ${m.strong.toLocaleString()} between strong ones (2300 to 2500 and up)` : ''}, all on lichess, bullet left out. Evaluations by Stockfish. Your progress is kept in this browser only.`;
  }

  _wire() {
    this._count();
    const dlg = $('#openings-dialog');
    document.querySelectorAll('[data-open-openings]').forEach((b) => b.addEventListener('click', () => this.open()));
    $('#close-openings').addEventListener('click', () => dlg.close());
    $('#openings-search').addEventListener('input', () => {
      this._renderDialog();
      $('#openings-list').scrollTop = 0;
    });
    // "toggle" doesn't bubble, so catch it on the way down
    $('#openings-list').addEventListener('toggle', (e) => {
      const d = e.target;
      const inside = d.matches?.('.folder[open]') && d.querySelector('.folder-in');
      if (inside && !inside.innerHTML) inside.innerHTML = this._folderHtml(d.dataset.folder);
    }, true);
    $('#openings-list').addEventListener('change', (e) => {
      if (e.target.dataset.length == null) return;
      this.data.courses[+e.target.dataset.length].plies = +e.target.value;
      this._sync();
      this._renderDialog();
    });
    $('#openings-list').addEventListener('click', (e) => {
      const b = e.target.closest('[data-do]');
      if (!b) return;
      const { line, name, color, i, set } = b.dataset;
      const act = b.dataset.do;
      if (act === 'drop') return this._drop(+i);
      if (!this.app.mayLeave()) return;
      dlg.close();
      if (act === 'explore') this.explore(line ? line.split(' ') : [], color);
      else if (act === 'learn') this.learn(name, line, color);
      else if (act === 'set') this.learnSet(set, color);
      else if (act === 'system') this.learn(name, SYSTEMS[name].root, SYSTEMS[name].color, SYSTEMS[name].system);
      else if (act === 'continue') this._startCourse(this.data.courses[+i]);
      else this._reviewAll();
    });
  }

  _drop(i) {
    const { courses, cards } = this.data;
    const c = courses[i];
    const mine = this._lines(c).map((l) => cardKey(c.color, l.sans));
    if (mine.some((k) => cards[k]) && !confirm(`Remove “${titleOf(c)}” and forget what you have learned in it?`)) return;
    courses.splice(i, 1);
    const kept = new Set(courses.flatMap((x) => this._lines(x).map((l) => cardKey(x.color, l.sans))));
    for (const k of mine) if (!kept.has(k)) delete cards[k];
    this._sync();
    this._renderDialog();
  }

  /** From elsewhere in the app: the opening with this name, or the closest thing to it. */
  async study(name, color) {
    if (!(await this.load())) return;
    const o = this.names.find((x) => x.name === name) || this.names.filter((x) => x.name.startsWith(name)).sort((a, b) => a.sans.length - b.sans.length)[0];
    if (!o) return this.open(name);
    if (this.app.mayLeave()) this.explore(o.sans, color);
  }

  /** The theory part of a game on the board. */
  async studyGame(game, color) {
    if (!(await this.load()) || !this.app.mayLeave()) return;
    const n = bookLength(this.app.state.book, game.fens);
    this.explore(game.moves.slice(0, n).map((m) => m.san), color || 'w');
  }

  // ---------------------------------------------------------------- looking round

  async explore(sans, color = 'w') {
    if (!(await this.load())) return;
    this.app.show({ headers: { Event: 'Opening' }, moves: [], fens: [START], clocks: null, tc: null }, color);
    this.mode = 'explore';
    this.side = color; // whose problems to point out
    this.checked = new Map(); // moves the tree doesn't know -> what the engine says
    for (const m of movesOf(sans)) this._push(m);
    this._render();
  }

  _push(m) {
    const { state } = this.app;
    state.game.moves.push(m);
    state.game.fens.push(m.after);
    state.ply = state.game.moves.length;
  }

  _render() {
    this.app.renderAll();
  }

  /** Where we are: { sans, at (position number or null), node } */
  _here() {
    const { game, ply } = this.app.state;
    const sans = game.moves.slice(0, ply).map((m) => m.san);
    const path = this.tree.walk(sans);
    const at = path.length === sans.length + 1 ? path.at(-1) : null;
    return { sans, path, at, node: at == null ? null : this.tree.node(at), fen: game.fens[ply], turn: ply % 2 ? 'b' : 'w' };
  }

  userMove(mv) {
    const { state } = this.app;
    let m;
    try {
      m = new Chess(state.game.fens[state.ply]).move(mv);
    } catch {
      return;
    }
    if (this.mode === 'learn') return this._answer(m);
    if (state.game.moves[state.ply]?.lan === m.lan) state.ply++;
    else {
      state.game.moves.length = state.ply;
      state.game.fens.length = state.ply + 1;
      this._push(m);
    }
    this._render();
  }

  /** Ask the engine about a move that isn't in the tree. loss: against the best move before it. */
  async _judge(m, before) {
    const token = this.token;
    const opts = { depth: 14, multipv: 1, tag: 'opening', cancelled: () => token !== this.token };
    if (new Chess(m.after).isGameOver()) return { text: new Chess(m.after).isCheckmate() ? 'Checkmate.' : 'The game is over: a draw.', cp: null };
    const s = m.color === 'w' ? 1 : -1;
    const first = before ? { cp: s * before.cp, mate: null } : (await this.app.engine.analyse(m.before, opts)).lines[0];
    const line = (await this.app.engine.analyse(m.after, opts)).lines[0];
    if (token !== this.token || !line || !first) return null;
    const value = (l) => (l.mate ? Math.sign(l.mate) * 10000 - l.mate : l.cp);
    const mine = -value(line); // for the player of the move
    return { text: moveVerdict(m, line, value(first) - mine), cp: s * mine, loss: value(first) - mine };
  }

  // ---------------------------------------------------------------- learning

  learn(name, root, color, system) {
    const { courses } = this.data;
    let c = courses.find((x) => !x.set && x.root === root && x.color === color && !x.system === !system);
    if (!c) {
      c = { name, color, root, size: STEP, plies: LENGTH, ...(system && { system }) };
      if (!this._lines(c).length) return this.app.toast('Too few games in this one to learn from. Try Explore instead.');
      courses.push(c);
      this._sync();
    }
    this._startCourse(c);
  }

  /** A whole folder or a bundle. It starts with a line for every opening in it, and can go deeper later. */
  learnSet(set, color) {
    const { courses } = this.data;
    let c = courses.find((x) => x.set === set && x.color === color);
    if (!c) {
      c = { name: this._members(set).name, color, set, plies: SET.length };
      const { lines, cover } = this._set(c);
      if (!lines.length) return this.app.toast('Too few games in these to learn from.');
      c.size = Math.max(cover, Math.min(SET.start, lines.length));
      courses.push(c);
      this._sync();
    }
    this._startCourse(c);
  }

  _startCourse(c) {
    this.course = c;
    this.all = false;
    this.last = null;
    this.next();
  }

  _reviewAll() {
    this.all = true;
    this.last = null;
    this.next();
  }

  next() {
    const { cards, courses } = this.data;
    if (this.all) {
      const c = courses.find((x) => progress(this._lines(x), cards, x.color).due);
      if (c) this.course = c;
      else this.all = false;
      if (!c) return this._rest();
    }
    const { color } = this.course;
    const pick = pickNext(this._lines(this.course), cards, color, { last: this.last });
    if (!pick) return this._rest();
    this._begin(pick.line, pick.why);
  }

  /** Everything is known for now. */
  _rest() {
    this.app.show({ headers: { Event: 'Opening' }, moves: [], fens: [START], clocks: null, tc: null }, this.course.color);
    this.mode = 'learn';
    this.phase = 'rest';
    this.line = null;
    for (const m of movesOf(this._root(this.course))) this._push(m);
    this._render();
  }

  /** why: new (shown first, then asked), recall (straight after being shown), due, again, extra */
  _begin(line, why) {
    const { cards } = this.data;
    const { color, set } = this.course;
    this.app.show({ headers: { Event: 'Opening' }, moves: [], fens: [START], clocks: null, tc: null }, color);
    this.mode = 'learn';
    this.line = line;
    this.why = why;
    this.clean = true;
    this.result = null;
    // don't ask for moves over and over that every line shares
    const known = Object.entries(cards).filter(([k, c]) => c.level > 0 && k[0] === color && k !== cardKey(color, line.sans)).map(([k]) => k.slice(2).split(' '));
    // in a bundle there is no common start, but the first moves needn't be asked every time either
    const base = set?.startsWith('bundle:') ? line.sans.slice(0, 2) : this._root(this.course);
    const same = (l) => {
      const i = line.sans.findIndex((x, j) => x !== l[j]);
      return i < 0 ? line.sans.length : i;
    };
    let skip = known.some((l) => same(l) >= base.length) ? base.length : 0;
    if (why === 'new' || why === 'recall') for (const l of known) skip = Math.max(skip, same(l));
    this.skip = line.sans.length > skip ? skip : 0;
    this._advance();
  }

  async _advance() {
    const token = ++this.token;
    const { sans } = this.line;
    this.wrong = null;
    this.tries = 0;
    this.hinted = false;
    for (;;) {
      const i = this._game.moves.length;
      if (i >= sans.length) return this._done();
      const mine = (i % 2 ? 'b' : 'w') === this.course.color;
      if (mine && i >= this.skip) break;
      this.phase = 'wait';
      this._render();
      await sleep(i < this.skip ? 220 : 500);
      if (token !== this.token) return;
      this._push(new Chess(this._game.fens[i]).move(sans[i]));
    }
    this.phase = 'ask';
    this._render();
  }

  get _shown() {
    return this.why === 'new' || this.hinted;
  }

  async _answer(m) {
    if (this.phase !== 'ask') return;
    const i = this._game.moves.length;
    const want = this.line.sans[i];
    const token = ++this.token;
    if (m.san === want) {
      this._push(m);
      return this._advance();
    }
    const at = this._here();
    const known = at.at != null && this.tree.moves(at.at).find((x) => x.san === m.san);
    if (known && this.tree.known(known) && this.tree.loss(at.at, known, m.color) <= SOUND) {
      this.wrong = { move: m, alt: true, fixed: i < (this.line.root?.length || 0), text: `${m.san} is a good move too (${pct(known.share)} of games). ${this.line.root ? `This line, the ${this.line.name}, goes another way.` : 'This course goes another way.'}` };
      return this._render();
    }
    const before = this.clean;
    if (this.why !== 'new') this.clean = false;
    this.wrong = { move: m, text: '' };
    if (++this.tries >= 2) this.hinted = true;
    this._render();
    const v = await this._judge(m, at.node);
    if (token !== this.token || !v) return;
    // nothing wrong with the move, only with the memory: worth another go before it counts
    const fine = v.loss <= SOUND;
    if (fine && !this.hinted) this.clean = before;
    this.wrong = { move: m, text: v.text, fine };
    this._render();
  }

  hint() {
    if (this.phase !== 'ask') return;
    this.hinted = true;
    this.clean = false;
    this.wrong = null;
    this.app.state.ply = this._game.moves.length;
    this._render();
  }

  /** The player would rather play the move they just tried. */
  _prefer(san, sans = this._here().sans) {
    const color = sans.length % 2 ? 'b' : 'w';
    const c = new Chess();
    for (const s of sans) c.move(s);
    this.data.prefs[color][epd(c.fen())] = { line: sans.join(' '), san };
    this._sync();
  }

  _done() {
    if (this.why === 'new') {
      this.phase = 'shown';
      return this._render();
    }
    const { cards } = this.data;
    const { color } = this.course;
    const key = cardKey(color, this.line.sans);
    this.last = key;
    cards[key] = grade(cards[key], this.clean);
    delete cards[key].stale;
    this.result = cards[key];
    this._save();
    this.phase = 'done';
    this._render();
  }

  // ---------------------------------------------------------------- drawing

  /** For the evaluation bar; null while the player is being asked. */
  eval() {
    const { node, fen } = this._here();
    if (node) return evOf(node.cp);
    const v = this.checked?.get(fen);
    return v?.cp == null ? null : evOf(v.cp);
  }
  get showsEval() {
    return this.mode === 'explore' || this.phase === 'done';
  }

  boardOpts() {
    const { game, ply } = this.app.state;
    const last = game.moves[ply - 1];
    const opts = { arrows: [] };
    if (last) opts.lastMove = { from: last.from, to: last.to };
    const arrow = (san, color, opacity) => {
      const m = new Chess(game.fens[ply]).move(san);
      opts.arrows.push({ from: m.from, to: m.to, color, opacity });
    };
    if (this.mode === 'explore') {
      const { at, turn } = this._here();
      if (at != null) {
        const mine = this._recommended(at, turn);
        for (const m of this.tree.moves(at).filter((x) => x.share >= 0.05).slice(0, 4).reverse()) if (m !== mine) arrow(m.san, '#4a90d9', 0.3 + 0.5 * m.share);
        if (mine) arrow(mine.san, '#81b64c', 0.9);
      }
    } else if (this.phase === 'ask' && ply === game.moves.length) {
      if (this._shown) arrow(this.line.sans[ply], '#81b64c');
      if (this.wrong) opts.arrows.push({ from: this.wrong.move.from, to: this.wrong.move.to, color: this.wrong.alt || this.wrong.fine ? '#4a90d9' : '#ca3431' });
    }
    return opts;
  }

  _recommended(at, color) {
    const prefs = this._prefsByPosition(this.data.prefs[color]);
    return this.tree.recommend(at, color, prefs[at]);
  }

  renderPanel(el) {
    const html = this.mode === 'explore' ? this._exploreHtml() : this._learnHtml();
    if (el.dataset.html === html && el.querySelector('[data-act]')) return;
    el.innerHTML = html;
    el.dataset.html = html;
    this.watchSections(el);
    el.querySelectorAll('[data-go]').forEach((b) => b.addEventListener('click', () => this.explore(b.dataset.go.split(' '), this.mode === 'learn' ? this.course.color : this.side)));
    const here = this._here();
    const acts = {
      list: () => this.open(),
      'learn-w': () => this._learnHere('w'),
      'learn-b': () => this._learnHere('b'),
      bot: () => this.app.openSetup(),
      hint: () => this.hint(),
      next: () => this.next(),
      recall: () => this._begin(this.line, 'recall'),
      again: () => this._begin(this.line, this.phase === 'shown' ? 'new' : 'extra'),
      look: () => this.explore(here.sans, this.course.color),
      more: () => {
        this.course.size += this.course.set ? SET.step : STEP;
        this._sync();
        this.next();
      },
      extra: () => {
        const lines = this._lines(this.course);
        const others = lines.filter((l) => l !== this.line);
        const from = others.length ? others : lines;
        this._begin(from[Math.floor(Math.random() * from.length)], 'extra');
      },
      prefer: () => {
        this._prefer(this.wrong.move.san);
        this.app.toast(`From now on this course plays ${this.wrong.move.san} here.`);
        this.next();
      },
    };
    el.querySelectorAll('[data-act]').forEach((b) => b.addEventListener('click', acts[b.dataset.act]));
    el.querySelectorAll('[data-san]').forEach((b) =>
      b.addEventListener('click', () => {
        const m = new Chess(here.fen).move(b.dataset.san);
        this.userMove({ from: m.from, to: m.to, promotion: m.promotion });
      })
    );
    el.querySelectorAll('[data-setline]').forEach((b) =>
      b.addEventListener('click', () => {
        const line = this._lines(this.course)[+b.dataset.setline];
        const card = this.data.cards[cardKey(this.course.color, line.sans)];
        this._begin(line, !card ? 'new' : card.due <= Date.now() ? 'due' : 'extra');
      })
    );
    el.querySelectorAll('[data-star]').forEach((b) =>
      b.addEventListener('click', () => {
        this._prefer(b.dataset.star, here.sans);
        this.app.toast(`${b.dataset.star} is now your move here, in every course that comes through this position.`);
        this._render();
      })
    );
  }

  /** Name and code. A name reached earlier in the game still applies. */
  _nameAt(ply) {
    return openingName(this.app.state.book, this._game.fens.slice(0, ply + 1)) || '';
  }

  _learnHere(color) {
    const { sans } = this._here();
    const name = this._nameAt(sans.length).replace(/ \([A-E]\d\d\)$/, '') || 'From the first move';
    // the same name can stand for several positions, so say which when it isn't the usual one
    const usual = this.names.find((o) => o.name === name)?.sans.join(' ');
    this.learn(usual === sans.join(' ') || !sans.length ? name : `${name} (${lineText(sans.slice(-1)).replace(/^1\. /, '')} line)`, sans.join(' '), color);
  }

  /**
   * What a move is for: what it means in this opening if the guide says so, otherwise what can be read off the board.
   * names: the openings to look under, the most specific first. pov: the reader's side.
   */
  _why(m, prev, names, pov) {
    for (const n of names) {
      const why = guideFor(n)?.moves[m.color]?.[bare(m.san)];
      if (why && reasonHolds(m, why)) return why;
    }
    return moveIdeaText(m.before, m, prev, pov);
  }

  /** What the other side would do if the side to move did nothing, when that would really hurt. */
  _threat(fen) {
    this.threats ||= new Map();
    if (this.threats.has(fen)) return this.threats.get(fen);
    this.threats.set(fen, '');
    const pass = nullMove(fen);
    if (!pass || pass.isGameOver()) return '';
    const them = pass.turn();
    this.app.engine.analyse(pass.fen(), { depth: 12, multipv: 1, tag: 'opening', cancelled: () => !this.on || this._here().fen !== fen }).then((res) => {
      const line = res.lines[0];
      if (!line) return this.threats.delete(fen);
      const first = pvMoves(pass.fen(), line.pv)[0];
      const out = settledOutcome(pass.fen(), line.pv, them);
      if (line.mate > 0) this.threats.set(fen, `If you did nothing, ${first.san} would lead to mate in ${line.mate}.`);
      else if (out.settled && out.delta >= 1) this.threats.set(fen, `If you did nothing, ${first.san} would win ${materialPhrase(out.gained, out.lost, out.delta) || 'material'}.`);
      if (this.threats.get(fen) && this.on && this._here().fen === fen) this._render();
    });
    return '';
  }

  /** A section that remembers whether it was left open. */
  _section(id, title, html, open = false) {
    this.sections ||= { about: true };
    return html ? `<details class="op-info" data-section="${id}"${this.sections[id] ?? open ? ' open' : ''}><summary>${title}</summary>${html}</details>` : '';
  }

  /** The opening in words, then plans, then problems. sans: the position it is about; color: the reader's side. */
  _infoHtml(name, { sans = [], fen, color, course } = {}) {
    name = name.replace(CODE, '');
    const info = infoFor(name);
    const g = guideFor(name);
    const list = (items) => (items.length ? `<ul>${items.map((x) => `<li>${x}</li>`).join('')}</ul>` : '');
    const both = color === 'b' ? ['b', 'w'] : ['w', 'b'];
    let html = '';
    if (info) html += this._section('about', 'What it is about', `<p>${esc(info.idea)}</p><p><b>White wants to</b> ${esc(info.w)}.</p><p><b>Black wants to</b> ${esc(info.b)}.</p>`);

    // the middlegame: from the guide, then from the board
    let next = '';
    if (g)
      for (const c of both)
        next += `<h4>${colorName(c)}</h4><p>${esc(g.next[c])}</p>${list(g.breaks[c].map(([mv, does, how]) => `<b>${c === 'b' ? '…' : ''}${esc(mv)}</b> ${esc(does)}. <span class="muted">Getting it in: ${esc(how)}.</span>`))}`;
    if (fen && sans.length >= 6) {
      const rows = both.map((c) => [c, pawnBreaks(fen, c)]).filter(([, l]) => l.length);
      const facing = tension(fen, 'w');
      if (rows.length || facing.length)
        next += `<h4>Pawn breaks in this position</h4>${list([...rows.flatMap(([c, l]) => l.map((b) => `<b>${colorName(c)}:</b> ${esc(breakText(b))}`)), ...(facing.length ? [`Already facing each other: ${esc(facing.map((x) => x.join(' and ')).join(', '))}. Taking, pushing past or waiting each changes the game, so choose with a plan in mind.`] : [])])}`;
    }
    html += this._section('next', 'After the opening: plans and pawn breaks', next);

    // what goes wrong: from the guide, the board and the games
    let bad = '';
    if (g) bad += `<h4>Problems with this opening${info ? ` for ${colorName(info.side)}` : ''}</h4>${list(g.weak.map(esc))}<h4>Look out for</h4>${list(g.watch.map(esc))}`;
    if (fen && sans.length >= 8) {
      const weak = both.map((c) => [c, facts(fen).filter((f) => f.owner === c && !f.good && f.type !== 'undeveloped').sort((a, b) => b.weight - a.weight).slice(0, 3)]).filter(([, l]) => l.length);
      if (weak.length) bad += `<h4>Weak points in this position</h4>${list(weak.map(([c, l]) => `<b>${colorName(c)}:</b> ${esc(l.map((f) => f.text).join('; '))}`))}`;
    }
    if (color) {
      const c = course || { root: sans.join(' '), color };
      const t = this._trouble(c);
      const go = (x) => `<button class="mlink" data-go="${esc([...x.sans, x.san].join(' '))}" title="Look at this on the board">${esc(formatLine(START, movesOf([...x.sans, x.san])).split(' ').slice(-6).join(' '))}</button>`;
      const cost = (x) => (x.loss > 900 ? 'loses outright' : `costs ${(x.loss / 100).toFixed(1)} pawns`);
      if (t.mine.length) bad += `<h4>Common mistakes as ${colorName(color)}</h4>${list(t.mine.map((x) => `${go(x)} is played in ${pct(x.share)} of games here and ${cost(x)}. Better is ${esc(x.better)}.`))}`;
      if (t.theirs.length) bad += `<h4>Mistakes to punish</h4>${list(t.theirs.map((x) => `${go(x)}, played in ${pct(x.share)} of games here, ${cost(x)}. Answer with ${esc(x.better)}.`))}`;
      if (t.hard.length) bad += `<h4>Hardest replies for you</h4>${list(t.hard.map((x) => `${go(x)}: ${colorName(color)} scores ${Math.round(x.score)}%.`))}`;
    }
    return html + this._section('weak', 'Weak points and what to look out for', bad);
  }

  _trouble(c) {
    const lines = this._lines(c, 40);
    this.troubles ||= new Map(); // by the list of lines, which _lines keeps
    const key = [c.root, c.color, c.plies, c.system, JSON.stringify(this.data.prefs[c.color])].join('|');
    if (!this.troubles.has(key)) this.troubles.set(key, trouble(this.tree, lines, c.root ? c.root.split(' ') : [], c.color));
    return this.troubles.get(key);
  }

  /** What the last move does, and how good it is. */
  _lastMoveHtml(here) {
    const { game, ply } = this.app.state;
    const m = game.moves[ply - 1];
    if (!m) return '<p>The starting position. Move a piece, or pick a move below.</p>';
    const idea = this._why(m, game.moves[ply - 2], [this._nameAt(ply), this._nameAt(ply - 1)]);
    const label = formatLine(m.before, [m]);
    let html = `<p><b>${esc(label)}</b>${idea ? ` ${esc(idea)}.` : ''}</p>`;
    const from = here.path[ply - 1];
    const move = here.at != null && this.tree.moves(from).find((x) => x.san === m.san);
    if (move) {
      const loss = this.tree.loss(from, move, m.color);
      if (loss > 60 && Math.abs(here.node.cp) < 9000) {
        const best = this.tree.recommend(from, m.color);
        html += `<p class="threat">${loss > 130 ? 'A mistake' : 'Weaker'}: Stockfish puts it ${(loss / 100).toFixed(1)} pawns behind the best move${best && best.san !== m.san ? `; ${esc(best.san)} is sounder` : ''}.</p>`;
      }
    } else {
      const v = this.checked.get(here.fen);
      if (v) html += `<p class="${v.loss > 60 ? 'threat' : 'tip'}">${esc(v.text)}</p>`;
      else {
        html += '<p><span class="spinner"></span> Not in the database. Asking the engine…</p>';
        if (v === undefined) {
          this.checked.set(here.fen, null); // asked
          this._judge(m, from == null ? null : this.tree.node(from)).then((r) => {
            if (this.mode !== 'explore') return;
            if (r) this.checked.set(here.fen, r);
            else this.checked.delete(here.fen);
            if (r && this._here().fen === here.fen) this._render();
          });
        }
      }
    }
    return html;
  }

  /** The moves played in a position of the tree. now: the opening's name; stars: let the player choose what courses teach. */
  _table(at, fen, now, stars = true) {
    const turn = fen.split(' ')[1];
    const mine = this._recommended(at, turn);
    const moves = this.tree.moves(at);
    const shown = moves.slice(0, 12);
    if (mine && !shown.includes(mine)) shown.push(mine);
    const base = now.replace(CODE, '');
    const rows = shown
      .map((m) => {
        const k = this.tree.node(m.to);
        const b = this.app.state.book[epd(new Chess(fen).move(m.san).after)];
        const called = b?.[2] && b[1] !== base ? b[1].replace(`${base}: `, '').replace(`${base}, `, '') : '';
        const loss = this.tree.loss(at, m, turn);
        const flag = loss > 130 ? '<span class="op-flag bad">mistake</span>' : loss > 60 ? '<span class="op-flag">weaker</span>' : '';
        const res = k.n >= FEW ? `<span class="wdl" title="White wins ${k.w}%, draw ${k.d}%, Black wins ${100 - k.w - k.d}%"><i class="w" style="width:${k.w}%"></i><i class="d" style="width:${k.d}%"></i><i class="b" style="width:${100 - k.w - k.d}%"></i></span>` : '<span class="muted small">few games</span>';
        const star = stars ? `<td><button class="op-star${m === mine ? ' on' : ''}" data-star="${esc(m.san)}" title="${m === mine ? 'The move courses teach here' : 'Teach me this move instead'}" aria-label="Teach ${esc(m.san)} here" aria-pressed="${m === mine}">${m === mine ? '★' : '☆'}</button></td>` : '';
        return `<tr><td><button class="mlink" data-san="${esc(m.san)}">${esc(m.san)}</button></td><td class="num">${pct(m.share)}</td><td class="op-res">${res}</td><td class="num">${formatEval(evOf(k.cp))}</td><td>${flag}${esc(called)}</td>${star}</tr>`;
      })
      .join('');
    return rows && `<table class="op-moves"><thead><tr><th>Move</th><th>Played</th><th>White · draw · Black</th><th>Eval</th><th></th>${stars ? '<th></th>' : ''}</tr></thead><tbody>${rows}</tbody></table>`;
  }

  _about(name, node) {
    return `<div class="coach-head"><b>${esc(name)}</b>${node ? `<span class="muted small">${node.n >= FEW ? `${node.n.toLocaleString()} games · ` : ''}${inWords(node.cp)}</span>` : ''}</div>`;
  }

  /** For the explore board: what is played after these moves, and what the opening is about. fens: one more than sans. */
  bookHtml(sans, fens) {
    const path = this.tree.walk(sans);
    const at = path.length === sans.length + 1 ? path.at(-1) : null;
    const name = openingName(this.app.state.book, fens) || '';
    const list = at == null ? '' : this._table(at, fens.at(-1), name, false);
    const info = name ? this._infoHtml(name, { sans, fen: fens.at(-1) }) : '';
    if (!list && !info) return '';
    return this._about(name || (sans.length ? 'Opening moves' : 'First moves'), at != null && sans.length ? this.tree.node(at) : null) + (list || '<p class="muted small">No more games in the database from here.</p>') + info;
  }

  /** Remember which sections the reader has open. */
  watchSections(el) {
    el.querySelectorAll('[data-section]').forEach((d) => d.addEventListener('toggle', () => (this.sections[d.dataset.section] = d.open)));
  }

  _exploreHtml() {
    const here = this._here();
    const { at, node } = here;
    const name = this._nameAt(here.sans.length);
    const table = at == null ? '' : this._table(at, here.fen, name);
    const list = at == null ? '' : table ? `${table}<p class="muted small">★ marks the move courses teach here: the most played one that is also sound. Press ☆ to choose another.</p>` : '<p class="muted">The database ends here. From now on it is up to you.</p>';
    const learnable = at != null && !new Chess(here.fen).isGameOver();
    return `${this._about(name || 'Openings', here.sans.length ? node : null)}
      <div class="bubble" aria-live="polite">${this._lastMoveHtml(here)}${list}${this._infoHtml(name, { sans: here.sans, fen: here.fen, color: at == null ? null : this.side })}</div>
      <div class="coach-btns">${learnable ? btn('learn-w', 'Learn as White', 'primary') + btn('learn-b', 'Learn as Black', 'primary') : ''}${btn('bot', 'Play it against the bot')}${btn('list', 'All openings')}</div>`;
  }

  /** Every opening in a set with how far the player is; press one to train it now. */
  _setHtml(course, lines) {
    const byName = new Map();
    lines.forEach((l, i) => byName.set(l.name, [...(byName.get(l.name) || []), i]));
    const learned = (i) => this.data.cards[cardKey(course.color, lines[i].sans)]?.level > 0;
    const about = course.set.startsWith('bundle:') ? `<p>${esc(this._members(course.set)?.about)}</p>` : '';
    return `${about}<div class="set-list">${[...byName].map(([name, list]) => {
      const done = list.filter(learned).length;
      const next = list.find((i) => !learned(i)) ?? list[0];
      const short = name.startsWith(`${course.name}: `) ? name.slice(course.name.length + 2) : name;
      return `<button class="${done === list.length ? 'done' : ''}" data-setline="${next}" title="Train this one now"><span>${done === list.length ? '✓' : done ? '◐' : '○'}</span>${esc(short)}${list.length > 1 ? ` <span class="muted small">${done} of ${list.length}</span>` : ''}</button>`;
    }).join('')}</div>`;
  }

  _learnHtml() {
    const { course, phase } = this;
    const { game, ply } = this.app.state;
    const lines = this._lines(course);
    const p = progress(lines, this.data.cards, course.color);
    const more = this._lines(course, course.set ? SET.most : MOST).length - lines.length;
    const step = course.set ? SET.step : STEP;
    // in a set, what is said is about the opening of this line
    const topic = this.line?.name || course.name;
    const about = course.set ? this.line && { root: this.line.root.join(' '), color: course.color, plies: course.plies } : course;
    const members = course.set ? this._section('set', `Openings in this set`, this._setHtml(course, lines)) : '';
    const head = `<div class="coach-head"><b>${esc(titleOf(course))}</b><span class="muted small">as ${colorName(course.color)} · ${p.learned} of ${p.total} lines learned${p.due ? ` · ${p.due} due` : ''}</span></div>`;
    const wrap = (body, buttons) => `${head}<div class="bubble" aria-live="polite">${body}</div><div class="coach-btns">${buttons}${btn('list', 'All openings')}</div>`;
    if (phase === 'rest')
      return wrap(
        `<p class="over">That’s all for now</p><p>${p.learned === p.total ? 'You know every line in this course.' : ''} The next review is ${when(p.next)}. Coming back then, just as a line starts to fade, is what makes it stick.</p>${members}${this._infoHtml(course.name, course.set ? {} : { sans: this._root(course), color: course.color, course })}`,
        (more ? btn('more', `Add ${Math.min(more, step)} ${course.set ? 'deeper' : 'more'} lines`, 'primary') : '') + btn('extra', 'Practise anyway') + btn('look', 'Explore')
      );
    const total = this.line.sans.length;
    if (phase === 'done' || phase === 'shown') {
      const here = this._here();
      const node = this.tree.node(this.tree.walk(this.line.sans).at(-1));
      const score = scoreOf(node, course.color);
      const plan = planFor(game.fens[total], course.color, 2);
      const sum = `<p>${esc(lineText(this.line.sans))}</p><p class="muted small">${esc(this._nameAt(total))}${this._nameAt(total) ? '. ' : ''}The position is ${inWords(node.cp)} (${formatEval(evOf(node.cp))})${score == null ? '' : `, and ${colorName(course.color)} scores ${Math.round(score)}% from here`}.</p>${plan.length ? `<p class="tip"><b>What next:</b> ${esc(plan.join('; '))}.</p>` : ''}`;
      const names = [this._nameAt(total), topic];
      const own = game.moves.slice(0, total).map((m, i) => [m, i]).filter(([m]) => m.color === course.color);
      const story = `<ul>${own.map(([m, i]) => [m, this._why(m, game.moves[i - 1], [this._nameAt(i + 1), ...names], course.color)]).filter(([, w]) => w).map(([m, w]) => `<li><b>${esc(formatLine(m.before, [m]))}</b> ${esc(w)}.</li>`).join('')}</ul>`;
      const extra = this._section('story', 'Why these moves', story) + members + this._infoHtml(this._nameAt(total) || topic, { sans: this.line.sans, fen: game.fens[total], color: course.color, course: about });
      if (phase === 'shown') return wrap(`<p class="over">Now from memory</p>${sum}${extra}`, btn('recall', 'Try it', 'primary') + btn('again', 'Show me again') + (here ? btn('look', 'Explore') : ''));
      const r = this.result;
      return wrap(
        `<p class="over">${this.clean ? 'Correct!' : 'Not quite there yet'}</p><p>${this.clean ? `This line comes back ${when(r.due)}.` : 'It will come round again in a moment.'}</p>${sum}${extra}`,
        btn('next', this.clean ? 'Next line' : 'Go on', 'primary') + btn('again', 'Do it again') + btn('look', 'Explore') + btn('bot', 'Play on against the bot')
      );
    }
    if (ply < game.moves.length) return wrap('<p>Looking back. Press → to return to the line.</p>', '');
    const i = game.moves.length;
    const last = game.moves[i - 1];
    let body = this.line.root ? `<p class="set-line">This line: <b>${esc(this.line.name)}</b></p>` : '';
    if (this.why === 'recall' && i <= this.skip + 1) body += '<p class="muted small">The same line, now without the arrows.</p>';
    if (last && last.color !== course.color) {
      const from = this.tree.walk(this.line.sans.slice(0, i - 1)).at(-1);
      const m = this.tree.moves(from).find((x) => x.san === last.san);
      const name = this._nameAt(i).replace(/ \(.*/, '');
      const theirs = this._why(last, game.moves[i - 2], [name, topic], course.color);
      const isNew = name && name !== this._nameAt(i - 1).replace(/ \(.*/, '');
      body += `<p>${colorName(last.color)} plays <b>${esc(last.san)}</b>${m ? ` (${pct(m.share)} of games)` : ''}${isNew ? `: the ${esc(name)}` : ''}.${theirs ? ` It ${esc(theirs)}.` : ''}</p>`;
    }
    if (phase === 'ask') {
      const want = new Chess(game.fens[i]).move(this.line.sans[i]);
      if (this._shown) {
        const idea = this._why(want, last, [this._nameAt(i), topic, this._nameAt(this.line.sans.length)], course.color);
        const threat = this._threat(game.fens[i]);
        body += `<p><b>The situation:</b> ${esc(goalNow(game.fens[i], want, last))}${threat ? ` ${esc(threat)}` : ''}</p>
          <p class="tip"><b>${this.why === 'new' ? 'Play' : 'The move is'} ${esc(want.san)}.</b>${idea ? ` It ${esc(idea)}.` : ''}</p>`;
      } else body += `<p><b>What is your move?</b></p><p class="muted">${esc(goalNow(game.fens[i], null, last))}</p>`;
      if (this.wrong)
        body += `<p class="${this.wrong.alt || this.wrong.fine ? 'tip' : 'threat'}">${this.wrong.text ? esc(this.wrong.text) : `<b>Not ${esc(this.wrong.move.san)}.</b> <span class="spinner"></span>`}${this.wrong.alt && !this.wrong.fixed ? ` ${btn('prefer', `Learn ${esc(this.wrong.move.san)} instead`, 'small')}` : this.wrong.text ? ' Try again.' : ''}</p>`; // a move that makes the opening what it is can't be swapped
    }
    const label = { new: 'New line', recall: 'From memory', due: 'Review', again: 'Once more', extra: 'Practice' }[this.why];
    body += `<p class="muted small">${label} · move ${Math.floor(i / 2) + 1} of ${Math.ceil(total / 2)}</p>`;
    return wrap(body, this._shown || phase !== 'ask' ? '' : btn('hint', 'Show the move'));
  }
}
