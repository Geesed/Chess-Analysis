// Looking for habits across many games: what each game contributes, and what they add up to.
import { Chess, describeMove, lineOutcome, pvMoves, legalMoveCount, NAME, VAL } from './chessutil.js';
import { BAD, evaluateMove, terminalResult, forColor, gameAccuracy } from './analyzer.js';
import { explainMove } from './explain.js';
import { bookAt, openingName } from './opening.js';
import { parseClocks, timeSpent } from './clocks.js';

export const VERSION = 2; // raise when the stored summary of a game changes
const TACTICS = ['mate', 'fork', 'discheck', 'dblcheck', 'double', 'threatmate', 'pin'];
const MOTIF_NAME = { mate: 'checkmates', fork: 'forks', discheck: 'discovered checks', dblcheck: 'double checks', double: 'double attacks', threatmate: 'mate threats', pin: 'pins' };
const MOTIF_PUZZLE = { mate: 'mateIn2', fork: 'fork', discheck: 'discoveredCheck', dblcheck: 'doubleCheck', double: 'fork', threatmate: 'mateIn2', pin: 'pin' };
const PIECES_AT = (fen) => [...fen.split(' ')[0].replace(/[^nbrqNBRQ]/g, '')].reduce((n, c) => n + VAL[c.toLowerCase()], 0);
const phaseOf = (fen) => (PIECES_AT(fen) <= 26 ? 'endgame' : +fen.split(' ')[5] <= 12 ? 'opening' : 'middlegame');

const moveNo = (fen) => +fen.split(' ')[5];
const tactic = (fen, uci) => uci && describeMove(fen, uci)?.motifs.find((m) => TACTICS.includes(m.key))?.key;

/**
 * Analyse one game and keep what the report needs from the player's moves.
 * meta: { id, pgn, color, res: 'win'|'loss'|'draw', how, date, tc, opp, url, base? }
 * base: how many moves were on the board before the player took over.
 * analyse(fen) resolves to an engine result. Returns null for games too short to say anything.
 */
export async function summarise(meta, analyse, book = {}, stopped = () => false) {
  const chess = new Chess();
  chess.loadPgn(meta.pgn);
  const moves = chess.history({ verbose: true });
  const base = meta.base || 0;
  if (moves.length - base < 10) return null;
  const custom = moves[0].before !== new Chess().fen(); // set up by hand: no opening to speak of
  const phase = (fen) => (custom && phaseOf(fen) === 'opening' ? 'middlegame' : phaseOf(fen));
  const fens = [moves[0].before, ...moves.map((m) => m.after)];
  const { clocks, tc } = parseClocks(chess, moves, chess.getHeaders());
  const results = [];
  for (const fen of fens) {
    const res = terminalResult(fen) || (await analyse(fen));
    if (stopped()) return null;
    results.push(res);
  }
  const records = [];
  moves.forEach((move, k) => {
    records[k] = evaluateMove({ fenBefore: fens[k], move, resBefore: results[k], resAfter: results[k + 1], prev: records[k - 1], book: bookAt(book, fens, k + 1) });
  });

  const mine = [];
  moves.forEach((move, k) => {
    const rec = records[k];
    if (move.color !== meta.color || k < base) return;
    const prev = records[k - 1];
    const left = clocks?.[k - 2];
    const spent = timeSpent(clocks, tc, k);
    const x = {
      k, no: moveNo(fens[k]), san: move.san, ph: phase(fens[k]), cls: rec.cls, loss: Math.round(rec.loss * 10) / 10, acc: Math.round(rec.accuracy),
      wp: Math.round(rec.wpBefore), after: Math.round(rec.wpAfter),
    };
    if (left != null && tc) x.low = left < Math.max(10, Math.min(60, tc.base * 0.1));
    if (spent != null) x.spent = Math.round(spent * 10) / 10;
    // the opponent has just gone wrong: was it used?
    if (prev && (prev.cls === 'blunder' || prev.cls === 'mistake') && legalMoveCount(fens[k]) > 1) x.chance = rec.loss < 7;
    if (BAD.has(rec.cls)) {
      x.theme = explainMove({ fenBefore: fens[k], move, rec, prev, prevMove: moves[k - 1] }).theme || 'quiet';
      const best = pvMoves(fens[k], [rec.bestUci])[0];
      if (best) x.best = best.san;
      if (['missedWin', 'missedMate'].includes(x.theme)) x.missed = tactic(fens[k], rec.bestUci);
      else {
        x.allowed = tactic(move.after, rec.replyPv[0]);
        const lost = lineOutcome(fens[k], [rec.played, ...rec.replyPv], move.color).lost.sort((a, b) => VAL[b] - VAL[a])[0];
        if (['hanging', 'ignored', 'tactic'].includes(x.theme) && lost) x.piece = lost;
      }
    }
    mine.push(x);
  });

  const castle = moves.find((m) => m.color === meta.color && m.san.startsWith('O-O'));
  return {
    ...meta, v: VERSION, custom, plies: moves.length, opening: custom ? 'Set-up position' : (openingName(book, fens) || 'Unnamed opening').replace(/ \([A-E]\d\d\)$/, ''),
    accuracy: gameAccuracy(records, meta.color), castled: castle ? moveNo(castle.before) : null, moves: mine,
  };
}

