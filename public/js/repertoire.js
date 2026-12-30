// The opening tree (moves people really play, with results and evaluations), and what to learn from it:
// one good answer for you against each reply you are likely to meet, reviewed at growing intervals.

export const SOUND = 35; // centipawns a move may cost and still be recommended
export const CLUB = 300; // with fewer club games than this in a position, strong players' games count as well
export const FEW = 30; // games below which a result says nothing
const DAY = 864e5;
export const INTERVALS = [0, 1, 3, 7, 16, 35, 90]; // days until the next review, by how often a line was known

export class Tree {
  constructor(data) {
    this.meta = { source: data.source, rating: data.rating, games: data.games, strong: data.strong || 0, depth: data.depth };
    this.raw = data.positions;
    // an older saved copy, from before strong players were counted apart
    if (this.raw[0].length === 6) this.raw = this.raw.map(([cp, n, w, d, best, moves]) => [cp, n, 0, w, d, best, moves.replace(/(\S+ \d+ \d+)/g, '$1 0')]);
    this.kids = [];
  }

  /** { i, cp (for White), n (games), club, strong, w, d, best } */
  node(i) {
    const [cp, club, strong, w, d, best] = this.raw[i];
    return { i, cp, n: club + strong, club, strong, w, d, best };
  }

  /** Known moves in a position, most played first: [{ san, to, n, strong, share }].
   * n: games with this move. strong: those between strong players. share: how often club players choose it. */
  moves(i) {
    if (!this.kids[i]) {
      const t = this.raw[i][6] ? this.raw[i][6].split(' ') : [];
      const list = [];
      for (let k = 0; k < t.length; k += 4) list.push({ san: t[k], to: +t[k + 1], club: +t[k + 2], n: +t[k + 2] + +t[k + 3], strong: +t[k + 3] });
      // deep in theory there are too few club games to go by, so there everybody counts
      const { club, n } = this.node(i); // moves too rare to be listed count too
      for (const m of list) m.share = Math.min(1, club >= CLUB ? m.club / club : m.n / Math.max(1, n));
      list.sort((a, b) => b.share - a.share || b.n - a.n);
      this.kids[i] = list;
    }
    return this.kids[i];
  }

  /** The position numbers along a line, stopping where the tree does. */
  walk(sans) {
    const out = [0];
    for (const san of sans) {
      const m = this.moves(out.at(-1)).find((x) => x.san === san);
      if (!m) break;
      out.push(m.to);
    }
    return out;
  }

  /** Enough games to go by? The position after it counts, as other move orders may lead there. */
  known(m) {
    return m.n >= 3 && this.node(m.to).n >= FEW;
  }

  /** What a move costs the side playing it, in centipawns, against the best on offer. */
  loss(i, move, color) {
    const s = color === 'w' ? 1 : -1;
    const best = Math.max(s * this.raw[i][0], ...this.moves(i).map((m) => s * this.raw[m.to][0]));
    return Math.max(0, best - s * this.raw[move.to][0]);
  }

  /** The move strong players choose most, if it is also sound. prefer: a move (san) the player chose instead. */
  recommend(i, color, prefer) {
    const list = this.moves(i);
    const own = prefer && list.find((m) => m.san === prefer);
    if (own) return own;
    const sound = list.filter((m) => this.known(m) && this.loss(i, m, color) <= SOUND);
    const pick = [...sound].sort((a, b) => b.strong - a.strong || b.n - a.n)[0] || [...list].sort((a, b) => this.loss(i, a, color) - this.loss(i, b, color))[0];
    return pick && this.loss(i, pick, color) <= 2 * SOUND ? pick : null; // nothing worth learning by heart here
  }
}

/** Percentage the side scores (draws count half), or null with too few games. */
export const scoreOf = (node, color) => (node.n < FEW ? null : color === 'w' ? node.w + node.d / 2 : 100 - node.w - node.d / 2);

/**
 * The lines to learn in an opening, the ones you will meet most often first.
 * root: the moves (san) that define it. color: the learner's side. prefs: { epd: san }, moves the learner picked.
 * keyOf(i): the epd of position i, needed only for prefs. plies: how long lines may get.
 * system: moves (san) to play as soon as they are sound, whatever the other side does, for set-ups like the London.
 * Returns [{ sans, reach }]; every line ends with a move of the learner.
 */
