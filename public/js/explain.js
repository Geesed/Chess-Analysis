// Generates plain-English explanations for a move from engine lines + chess heuristics.
// Nothing here is a canned verdict: each sentence is built from what the move does on this board,
// what the engine's line leads to, and how that differs from the best line.
import {
  NAME, colorName, other, describeMove, lineOutcome, materialPhrase, pvMoves, formatLine, settledOutcome, materialBalance,
  hangingPieces, isEarlyQueenMove, kingShieldPawnMove, legalMoveCount, Chess, turnOf,
} from './chessutil.js';
import { CLASSES, BAD, formatEval, mateFor } from './analyzer.js';
import { facts, moveIdeas, planFor } from './position.js';

const TITLE = {
  brilliant: 'is brilliant!!', great: 'is a great move!', best: 'is the best move', excellent: 'is excellent',
  good: 'is good', book: 'is a book move', forced: 'is forced', inaccuracy: 'is an inaccuracy', mistake: 'is a mistake',
  miss: 'is a missed opportunity', blunder: 'is a blunder',
};

/** What kinds of mistakes there are; used for the coach's notes after a game. */
export const THEMES = {
  mated: 'allowing a forced mate', missedMate: 'missing a forced mate', hanging: 'leaving pieces unprotected',
  ignored: 'overlooking a threat', tactic: "allowing the opponent's tactics", missedWin: 'missing a chance to win material',
  threat: 'allowing a strong threat', king: 'king safety', pawns: 'weakening the pawn structure', activity: 'piece activity', quiet: 'small positional slips',
};
const FACT_THEME = { kingstuck: 'king', kingfile: 'king', kingattack: 'king', isolated: 'pawns', doubled: 'pawns', passed: 'pawns', centre: 'pawns' };

// (a sentence can start with a pawn move like "e4", which stays as it is)
const cap = (s) => (s && !/^[a-h]([1-8]|x[a-h])/.test(s) ? s[0].toUpperCase() + s.slice(1) : s);

function joinPhrases(arr) {
  if (arr.length <= 1) return arr[0] || '';
  return arr.slice(0, -1).join(', ') + ' and ' + arr[arr.length - 1];
}

/** Pick the best 1-2 motif phrases from a describeMove() result. */
function motifText(desc, max = 2, minWeight = 0) {
  if (!desc) return '';
  const picked = desc.motifs.filter((m) => m.weight >= minWeight && !(m.key === 'check' && desc.motifs.some((x) => x.key === 'fork')));
  return joinPhrases(picked.slice(0, max).map((m) => m.text));
}

/** Does material won early in this line go back again later in it? */
function wonBack(fen, pv, color) {
  const out = settledOutcome(fen, pv, color);
  return out.settled && out.delta < 0.5;
}

/** Tactical motifs and quieter ideas of a move, merged and ranked. */
function allIdeas(fenBefore, move, prevMove, pv = null) {
  const desc = describeMove(fenBefore, move.lan);
  const { ideas, costs } = moveIdeas(fenBefore, move, prevMove);
  let motifs = desc ? desc.motifs : [];
  // a capture isn't "for free" if the line shows the opponent winning the material back elsewhere
  if (move.captured && pv?.length > 1 && (lineOutcome(fenBefore, pv, move.color).delta < 1 || wonBack(fenBefore, pv, move.color)))
    motifs = motifs.map((m) => (/for free$/.test(m.text) ? { ...m, weight: 12, text: `takes the ${NAME[move.captured]} on ${move.to}` } : m));
  const has = (k) => ideas.some((i) => i.key === k);
  if (has('recapture')) motifs = motifs.filter((m) => !['capture', 'trade'].includes(m.key));
  if (has('passed')) motifs = motifs.filter((m) => m.key !== 'passer');
  if (has('rookfile')) motifs = motifs.filter((m) => m.key !== 'openfile');
  if (motifs.some((m) => m.key === 'develop')) ideas.splice(0, ideas.length, ...ideas.filter((i) => i.key !== 'active'));
  if (motifs.some((m) => m.key === 'fork' || m.key === 'check')) motifs = motifs.filter((m) => m.key !== 'check' || !motifs.some((x) => x.key === 'fork'));
  const escapes = has('escape');
  motifs = motifs.map((m) => (m.key === 'develop' && escapes ? { ...m, text: 'develops it' } : m));
  // "pins the knight on d7" already says it is attacked
  const pin = motifs.find((m) => m.key === 'pin');
  if (pin) motifs = motifs.filter((m) => m.key !== 'threat' || !pin.text.includes(m.text.slice(-2)));
  return { list: [...motifs, ...ideas].sort((a, b) => b.weight - a.weight), costs };
}

