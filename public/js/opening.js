// What counts as opening theory: a position named in the lichess database, or the
// same set-up reached against a reply the database doesn't list.
export const START_EPD = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -';
export const epd = (fen) => fen.split(' ').slice(0, 4).join(' ');

const SETUP_PLIES = 16; // past move 8, only listed positions count
const SPARE = 2; // how many further developments the listed set-up may have

const HOME = squares(START_EPD);

/** "Pd4"-style tokens (with square numbers) for every piece on the board. */
function squares(fen) {
  const out = new Set();
  let sq = 0;
  for (const ch of fen.split(' ')[0]) {
    if (ch === '/') continue;
    if (ch >= '1' && ch <= '8') sq += +ch;
    else out.add(ch + sq++);
  }
  return out;
}

/** The pieces one side has moved, and where they are now, whatever the other side has done. */
function developed(fen, color) {
  const own = color === 'w' ? /^[A-Z]/ : /^[a-z]/;
  return [...squares(fen)].filter((t) => own.test(t) && !HOME.has(t));
}

const cache = new WeakMap(); // book -> { w, b }: the distinct set-ups seen in it
function setupsOf(book) {
  let setups = cache.get(book);
  if (!setups) {
    const seen = { w: new Map(), b: new Map() };
    for (const k of Object.keys(book)) {
      const color = k.split(' ')[1] === 'w' ? 'b' : 'w'; // the side that just moved
      const list = developed(k, color);
      seen[color].set(list.join(), new Set(list));
    }
    setups = { w: [...seen.w.values()], b: [...seen.b.values()] };
    cache.set(book, setups);
  }
  return setups;
}

/** 'listed', 'setup' or null for the position reached after ply i. */
function kind(book, fen, i) {
  if (book[epd(fen)]) return 'listed';
  const mover = fen.split(' ')[1] === 'w' ? 'b' : 'w';
  if (i > SETUP_PLIES) return null;
  const mine = developed(fen, mover);
  const known = setupsOf(book)[mover].some((set) => set.size <= mine.length + SPARE && mine.every((t) => set.has(t)));
  return known ? 'setup' : null;
}

/** How far into the game (in plies) theory lasts. */
export function bookLength(book, fens) {
  if (!fens.length || epd(fens[0]) !== START_EPD) return 0;
  let i = 1;
  while (i < fens.length && kind(book, fens[i], i)) i++;
  return i - 1;
}

/**
 * Book info for the move into fens[k], if every move from the start was theory.
 * bySetup: the position itself isn't listed, so the engine has to agree the move is sound.
 */
export function bookAt(book, fens, k) {
  if (k < 1 || bookLength(book, fens.slice(0, k + 1)) < k) return null;
  const bySetup = !book[epd(fens[k])];
  let last = null;
  // name = deepest *named* position so far
  for (let i = k; i >= 1; i--) {
    const b = book[epd(fens[i])];
    if (!b) continue;
    last ||= b;
    if (b[2]) return { eco: b[0], name: b[1], bySetup };
  }
  return last && { eco: last[0], name: last[1], bySetup };
}

/** Deepest named position in the game's theory, or null. */
export function openingName(book, fens) {
  for (let i = bookLength(book, fens); i >= 1; i--) {
    const b = book[epd(fens[i])];
    if (b?.[2]) return `${b[1]} (${b[0]})`;
  }
  return null;
}
