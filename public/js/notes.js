// A player's own notes on a game, and PGN in and out so they work in other chess programs too.
//
// game.notes: { [ply]: { text, nag, squares, arrows, lines } }, ply 0 being the starting position.
//   nag: '!', '?', '!!', '??', '!?' or '?!', about the move into that position
//   squares / arrows: { e4: 'green' } / { e2e4: 'red' }
//   lines: [{ moves: ['g1f3', ...], text }], side lines starting from that position
import { Chess, pvMoves } from './chessutil.js';

export const NAGS = ['!!', '!', '!?', '?!', '?', '??'];
const NAG_CODE = { '!': 1, '?': 2, '!!': 3, '??': 4, '!?': 5, '?!': 6 };
const NAG_SIGN = Object.fromEntries(Object.entries(NAG_CODE).map(([k, v]) => [v, k]));
const COLOR = { red: 'R', green: 'G', blue: 'B', yellow: 'Y' };
const COLOR_NAME = Object.fromEntries(Object.entries(COLOR).map(([k, v]) => [v, k]));

export const isEmptyNote = (n) => !n || !(n.text || n.nag || n.lines?.length || Object.keys(n.squares || {}).length || Object.keys(n.arrows || {}).length);
export const countNotes = (notes) => Object.values(notes || {}).filter((n) => !isEmptyNote(n)).length;

// ---------------------------------------------------------------- writing

function clockTag(t) {
  const s = (t % 60).toFixed(1).padStart(4, '0');
  return `[%clk ${Math.floor(t / 3600)}:${String(Math.floor((t % 3600) / 60)).padStart(2, '0')}:${s}]`;
}

const cleanText = (s) => s.trim().replaceAll('{', '(').replaceAll('}', ')');

/** Moves with numbers; `num` and `turn` describe the first one. */
function numbered(sans, num, turn) {
  return sans.map((san, i) => {
    const black = (turn === 'b') !== (i % 2 === 1);
    const n = num + Math.floor((i + (turn === 'b' ? 1 : 0)) / 2);
    return black ? (i === 0 ? `${n}... ${san}` : san) : `${n}. ${san}`;
  }).join(' ');
}

/** The game as PGN with clock times, notes, drawings and side lines. */
export function toPgn({ headers = {}, moves, fens, clocks, notes = {} }) {
  const all = { Event: '?', Site: '?', Date: '????.??.??', Round: '?', White: '?', Black: '?', Result: '*', ...headers };
  if (fens[0] !== new Chess().fen()) Object.assign(all, { SetUp: '1', FEN: fens[0] });
  const out = Object.entries(all).map(([k, v]) => `[${k} "${String(v).replace(/["\\]/g, "'")}"]`);
  const body = [];
  const comment = (ply) => {
    const n = notes[ply] || {};
    const tag = (name, map) => (Object.keys(map || {}).length ? `[%${name} ${Object.entries(map).map(([k, c]) => COLOR[c] + k).join(',')}]` : '');
    // a side line replaces the next move of the game; after the last move there is none, so it goes in the comment
    const tail = ply === moves.length ? (n.lines || []).map((l) => `[%line ${l.moves.join(' ')}]`) : [];
    const parts = [clocks?.[ply - 1] != null && ply ? clockTag(clocks[ply - 1]) : '', tag('csl', n.squares), tag('cal', n.arrows), ...tail, cleanText(n.text || '')].filter(Boolean);
    if (parts.length) body.push(`{ ${parts.join(' ')} }`);
    return parts.length > 0;
  };
  let restart = true; // write the move number even for Black
  comment(0);
  moves.forEach((m, i) => {
    const [, turn, , , , num] = fens[i].split(' ');
    body.push(turn === 'w' ? `${num}. ${m.san}` : restart ? `${num}... ${m.san}` : m.san);
    const nag = notes[i + 1]?.nag;
    if (nag) body.push(`$${NAG_CODE[nag]}`);
    restart = comment(i + 1);
    for (const l of notes[i]?.lines || []) {
      const sans = pvMoves(fens[i], l.moves).map((x) => x.san);
      if (!sans.length) continue;
      body.push(`(${numbered(sans, +num, turn)}${l.text ? ` { ${cleanText(l.text)} }` : ''})`);
      restart = true;
    }
  });
  body.push(all.Result);
  return `${out.join('\n')}\n\n${body.join(' ')}\n`;
}