const STANDING = [[80, 'a winning position'], [65, 'a clear advantage'], [56, 'a small edge'], [44, 'a roughly equal position'], [35, 'a slightly worse position'], [20, 'a clearly worse position'], [-1, 'a losing position']];
const standing = (wp) => STANDING.find(([min]) => wp >= min)[1];

const LOOK = 8; // how many half-moves of a line can be shown to make a point
const STAY = 4; // and how many more it has to stay true for
const factId = (x) => x.type + x.owner + x.sq;

/**
 * Where the played line really ends up worse for `color` than both the position before the move and the best line.
 * Each change has to last, not just flash by in the middle of the line, and must not turn up in the best line too.
 * Returns { diffs: [{ ...fact, appeared }], plies }: every diff is true once `plies` moves of playedPv have been played.
 */
export function lastingChanges(fenBefore, fenAfter, playedPv, bestPv, color) {
  const none = { diffs: [], plies: 0 };
  const line = pvMoves(fenAfter, playedPv, LOOK + STAY);
  const other = pvMoves(fenBefore, bestPv, LOOK + STAY + 1);
  if (line.length < 4 || other.length < 5) return none;
  // the last quiet point that can be shown and still has a couple of moves after it to check against
  let end = Math.min(LOOK, line.length - 2);
  while (end > 0 && (line[end - 1].captured || line[end].captured)) end--;
  if (!end) return none;
  const seen = [fenAfter, ...line.map((m) => m.after)].map(facts);
  const bestSeen = other.slice(Math.min(end, other.length - 2)).map((m) => facts(m.after));
  const before = facts(fenBefore);
  const has = (list, id) => list.some((x) => factId(x) === id);
  const hurts = (x, appeared) => ((x.owner === color) === x.good) !== appeared && x.weight >= (x.type === 'passive' ? 18 : 13); // a merely cramped piece explains nothing
  const found = [];
  const consider = (x, appeared) => {
    const id = factId(x);
    if (!hurts(x, appeared) || has(before, id) === appeared) return;
    if (!seen.slice(end).every((l) => has(l, id) === appeared) || bestSeen.some((l) => has(l, id) === appeared)) return;
    let from = end; // the first position from which it holds for good
    while (from > 0 && has(seen[from - 1], id) === appeared) from--;
    found.push({ ...x, appeared, from });
  };
  seen[end].forEach((x) => consider(x, true));
  before.forEach((x) => consider(x, false));
  // a passed pawn that only stepped forward has neither appeared nor gone
  const diffs = found
    .filter((d) => d.type !== 'passed' || !(d.appeared ? before : seen[end]).some((x) => x.type === 'passed' && x.owner === d.owner))
    .sort((a, b) => b.weight - a.weight)
    .slice(0, 2);
  const plies = Math.max(0, ...diffs.map((d) => d.from));
  // counts in the wording ("only 2 safe squares") have to match the position shown
  return { diffs: diffs.map((d) => (d.appeared && seen[plies].find((x) => factId(x) === factId(d))) ? { ...d, text: seen[plies].find((x) => factId(x) === factId(d)).text } : d), plies };
}

/**
 * Build an explanation for one move.
 * pov: whose side the reader is on ('w' | 'b' | null); that side is addressed as "you".
 * spoil: false leaves out the better move, so the player can look for it.
 * threat: what the opponent threatens after their best reply; prevented: what they'd have played had the mover passed.
 * Returns { title, cls, evalText, points: [string], best: {san, line} | null, threat: {san, line} | null, theme }
 */