// ---------------------------------------------------------------- adding up

const sum = (list, f = (x) => x) => list.reduce((s, x) => s + f(x), 0);
const mean = (list, f) => (list.length ? sum(list, f) / list.length : null);
const score = (games) => (games.length ? (100 * sum(games, (g) => (g.res === 'win' ? 1 : g.res === 'draw' ? 0.5 : 0))) / games.length : null);
const pct = (a, b) => (b ? Math.round((100 * a) / b) : 0);
const plural = (n, word, many = `${word}s`) => `${n} ${n === 1 ? word : many}`;
const isBad = (m) => BAD.has(m.cls);
const serious = (m) => m.cls === 'mistake' || m.cls === 'blunder' || m.cls === 'miss';

const HABITS = {
  hanging: ['You leave pieces unprotected', 'Before letting go of a piece, check every piece of yours: is each one defended at least as often as it is attacked?', 'hangingPiece'],
  ignored: ['You overlook threats that are already there', 'After each of your opponent’s moves, ask what it attacks now, before looking at your own ideas.', 'defensiveMove'],
  tactic: ['You walk into your opponent’s tactics', 'Before moving, look at their checks, captures and threats in reply to the move you intend.', 'fork'],
  missedWin: ['You miss chances to win material', 'Look at every check and capture of your own first, even the ones that seem to lose something.', 'fork'],
  missedMate: ['You miss forced mates', 'When the enemy king is short of squares, go through every check before anything else.', 'mateIn2'],
  mated: ['You allow forced mates', 'When queens are on, check which squares around your king each move stops covering.', 'backRankMate'],
  threat: ['You allow strong threats', 'Think one move further: after their reply, what will they be threatening?', 'defensiveMove'],
  king: ['You weaken your own king', 'Keep the pawns in front of your king where they are unless there is a concrete reason to move them.', 'kingsideAttack'],
  pawns: ['You damage your pawn structure', 'Pawn moves can’t be taken back. Before a capture or push, check for doubled or isolated pawns left behind.', null],
  activity: ['Your pieces end up passive', 'Find your worst-placed piece and give it a better square before starting anything new.', 'quietMove'],
  quiet: ['You drift with slow moves', 'When nothing is forcing, choose a plan: improve the worst piece, take an open file, or prepare a pawn break.', 'quietMove'],
};
const PHASE_HELP = {
  opening: ['Develop knights and bishops, fight for the centre and castle before attacking.', 'opening'],
  middlegame: ['Slow down at every capture and check. Tactics decide most middlegames.', 'fork'],
  endgame: ['Bring the king to the centre and push passed pawns. Endgame technique is very learnable.', 'endgame'],
};

/**
 * Turn game summaries into a report. Examples point at { game: index into games, k: ply index }.
 * Findings are ordered by how much winning chance they cost per game.
 */