export function buildLines(tree, root, color, { max = 60, plies = 24, prefs = {}, keyOf, system = [] } = {}) {
  const path = tree.walk(root);
  if (path.length <= root.length) return [];
  const limit = Math.max(plies, root.length + 8);
  const heap = [{ sans: root, at: path.at(-1), reach: 1 }];
  const lines = [];
  const turn = (sans) => (sans.length % 2 ? 'b' : 'w');
  const answer = (at) => {
    const list = tree.moves(at);
    const setup = system.map((s) => list.find((m) => m.san === s)).find((m) => m && tree.known(m) && tree.loss(at, m, color) <= 1.5 * SOUND);
    return setup || tree.recommend(at, color, keyOf && prefs[keyOf(at)]);
  };
  while (heap.length && lines.length < max) {
    heap.sort((a, b) => b.reach - a.reach);
    const { sans: from, at: begin, reach } = heap.shift();
    const sans = [...from];
    let at = begin;
    let now = reach;
    while (sans.length < limit) {
      const mine = turn(sans) === color;
      const list = tree.moves(at);
      // a reply without a known answer teaches nothing, so go on with the likeliest one that has one
      const replies = mine ? [] : list.filter((m) => tree.known(m) && answer(m.to));
      const next = mine ? answer(at) : replies[0];
      if (!next) break;
      if (!mine) {
        for (const m of replies) if (m !== next && now * m.share >= 0.004) heap.push({ sans: [...sans, m.san], at: m.to, reach: now * m.share });
        now *= next.share;
      }
      sans.push(next.san);
      at = next.to;
    }
    if (sans.length && turn(sans) === color) sans.pop(); // end on the learner's own move
    if (sans.length > from.length || (from === root && sans.length)) lines.push({ sans, reach });
  }
  return lines;
}

/**
 * One course out of many openings. members: [{ name, sans }]. The first round gives every opening a line of its own,
 * unless a line of another already goes through it; later rounds go deeper. Most played openings first.
 * strict: how far the main opening goes (sans), after which the learner's own moves have to be reasonable; without it all are taken.
 * Returns { lines: [{ sans, reach, root (sans), name }], cover: how many lines the first round took, members: the openings used }.
 */
export function buildSet(tree, members, color, { max = 200, each = 8, plies = 16, strict, ...opts } = {}) {
  const seen = new Set();
  const used = [];
  for (const { name, sans } of members) {
    const path = tree.walk(sans);
    const at = path.at(-1);
    if (path.length <= sans.length || seen.has(at) || tree.node(at).n < FEW) continue;
    seen.add(at);
    const own = strict ? sans.map((san, i) => ({ san, i })).filter(({ i }) => i >= strict.length && (i % 2 ? 'b' : 'w') === color) : [];
    if (own.some(({ san, i }) => tree.loss(path[i], tree.moves(path[i]).find((m) => m.san === san), color) > 3 * SOUND)) continue;
    used.push({ name, sans, at, n: tree.node(at).n });
  }
  used.sort((a, b) => b.n - a.n || a.sans.length - b.sans.length);
  const lines = [];
  const taken = []; // their moves as text, each ending in a space, to spot a line inside another
  const passed = new Set(); // positions the lines go through
  const text = (sans) => `${sans.join(' ')} `;
  const take = (u) => {
    u.own ||= buildLines(tree, u.sans, color, { max: each, plies, ...opts }).filter((l) => l.sans.length >= u.sans.length);
    while (u.own.length) {
      const l = u.own.shift();
      const t = text(l.sans);
      if (taken.some((x) => x.startsWith(t))) continue;
      taken.push(t);
      for (const i of tree.walk(l.sans)) passed.add(i);
      lines.push({ ...l, root: u.sans, name: u.name });
      return true;
    }
    return false;
  };
  for (const u of used) if (lines.length < max && !passed.has(u.at)) take(u);
  const cover = lines.length;
  for (let more = true; more; ) {
    more = false;
    for (const u of used) if (lines.length < max && take(u)) more = true;
  }
  // some are named after a move of the other side to which there is no known answer: nothing to learn there
  return { lines, cover, members: used.filter((u) => passed.has(u.at)).map(({ name, sans, at }) => ({ name, sans, at })) };
}