export function explainMove({ fenBefore, move, rec, prev, prevMove, threat, prevented, pov = null, spoil = true }) {
  const mover = move.color;
  const opp = other(mover);
  const isYou = (c) => pov === c;
  const Who = (c) => (isYou(c) ? 'you' : colorName(c));
  const Whose = (c) => (isYou(c) ? 'your' : `${colorName(c)}'s`);
  const verb = (c, you, they) => (isYou(c) ? you : they);
  // phrases from the helpers name the colours; turn the reader's one into "you"
  const personal = (s) => (pov ? s.replaceAll(`${colorName(pov)}'s`, 'your').replaceAll(colorName(pov), 'you') : s);
  const fenAfter = move.after;
  const { cls } = rec;
  const points = [];
  const say = (s) => points.push(cap(s));
  // what to do, or have done, as opposed to how good the move was
  const advice = [];
  const advise = (s) => {
    say(s);
    advice.push(points[points.length - 1]);
  };

  const isBestMove = rec.played === rec.bestUci;
  const bestMoves = pvMoves(fenBefore, rec.bestPv, 8);
  const replyMoves = pvMoves(fenAfter, rec.replyPv, 8);
  const bestSan = bestMoves[0] ? bestMoves[0].san : null;
  const replySan = replyMoves[0] ? replyMoves[0].san : null;
  const played = allIdeas(fenBefore, move, prevMove, [rec.played, ...rec.replyPv]);
  const best = isBestMove || !bestMoves[0] ? played : allIdeas(fenBefore, bestMoves[0], prevMove, rec.bestPv);
  const ideaText = (x, max, min) => personal(joinPhrases(x.list.filter((i) => i.weight >= min).slice(0, max).map((i) => i.text)));

  const playedOut = lineOutcome(fenBefore, [rec.played, ...rec.replyPv], mover);
  const bestOut = rec.bestPv.length ? lineOutcome(fenBefore, rec.bestPv, mover) : { delta: 0, gained: [], lost: [], moves: [] };
  // the same, followed further: is it only temporary, or does something fall later?
  const playedLater = settledOutcome(fenBefore, [rec.played, ...rec.replyPv], mover);
  const bestLater = settledOutcome(fenBefore, rec.bestPv, mover);
  const really = (now, later, sign) => now.delta * sign >= 1 && (!later.settled || later.delta * sign >= 0.5);
  const mBefore = mateFor(rec.bestEval, mover);
  const mAfter = mateFor(rec.afterEval, mover);

  const evalText = spoil ? `${formatEval(rec.bestEval)} → ${formatEval(rec.afterEval)}` : formatEval(rec.afterEval);
  const title = `${move.san} ${TITLE[cls]}`;
  const result = (extra = {}) => ({ title, cls, evalText, points, advice, best: null, threat: null, theme: null, ...extra });
  const bestLine = () => (spoil && !isBestMove && bestSan ? { san: bestSan, line: formatLine(fenBefore, bestMoves) } : null);

  if (new Chess(fenAfter).isCheckmate()) {
    say(`checkmate: ${Who(mover)} ${verb(mover, 'win', 'wins')} the game.`);
    return result({ title: `${move.san} is checkmate!` });
  }

  /** Why the best move is good: what it does, or else what it prepares. Starts with "which" or "with". */
  const bestReason = (max = 2) => {
    const does = ideaText(best, max, 10);
    if (does) return `, which ${does}`;
    const follow = bestMoves[2] && personal(motifText(describeMove(bestMoves[1].after, bestMoves[2].lan), 1, 24));
    if (follow) return `, with the idea of ${bestMoves[2].san}, which ${follow}`;
    return bestMoves.length >= 4 ? `. One good line is ${formatLine(fenBefore, bestMoves.slice(0, 5))}, leading to ${standing(rec.wpBefore)}` : '';
  };

  const lineDiff = () => (isBestMove ? { diffs: [], plies: 0 } : lastingChanges(fenBefore, fenAfter, rec.replyPv, rec.bestPv, mover));
  /** "White ends up with an isolated pawn on d4", or something from before the move that is gone */
  const diffText = (d) =>
    d.appeared
      ? `${Who(d.owner)} ${verb(d.owner, 'end', 'ends')} up with ${personal(d.text)}`
      : d.owner === mover
        ? `${Who(mover)} no longer ${verb(mover, 'have', 'has')} ${personal(d.text)}`
        : `${Who(opp)} ${verb(opp, 'get', 'gets')} rid of ${personal(d.text)}`;
  const shown = (plies) => formatLine(fenAfter, pvMoves(fenAfter, rec.replyPv, plies));

  if (cls === 'forced') {
    say(`${Who(mover)} had no choice: this was the only legal move.`);
    if (replySan) say(`${Whose(opp)} strongest follow-up is ${replySan}.`);
    return result({ title: `${move.san} is forced` });
  }

  // ------------------------------------------------------------ book moves
  if (cls === 'book') {
    const why = ideaText(played, 2, 10);
    say(`${why ? `it ${why}. This is` : 'this is'} known opening theory${rec.book ? `: ${rec.book.name} (${rec.book.eco})` : ''}.`);
    const plan = planFor(fenAfter, mover, 1)[0];
    if (plan) advise(`next on the list for ${Who(mover)}: ${plan}.`);
    if (spoil && !isBestMove && bestSan && rec.loss >= 2) advise(`the engine slightly prefers ${bestSan}${ideaText(best, 1, 10) ? `, which ${ideaText(best, 1, 10)}` : ''}.`);
    return result();
  }

  /** What the opponent would have done if the mover had passed, and no longer can. */
  const preventedText = () => {
    if (!prevented?.pv?.length || mAfter < 0) return '';
    const m = pvMoves(prevented.fen, prevented.pv, 8);
    if (!m[0] || playedOut.delta <= -1) return '';
    if (prevented.mate > 0) return `${Who(opp)} was threatening mate starting with ${m[0].san}, and this stops it`;
    const out = lineOutcome(prevented.fen, prevented.pv, opp);
    // Still on offer after the move? Then nothing was prevented.
    const still = rec.replyPv[0] === prevented.pv[0] && lineOutcome(fenAfter, rec.replyPv, opp).delta >= 1;
    if (out.delta < 2 || still) return '';
    const how = motifText(describeMove(prevented.fen, prevented.pv[0]), 1, 30);
    return `without it, ${Who(opp)} ${verb(opp, 'had', 'had')} ${m[0].san}${how ? `, which ${personal(how)}` : `, winning ${materialPhrase(out.gained, out.lost, out.delta) || 'material'}`}`;
  };

  // ------------------------------------------------------------ good moves
  if (!BAD.has(cls)) {
    const why = ideaText(played, 2, 10);
    if (cls === 'brilliant' && rec.sac) {
      say(`${Who(mover)} ${verb(mover, 'offer', 'offers')} the ${NAME[rec.sac.type]} on ${rec.sac.sq}${why ? `, and the move ${why}` : ''}.`);
      const taken = replyMoves[0]?.to === rec.sac.sq;
      if (mAfter > 0) say(`it forces mate in ${Math.ceil(mAfter)}${replyMoves.length ? `: ${formatLine(fenAfter, replyMoves)}` : ''}.`);
      else if (taken && playedOut.delta >= 0) say(`taking it doesn't help ${Who(opp)}: after ${formatLine(fenAfter, replyMoves.slice(0, 5))} ${Who(mover)} ${verb(mover, 'have', 'has')} the material back${playedOut.delta >= 1 ? ' and more' : ''}.`);
      else if (taken) say(`if ${Who(opp)} ${verb(opp, 'take', 'takes')} it, ${formatLine(fenAfter, replyMoves.slice(0, 5))} still leaves ${Who(mover)} with ${standing(rec.wpAfter)}: activity counts for more than the material here.`);
      else if (replySan) say(`${Whose(opp)} best is to leave it alone and play ${replySan}; taking is worse.`);
      return result({ best: bestLine() });
    }
    if (why) say(`it ${why}.`);

    if (cls === 'great' && rec.secondPv?.length) {
      const alt = pvMoves(fenBefore, rec.secondPv, 6);
      const altOut = lineOutcome(fenBefore, rec.secondPv, mover);
      const lost = altOut.delta <= -1 ? materialPhrase(altOut.lost, altOut.gained, -altOut.delta) : '';
      const altMate = mateFor(rec.second, mover);
      if (alt[0])
        say(
          `it is the only move that works. The next best, ${alt[0].san}, ${
            altMate < 0 ? 'gets mated' : lost ? `loses ${lost}${alt[1] ? ` after ${alt[1].san}` : ''}` : playedOut.delta - altOut.delta >= 1.5 ? 'misses the chance to win material' : `drops the evaluation to ${formatEval(rec.second)}`
          }.`
        );
    }
    if (mBefore > 0 && mAfter > mBefore + 0.5 && spoil) advise(`${bestSan} was quicker, with mate in ${Math.ceil(mBefore)}; this takes ${Math.ceil(mAfter)}.`);
    else if (mAfter < 0) say(`${Who(opp)} ${verb(opp, 'have', 'has')} a forced mate whatever ${Who(mover)} ${verb(mover, 'play', 'plays')}${spoil && replySan ? `, starting with ${replySan}` : ''}.`);
    else if (mAfter > 0) say(`${Who(mover)} ${verb(mover, 'have', 'has')} a forced mate in ${Math.ceil(mAfter)}${spoil && replyMoves.length ? `: ${formatLine(fenAfter, replyMoves)}` : ''}.`);
    else if (mBefore > 0 && spoil) advise(`there was a forced mate in ${Math.ceil(mBefore)} with ${bestSan}, but this keeps ${standing(rec.wpAfter)}.`);
    else if (really(playedOut, playedLater, 1) && !/wins|forks|for free|takes back/.test(why)) {
      const mp = materialPhrase(playedOut.gained, playedOut.lost, playedOut.delta);
      const behind = materialBalance(new Chess(fenBefore), mover) <= -playedOut.delta;
      if (mp) say(`it wins ${behind ? 'back ' : ''}${mp} by force${spoil ? `: ${formatLine(fenBefore, playedOut.moves)}` : ''}.`);
    }
    const stops = preventedText();
    if (stops && !/protects|out of danger/.test(why)) say(`${stops}.`);

    if (cls !== 'best' && cls !== 'great' && spoil && bestSan && rec.loss >= 1.5) {
      const { diffs, plies } = lineDiff();
      const d = diffs[0];
      const bWhy = bestReason(1);
      advise(`${bestSan} was a touch stronger${d ? `: ${plies ? `after ${shown(plies)}` : 'after the move played'}, ${diffText(d)}` : why && bWhy === `, which ${why}` ? '' : bWhy}.`);
    }
    if (points.length < 2) {
      const next = replyMoves[0] ? personal(joinPhrases(allIdeas(fenAfter, replyMoves[0], move).list.filter((i) => i.weight >= 12).slice(0, 1).map((i) => i.text))) : '';
      if (replySan && spoil) say(`expect ${replySan} next${next ? `, which ${next}` : ''}. That leaves ${Who(mover)} with ${standing(rec.wpAfter)}.`);
      const follow = spoil && replyMoves[1] && !why ? personal(joinPhrases(allIdeas(replyMoves[0].after, replyMoves[1], replyMoves[0]).list.filter((i) => i.weight >= 12).slice(0, 1).map((i) => i.text))) : '';
      if (follow) advise(`the idea is to continue with ${replyMoves[1].san}, which ${follow}.`);
      const plan = spoil ? '' : planFor(fenAfter, mover, 1)[0];
      if (plan) advise(`a good plan from here is to ${personal(plan)}.`);
    }
    return result({ best: bestLine() });
  }

  // ------------------------------------------------------------ bad moves
  let theme = null;
  const intent = played.list.find((i) => i.weight >= 24 && !['capture', 'recapture'].includes(i.key));
  const lead = intent ? `it ${personal(intent.text)}, but ` : '';

  if (cls === 'miss' && prev) say(`${Whose(opp)} last move was a mistake, and this lets it go unpunished.`);

  // 1. Walking into mate
  if (mAfter < 0) {
    say(`${lead}it allows a forced mate in ${Math.ceil(-mAfter)}: ${formatLine(fenAfter, replyMoves)}.`);
    theme = 'mated';
  }

  // 2. Missing a mate
  if (!theme && mBefore > 0 && !(mAfter > 0)) {
    advise(spoil ? `${Who(mover)} had a forced mate in ${Math.ceil(mBefore)}: ${formatLine(fenBefore, bestMoves)}.` : `there was a forced mate in ${Math.ceil(mBefore)} here. Look at every check.`);
    theme = 'missedMate';
  }

  // 3. Losing material
  if (!theme && really(playedOut, playedLater, -1) && playedOut.delta < bestOut.delta - 0.5) {
    const lost = materialPhrase(playedOut.lost, playedOut.gained, -playedOut.delta) || 'material';
    const target = hangingPieces(fenAfter, mover).find((h) => replyMoves[0] && h.sq === replyMoves[0].to);
    const replyWhy = personal(motifText(describeMove(fenAfter, rec.replyPv[0]), 1, 30));
    const alreadyThreatened = target && target.sq !== move.to && hangingPieces(fenBefore, mover).some((h) => h.sq === target.sq);
    const costs = `${Who(mover)} ${verb(mover, 'lose', 'loses')} ${lost}`;
    if (alreadyThreatened && !replyWhy.startsWith('forks')) {
      say(`${lead}the ${NAME[target.type]} on ${target.sq} was already under attack, and this doesn't deal with it. After ${replySan}, ${costs}.`);
      theme = 'ignored';
    } else if (target && !replyWhy.startsWith('forks')) {
      let why = target.defended ? 'attacked more times than it is defended' : 'undefended';
      // did the piece that just left do the defending?
      if (target.sq !== move.to && new Chess(fenBefore).attackers(target.sq, mover).includes(move.from)) why = `${target.defended ? 'short of a defender' : 'undefended'}, because the ${NAME[move.piece]} from ${move.from} was guarding it`;
      const which = target.sq === move.to ? `on ${move.to} the ${NAME[target.type]}` : `the ${NAME[target.type]} on ${target.sq}`;
      say(`${lead}${which} is ${why}. After ${replySan}, ${costs}.`);
      theme = 'hanging';
    } else {
      say(replyWhy ? `${lead}it allows ${replySan}, which ${replyWhy}. ${cap(costs)}.` : `${lead}after ${formatLine(fenAfter, playedOut.moves.slice(1))}, ${costs}.`);
      theme = 'tactic';
    }
  }

  // 3b. The same, but it takes a few moves
  if (!theme && playedLater.settled && playedLater.delta <= -1 && playedLater.delta < bestLater.delta - 0.5 && playedLater.moves.length > 1) {
    say(`${lead}the trouble comes a few moves later: after ${formatLine(fenAfter, playedLater.moves.slice(1))}, ${Who(mover)} ${verb(mover, 'have', 'has')} lost ${materialPhrase(playedLater.lost, playedLater.gained, -playedLater.delta) || 'material'}.`);
    theme = 'tactic';
  }

  // 4. Missing a tactic / material win
  let mentionedBest = theme === 'missedMate';
  const win = really(bestOut, bestLater, 1) && bestOut.delta - playedOut.delta >= 1.5 ? bestOut
    : bestLater.delta >= 1 && bestLater.delta - playedLater.delta >= 1.5 && (playedLater.settled || !rec.replyPv.length) ? bestLater : null;
  if (win && !mentionedBest) {
    const mp = materialPhrase(win.gained, win.lost, win.delta);
    const bWhy = personal(motifText(describeMove(fenBefore, rec.bestUci), 1, 30));
    if (spoil) advise(`${Who(mover)} could have played ${bestSan}, which ${[bWhy, mp && !/for free/.test(bWhy) ? `wins ${mp}` : ''].filter(Boolean).join(' and ') || 'wins material'}: ${formatLine(fenBefore, win.moves)}.`);
    else advise(`there was a way to win ${mp || 'material'} here.`);
    mentionedBest = true;
    theme ||= 'missedWin';
  }

  // 5. The opponent's reply sets up a threat (found by the engine: what they'd play if you passed)
  if (!theme && threat?.pv.length && replySan) {
    const tMoves = pvMoves(threat.fen, threat.pv, 8);
    const tOut = lineOutcome(threat.fen, threat.pv, opp);
    if (tMoves[0] && (threat.mate > 0 || tOut.delta >= 2)) {
      const tWhy = personal(motifText(describeMove(threat.fen, threat.pv[0]), 1, 30));
      const what = threat.mate > 0 ? `mate: ${tMoves.slice(0, threat.mate * 2 - 1).map((m) => m.san).join(' ')}` : `${tMoves[0].san}${tWhy && !/^wins/.test(tWhy) ? ` (it ${tWhy})` : ''}, winning ${materialPhrase(tOut.gained, tOut.lost, tOut.delta) || 'material'}`;
      say(`${lead}it allows ${replySan}, which threatens ${what}.`);
      if (spoil && replyMoves[1]) advise(`${Who(mover)} ${verb(mover, 'have', 'has')} to respond, and ${replyMoves[1].san} is the best try.`);
      theme = 'threat';
    }
  }

  // 6. What gets worse in the position: first what the move itself does, then where the lines lead
  if (!theme) {
    const { diffs: all, plies } = lineDiff();
    const replyWhy = replyMoves[0] ? personal(motifText(describeMove(fenAfter, rec.replyPv[0]), 1, 30)) : '';
    if (replyWhy) {
      say(`${lead}it allows ${replySan}, which ${replyWhy}.`);
      theme = 'tactic';
    }
    const cost = played.costs[0];
    if (cost) {
      say(`${replyWhy ? 'it also' : `${lead}it`} ${personal(cost.text)}.`);
      theme ||= FACT_THEME[cost.key] || 'activity';
    }
    // nothing breaks: usually the move was just too slow, so say what the opponent gets on with
    const next = threat?.pv.length ? pvMoves(threat.fen, threat.pv, 1)[0] : null;
    const nextWhy = next ? personal(motifText(describeMove(threat.fen, threat.pv[0]), 1, 24)) : '';
    if (replySan && nextWhy && !points.length) {
      say(`${lead}it gives ${Who(opp)} time for ${replySan}, with ${next.san} to come, which ${nextWhy}.`);
      theme = 'quiet';
    }
    // A big drop needs more than a structural detail to explain it: show where play is heading
    const far = rec.loss >= 10 && replyMoves.length >= 4 ? Math.max(plies, Math.min(6, replyMoves.length)) : 0;
    if (far) say(`${points.length ? 'the' : `${lead}the`} damage builds over the next moves: ${shown(far)} leaves ${Who(opp)} with ${standing(100 - rec.wpAfter)}.`);
    const diffs = all.filter((d) => (!cost || d.type !== cost.key) && (!far || d.weight >= 18)).slice(0, cost ? 1 : 2);
    if (diffs.length) {
      const what = joinPhrases(diffs.map((d, i) => (i && d.appeared && diffs[0].appeared && d.owner === diffs[0].owner ? personal(d.text) : diffText(d))));
      say(`${far && plies ? 'in that line, ' : plies ? `if play goes on ${shown(plies)}, ` : 'now '}${what}${spoil ? `, which ${bestSan} avoids` : ''}.`);
      theme ||= FACT_THEME[diffs[0].type] || 'activity';
    }
    if (isEarlyQueenMove(move, fenBefore)) {
      const chaser = new Chess(fenAfter).moves({ verbose: true }).find((m) => {
        if (!'nbp'.includes(m.piece) || m.captured) return false;
        const c = new Chess(m.after);
        return c.attackers(move.to, opp).includes(m.to) && !c.attackers(m.to, mover).length;
      });
      if (chaser) say(`the queen is out early, and ${chaser.san} develops with an attack on it, so ${Who(mover)} will have to spend another move on it.`);
    }
    if (kingShieldPawnMove(move, fenBefore) && cost?.key !== 'kingfile') {
      say(`it ${points.length ? 'also ' : ''}moves a pawn that was sheltering the king, which can't be undone.`);
      theme ||= 'king';
    }
  }

  if (!theme) {
    if (replySan && !(rec.loss >= 10 && replyMoves.length >= 4)) say(`nothing is lost at once, but ${replySan} is a strong answer${replyMoves[2] ? `, with ideas like ${replyMoves[2].san} to follow` : ''}.`);
    theme = 'quiet';
  }

  // 7. What was better, and why
  if (!mentionedBest && spoil && bestSan) {
    const helped = !ideaText(best, 2, 10) && preventedText();
    advise(`better was ${bestSan}${helped ? `. ${cap(helped)}` : bestReason()}.`);
  }
  // 8. How much it matters
  const [was, now] = [standing(rec.wpBefore), standing(rec.wpAfter)];
  if (was !== now) say(`it turns ${was} into ${now}.`);
  else if (rec.wpBefore >= 90) say(`${Who(mover)} ${verb(mover, 'are', 'is')} still winning, so the slip isn't costly.`);

  return result({ best: bestLine(), threat: replySan ? { san: replySan, line: formatLine(fenAfter, replyMoves) } : null, theme });
}