export function aggregate(games) {
  const all = games.flatMap((g, i) => g.moves.map((m) => ({ ...m, game: i })));
  const bad = all.filter(isBad);
  const n = games.length;
  const cost = (list) => sum(list, (m) => m.loss) / Math.max(1, n);
  const examples = (list, max = 6) => {
    // the clearest cases, at most two from one game
    const per = {};
    return [...list].sort((a, b) => b.loss - a.loss).filter((m) => (per[m.game] = (per[m.game] || 0) + 1) <= 2).slice(0, max).map(({ game, k, no, san, best, loss }) => ({ game, k, no, san, best, loss }));
  };
  const inGames = (list) => new Set(list.map((m) => m.game)).size;
  const findings = [];
  const add = (key, title, detail, advice, list, practice = null, weight = cost(list)) => findings.push({ key, title, detail, advice, practice, weight, examples: examples(list) });

  // recurring kinds of mistake
  for (const [theme, [title, advice, practice]] of Object.entries(HABITS)) {
    const list = bad.filter((m) => m.theme === theme);
    if (list.length < 3 || inGames(list) < 2) continue;
    let detail = `${plural(list.length, 'time')} in ${inGames(list)} of ${n} games.`;
    const lost = {};
    list.forEach((m) => m.piece && (lost[m.piece] = (lost[m.piece] || 0) + 1));
    const top = Object.entries(lost).sort((a, b) => b[1] - a[1])[0];
    if (top && top[1] >= 3) detail += ` Most often it cost a ${NAME[top[0]]} (${plural(top[1], 'time')}).`;
    add(theme, title, detail, advice, list, practice);
  }

  // tactics that keep turning up
  for (const [field, verb, advice] of [['allowed', 'You fall for', 'Practise spotting the pattern from your side, and you will see it coming from theirs.'], ['missed', 'You overlook your own', 'These are patterns you can drill until they jump out.']]) {
    const kinds = {};
    bad.forEach((m) => m[field] && (kinds[m[field]] ||= []).push(m));
    for (const [kind, list] of Object.entries(kinds)) {
      if (list.length < 3 || inGames(list) < 2) continue;
      add(`${field}-${kind}`, `${verb} ${MOTIF_NAME[kind]}`, `${plural(list.length, 'time')} in ${inGames(list)} games.`, advice, list, MOTIF_PUZZLE[kind]);
    }
  }

  // weakest phase
  const phases = ['opening', 'middlegame', 'endgame'].map((name) => {
    const list = all.filter((m) => m.ph === name && m.cls !== 'book');
    return { name, moves: list.length, accuracy: mean(list, (m) => m.acc), errors: list.filter(serious).length, list };
  });
  const rated = phases.filter((p) => p.moves >= 40).sort((a, b) => a.accuracy - b.accuracy);
  if (rated.length > 1 && rated.at(-1).accuracy - rated[0].accuracy >= 3) {
    const [worst, best] = [rated[0], rated.at(-1)];
    add('phase', `Your weakest phase is the ${worst.name}`, `${Math.round(worst.accuracy)}% accuracy, against ${Math.round(best.accuracy)}% in the ${best.name}. ${pct(worst.errors, worst.moves)} serious mistakes per 100 moves.`,
      PHASE_HELP[worst.name][0], worst.list.filter(serious), PHASE_HELP[worst.name][1], (cost(worst.list.filter(isBad)) * (best.accuracy - worst.accuracy)) / 30);
  }

  // clock
  const timed = all.filter((m) => m.low != null && m.cls !== 'book');
  const low = timed.filter((m) => m.low);
  const calm = timed.filter((m) => !m.low);
  const lowRate = low.filter(serious).length / Math.max(1, low.length);
  const calmRate = calm.filter(serious).length / Math.max(1, calm.length);
  if (low.length >= 20 && lowRate > calmRate * 1.4 && lowRate - calmRate > 0.04)
    add('lowtime', 'Time trouble costs you', `Short of time, ${pct(low.filter(serious).length, low.length)}% of your moves are serious mistakes. Otherwise it is ${pct(calm.filter(serious).length, calm.length)}%.`,
      'Spend less on moves with an obvious answer in the first half of the game, and keep a reserve for the end.', low.filter(serious), null, cost(low.filter(serious)));
  const rushed = bad.filter((m) => serious(m) && m.spent != null && m.spent < 3 && !m.low);
  const slowable = bad.filter((m) => serious(m) && m.spent != null && !m.low);
  if (rushed.length >= 4 && rushed.length / slowable.length >= 0.3 && games.some((g) => g.tc !== 'bullet'))
    add('rushed', 'You move too fast when it matters', `${pct(rushed.length, slowable.length)}% of your serious mistakes (${rushed.length}) took under 3 seconds, with time still on the clock.`,
      'Make a two-second check a habit: what can they capture, and what are they threatening?', rushed);

  // using chances, and finishing
  const chances = all.filter((m) => m.chance != null);
  const wasted = chances.filter((m) => !m.chance);
  if (chances.length >= 8 && wasted.length / chances.length >= 0.35)
    add('punish', 'You let your opponent’s mistakes go', `They went wrong ${plural(chances.length, 'time')}, and you used it ${pct(chances.length - wasted.length, chances.length)}% of the time.`,
      'When their move looks odd, stop and ask why it is possible. What did it leave behind?', wasted, 'hangingPiece');
  const winning = games.filter((g) => g.moves.some((m) => m.wp >= 85));
  const thrown = winning.filter((g) => g.res !== 'win');
  if (winning.length >= 4 && thrown.length >= 2 && thrown.length / winning.length >= 0.2) {
    // in each, the move that gave most of it back
    const list = thrown.map((g) => all.filter((m) => m.game === games.indexOf(g) && m.wp >= 60 && isBad(m)).sort((a, b) => b.loss - a.loss)[0]).filter(Boolean);
    add('convert', 'Winning positions slip away', `You were clearly winning in ${plural(winning.length, 'game')} and failed to win ${thrown.length} of them.`,
      'When far ahead, trade pieces, keep your king safe and look for their counterplay before your own attack.', list, 'endgame', (100 * thrown.length) / n / 3);
  }

  // king safety by habit
  const long = games.filter((g) => g.plies >= 40 && !g.custom);
  const late = long.filter((g) => !g.castled || g.castled > 12);
  const early = long.filter((g) => g.castled && g.castled <= 12);
  if (late.length >= 5 && early.length >= 5 && score(early) - score(late) >= 15)
    add('castle', 'Castle earlier', `You score ${Math.round(score(early))}% when castled by move 12, and ${Math.round(score(late))}% when not.`,
      'Treat castling as part of development, not something to get round to.', [], 'exposedKing', (score(early) - score(late)) / 8);

  // openings
  const byOpening = {};
  games.forEach((g, i) => g.custom || (byOpening[`${g.color}|${g.opening.split(':')[0]}`] ||= []).push({ ...g, i }));
  const openings = Object.entries(byOpening).map(([key, list]) => {
    const [color, name] = key.split('|');
    const out = list.map((g) => [...g.moves].reverse().find((m) => m.k < 24)?.after).filter((x) => x != null);
    return { name, color, games: list.length, score: score(list), accuracy: mean(list, (g) => g.accuracy), after: mean(out, (x) => x), list: list.map((g) => g.i) };
  }).sort((a, b) => b.games - a.games || b.score - a.score);
  for (const o of openings.filter((o) => o.games >= 3 && o.after != null && o.after < 42).slice(0, 2)) {
    const list = all.filter((m) => o.list.includes(m.game) && m.k < 24 && isBad(m));
    add(`opening-${o.color}-${o.name}`, `The ${o.name} goes badly for you as ${o.color === 'w' ? 'White' : 'Black'}`,
      `${plural(o.games, 'game')}: after the opening your winning chances average ${Math.round(o.after)}%, and you score ${Math.round(o.score)}%.`,
      'Look at where these games first go wrong, and learn one reply to that moment.', list, null, (50 - o.after) / 3);
    findings.at(-1).study = { name: o.name, color: o.color };
  }

  const group = (name, list) => ({ name, games: list.length, score: score(list), accuracy: mean(list, (g) => g.accuracy) });
  return {
    games: n,
    wins: games.filter((g) => g.res === 'win').length,
    draws: games.filter((g) => g.res === 'draw').length,
    losses: games.filter((g) => g.res === 'loss').length,
    timeouts: games.filter((g) => g.res === 'loss' && g.how === 'timeout').length,
    accuracy: mean(games.filter((g) => g.accuracy != null), (g) => g.accuracy),
    perGame: { blunder: all.filter((m) => m.cls === 'blunder').length / Math.max(1, n), mistake: all.filter((m) => m.cls === 'mistake').length / Math.max(1, n) },
    phases: phases.map(({ name, moves, accuracy, errors }) => ({ name, moves, accuracy, errors: pct(errors, moves) })),
    colors: ['w', 'b'].map((c) => group(c === 'w' ? 'As White' : 'As Black', games.filter((g) => g.color === c))),
    openings,
    findings: findings.sort((a, b) => b.weight - a.weight),
  };
}