/**
 * Where an opening goes wrong in practice, read from the games. lines: from buildLines, most likely first.
 * mine:   mistakes players make on the learner's side: [{ sans (before it), san, share, loss, better }]
 * theirs: mistakes of the other side, better being the learner's best answer
 * hard:   sound replies the learner's side scores worst against: [{ sans, san, share, score }]
 */
export function trouble(tree, lines, root, color, keep = 4) {
  const mine = [];
  const theirs = [];
  const hard = [];
  const seen = new Set();
  for (const { sans, reach } of lines) {
    const path = tree.walk(sans);
    for (let i = root.length; i <= sans.length; i++) {
      const at = path[i];
      if (seen.has(at)) continue;
      seen.add(at);
      const side = i % 2 ? 'b' : 'w';
      const before = sans.slice(0, i);
      for (const m of tree.moves(at)) {
        if (m.club < 15 || m.share < 0.02) continue;
        const loss = tree.loss(at, m, side);
        const row = { sans: before, san: m.san, share: m.share, loss, weight: reach * m.share * Math.min(loss, 400) };
        if (loss >= 2 * SOUND) {
          const answer = side === color ? tree.recommend(at, color) : tree.recommend(m.to, color);
          if (answer) (side === color ? mine : theirs).push({ ...row, better: answer.san });
        } else if (side !== color && loss < 2 * SOUND) {
          const node = tree.node(m.to);
          if (node.n >= 100) hard.push({ ...row, score: scoreOf(node, color), weight: reach * m.share });
        }
      }
    }
  }
  const top = (list) => list.sort((a, b) => b.weight - a.weight).slice(0, keep);
  return { mine: top(mine), theirs: top(theirs), hard: hard.filter((x) => x.weight >= 0.01).sort((a, b) => a.score - b.score).slice(0, 3) };
}

// ------------------------------------------------------------------ remembering

export const cardKey = (color, sans) => `${color} ${sans.join(' ')}`;

/** After a run through a line. card: { level, due, tries, slips } or undefined for a new line. */
export function grade(card, clean, now = Date.now()) {
  const c = { level: 0, due: 0, tries: 0, slips: 0, ...card };
  c.tries++;
  if (!clean) {
    c.slips++;
    return { ...c, level: 0, due: now };
  }
  // practising ahead of time doesn't move a line on: that would only show it is still fresh
  if (card && c.level > 0 && c.due > now) return c;
  const level = Math.min(INTERVALS.length - 1, c.level + 1);
  return { ...c, level, due: now + INTERVALS[level] * DAY };
}

/** What to do next in a course: { line, why: 'again' | 'due' | 'new' } or null when all is known for now. */
export function pickNext(lines, cards, color, { now = Date.now(), last } = {}) {
  const list = lines.map((line) => ({ line, card: cards[cardKey(color, line.sans)] }));
  const waiting = list.filter((x) => x.card && x.card.due <= now).sort((a, b) => a.card.due - b.card.due);
  const pool = waiting.length > 1 ? waiting.filter((x) => cardKey(color, x.line.sans) !== last) : waiting;
  const again = pool.find((x) => x.card.level === 0);
  // a line just missed comes back after something else, if there is something else
  const fresh = list.find((x) => !x.card);
  const due = pool.find((x) => x.card.level > 0);
  const just = again && cardKey(color, again.line.sans) === last;
  if (due) return { line: due.line, why: 'due' };
  if (again && !(just && fresh)) return { line: again.line, why: 'again' };
  return fresh ? { line: fresh.line, why: 'new' } : null;
}

export function progress(lines, cards, color, now = Date.now()) {
  const known = lines.map((l) => cards[cardKey(color, l.sans)]).filter(Boolean);
  return { total: lines.length, learned: known.filter((c) => c.level > 0).length, due: known.filter((c) => c.due <= now).length, next: Math.min(...known.map((c) => c.due)) };
}