/** "White is ahead by a knight for two pawns." */
function materialText(fen) {
  const count = { w: {}, b: {} };
  for (const ch of fen.split(' ')[0].replace(/[^a-zA-Z]/g, '')) {
    const t = ch.toLowerCase();
    const c = ch === t ? 'b' : 'w';
    if (t !== 'k') count[c][t] = (count[c][t] || 0) + 1;
  }
  const extra = (c) => [...'qrbnp'].flatMap((t) => Array(Math.max(0, (count[c][t] || 0) - (count[other(c)][t] || 0))).fill(t));
  const delta = materialBalance(new Chess(fen), 'w');
  const [w, b] = [extra('w'), extra('b')];
  if (!w.length && !b.length) return 'Level: both sides have the same pieces.';
  if (!delta) return `Level in value: White has ${materialPhrase(w, [], 1)}, Black has ${materialPhrase(b, [], 1)}.`;
  const [side, up, down] = delta > 0 ? ['White', w, b] : ['Black', b, w];
  return `${side} is ahead by ${materialPhrase(up, down, Math.abs(delta))}.`;
}

/**
 * The whole picture of a position: material, then each side's strong and weak points and pieces in danger.
 * Returns [{ label, text }].
 */
export function positionOverview(fen, pov = null, { danger = true } = {}) {
  const list = facts(fen).sort((a, b) => b.weight - a.weight);
  const rows = [{ label: 'Material', text: materialText(fen) }];
  const first = pov || 'w';
  for (const c of [first, other(first)]) {
    const of = (good) => list.filter((f) => f.owner === c && f.good === good).slice(0, 4).map((f) => f.text);
    const parts = [];
    if (of(true).length) parts.push(`Strong points: ${joinPhrases(of(true))}.`);
    if (of(false).length) parts.push(`Weak points: ${joinPhrases(of(false))}.`);
    const loose = danger ? hangingPieces(fen, c).slice(0, 3) : [];
    if (loose.length) parts.push(`Can be won if nothing is done: ${joinPhrases(loose.map((h) => `the ${NAME[h.type]} on ${h.sq}`))}.`);
    rows.push({ label: c === pov ? 'You' : colorName(c), text: parts.join(' ') || 'Nothing that stands out, good or bad.' });
  }
  return rows;
}