// ---------------------------------------------------------------- reading

/** Split a comment into its text and the drawings and lines in its [%...] tags. */
function readComment(raw) {
  const found = { squares: {}, arrows: {}, lines: [] };
  const text = raw
    .replace(/\[%(\w+)\s*([^\]]*)\]/g, (_, name, value) => {
      if (name === 'csl' || name === 'cal')
        for (const x of value.split(',').map((v) => v.trim())) {
          const color = COLOR_NAME[x[0]];
          if (color && /^[a-h][1-8]([a-h][1-8])?$/.test(x.slice(1))) found[name === 'csl' ? 'squares' : 'arrows'][x.slice(1)] = color;
        }
      if (name === 'line') found.lines.push({ moves: value.split(/\s+/).filter(Boolean) });
      return '';
    })
    .replace(/[ \t]+/g, ' ')
    .trim();
  return { text, ...found };
}

/** The notes in a PGN whose main line is `moves`. Side lines inside side lines are left out. */
export function parseNotes(pgn, moves) {
  const notes = {};
  const at = (ply) => (notes[ply] ||= {});
  const text = pgn.replace(/^\s*(\[\s*\w+\s+"(?:[^"\\]|\\.)*"\s*\]\s*)+/, '');
  const tokens = text.match(/\{[^}]*\}|;[^\n]*|\(|\)|\$\d+|[^\s(){};$]+/g) || [];
  let ply = 0;
  let depth = 0;
  let line = null; // the side line being read: { base, chess, moves, text }
  const join = (a, b) => [a, b].filter(Boolean).join(' ');
  for (const t of tokens) {
    if (t === '(') {
      depth++;
      if (depth === 1 && ply > 0 && moves[ply - 1]) line = { base: ply - 1, chess: new Chess(moves[ply - 1].before), moves: [], text: '' };
    } else if (t === ')') {
      if (depth === 1 && line?.moves.length) (at(line.base).lines ||= []).push({ moves: line.moves, ...(line.text ? { text: line.text } : {}) });
      if (depth === 1) line = null;
      depth = Math.max(0, depth - 1);
    } else if (t[0] === '{' || t[0] === ';') {
      if (depth > 1) continue;
      const c = readComment(t[0] === '{' ? t.slice(1, -1) : t.slice(1));
      if (depth === 1) {
        if (line) line.text = join(line.text, c.text);
        continue;
      }
      const n = at(ply);
      n.text = join(n.text, c.text);
      n.squares = { ...n.squares, ...c.squares };
      n.arrows = { ...n.arrows, ...c.arrows };
      if (c.lines.length) n.lines = [...(n.lines || []), ...c.lines];
    } else if (t[0] === '$') {
      if (!depth && NAG_SIGN[t.slice(1)]) at(ply).nag = NAG_SIGN[t.slice(1)];
    } else {
      const san = t.replace(/^\d+\.*/, '').replace(/^\.+/, '');
      if (!san || /^(1-0|0-1|1\/2-1\/2|\*)$/.test(t) || !/^[a-hKQRBNO0]/.test(san)) continue;
      const nag = san.match(/[!?]+$/)?.[0];
      if (!depth) {
        ply++;
        if (NAGS.includes(nag)) at(ply).nag = nag;
      } else if (depth === 1 && line && !line.broken) {
        try {
          line.moves.push(line.chess.move(san.replace(/[!?]+$/, '')).lan);
        } catch {
          line.broken = true; // keep what could be read
        }
      }
    }
  }
  for (const k of Object.keys(notes)) if (isEmptyNote(notes[k]) || k > moves.length) delete notes[k];
  return notes;
}