/**
 * The numbers and lines behind an explanation: [{ label, text, pv?, spoiler? }].
 * pv: moves playable from the position before the move. spoiler: gives away a better move.
 */
export function moveDetails({ fenBefore, move, rec, threat, prevented }) {
  const rows = [];
  const mover = move.color;
  const pct = (x) => `${Math.round(x)}%`;
  const line = (fen, pv, n = 12) => formatLine(fen, pvMoves(fen, pv, n));
  const endsWith = (out) => {
    if (!out.settled || Math.abs(out.delta) < 1) return '';
    const side = out.delta > 0 ? mover : other(mover);
    const what = out.delta > 0 ? materialPhrase(out.gained, out.lost, out.delta) : materialPhrase(out.lost, out.gained, -out.delta);
    return ` (${colorName(side)} wins ${what || 'material'})`;
  };
  if (rec.bestEval && rec.afterEval) {
    const same = rec.played === rec.bestUci;
    rows.push({ label: 'Evaluation', text: `${formatEval(rec.afterEval)}${same ? '' : `, against ${formatEval(rec.bestEval)} with the best move`} (plus is good for White). ${colorName(mover)}'s winning chances: ${same ? pct(rec.wpAfter) : `${pct(rec.wpBefore)} → ${pct(rec.wpAfter)}`}.` });
  }
  if (rec.replyPv.length) rows.push({ label: 'How play may go on', pv: [rec.played, ...rec.replyPv], text: line(move.after, rec.replyPv) + endsWith(settledOutcome(fenBefore, [rec.played, ...rec.replyPv], mover)) });
  if (rec.bestPv.length && rec.played !== rec.bestUci) rows.push({ label: 'Best line', spoiler: true, pv: rec.bestPv, text: `${line(fenBefore, rec.bestPv)}${endsWith(settledOutcome(fenBefore, rec.bestPv, mover))}` });
  if (rec.secondPv.length && rec.secondPv[0] !== rec.played) rows.push({ label: `Second choice (${formatEval(rec.second)})`, spoiler: true, pv: rec.secondPv, text: `${line(fenBefore, rec.secondPv)}${endsWith(settledOutcome(fenBefore, rec.secondPv, mover))}` });
  const passing = (x) => line(x.fen, x.pv, 5);
  if (threat?.pv.length) rows.push({ label: `Next threat, if ${colorName(mover)} ignored the reply`, text: passing(threat) });
  if (prevented?.pv?.length) rows.push({ label: `What ${colorName(other(mover))} wanted before this move`, text: passing(prevented) });
  return rows;
}

/**
 * A hint in three steps for the side to move, from vague to explicit:
 * { goal, piece: {text, sq}, move: {text, from, to} }. res: engine result for fen.
 */
export function hintFor(fen, res) {
  const line = res.lines[0];
  const m = line && pvMoves(fen, [line.pv[0]])[0];
  if (!m) return null;
  const me = turnOf(fen);
  const out = lineOutcome(fen, line.pv, me);
  const ideas = allIdeas(fen, m, null, line.pv);
  const has = (k) => ideas.list.find((i) => i.key === k);
  const personal = (s) => s.replaceAll(`${colorName(me)}'s`, 'your').replaceAll(colorName(me), 'you');
  const inTrouble = hangingPieces(fen, me)[0];
  let goal;
  if (legalMoveCount(fen) === 1) goal = 'You only have one legal move.';
  else if (line.mate > 0) goal = `You have a forced mate in ${line.mate}. ${/[+#]/.test(m.san) ? 'Go through every check.' : 'The first move is a quiet one.'}`;
  else if (new Chess(fen).inCheck()) goal = `You're in check. Compare moving away, blocking and capturing${m.captured ? '; one of them wins something' : ''}.`;
  else if (has('fork')) goal = 'One of your pieces can attack two targets at once.';
  else if (has('discheck') || has('dblcheck')) goal = 'Moving one piece can uncover an attack from another.';
  else if (has('threatmate')) goal = 'You can create a threat of checkmate.';
  else if (m.captured && out.delta >= 1) goal = "Something of your opponent's isn't properly protected.";
  else if (out.delta >= 1) goal = `There is a tactic that wins ${materialPhrase(out.gained, out.lost, out.delta) || 'material'}. Look at checks, captures and threats.`;
  else if (inTrouble && (has('escape') || has('protect'))) goal = `Your ${NAME[inTrouble.type]} on ${inTrouble.sq} is under attack. How can you deal with that?`;
  else if (has('pin')) goal = 'You can pin a piece to something more valuable behind it.';
  else if (has('castle')) goal = 'Think about how safe your king is.';
  else if (m.captured) goal = 'Look at the captures on the board, and what the position is like after each.';
  else if (has('threat') || has('double')) goal = 'You can improve your position and make a threat at the same time.';
  else {
    const plan = planFor(fen, me, 1)[0];
    goal = has('develop') ? 'One of your pieces still needs to get into the game.' : plan ? `Your aim here is to ${plan}.` : 'No tactics here. Which of your pieces is doing the least?';
  }
  const why = joinPhrases(ideas.list.filter((i) => i.weight >= 10).slice(0, 2).map((i) => i.text));
  return {
    goal,
    piece: { text: `Look at your ${NAME[m.piece]} on ${m.from}.`, sq: m.from },
    move: { text: `${m.san} is the move${why ? `: it ${personal(why)}` : ''}.`, from: m.from, to: m.to },
  };
}

/** One sentence on what a move is for, or ''. */
export function moveIdeaText(fenBefore, move, prevMove, pov) {
  const s = joinPhrases(allIdeas(fenBefore, move, prevMove).list.filter((i) => i.weight >= 10).slice(0, 2).map((i) => i.text));
  return pov ? s.replaceAll(`${colorName(pov)}'s`, 'your').replaceAll(colorName(pov), 'you') : s;
}
