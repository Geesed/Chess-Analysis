// Generates plain-English explanations for a move from engine lines + chess heuristics.
// Nothing here is a canned verdict: each sentence is built from what the move does on this board,
// what the engine's line leads to, and how that differs from the best line.
import {
  NAME, colorName, other, describeMove, lineOutcome, materialPhrase, pvMoves, formatLine,
  hangingPieces, isEarlyQueenMove, kingShieldPawnMove, legalMoveCount, Chess, turnOf,
} from './chessutil.js';
import { CLASSES, BAD, formatEval, mateFor } from './analyzer.js';
import { compareFacts, moveIdeas, planFor } from './position.js';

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

/** Tactical motifs and quieter ideas of a move, merged and ranked. */
function allIdeas(fenBefore, move, prevMove) {
  const desc = describeMove(fenBefore, move.lan);
  const { ideas, costs } = moveIdeas(fenBefore, move, prevMove);
  let motifs = desc ? desc.motifs : [];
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

const STANDING = [[90, 'a winning position'], [70, 'a clear advantage'], [58, 'a small edge'], [42, 'a roughly equal position'], [30, 'a slightly worse position'], [10, 'a difficult position'], [-1, 'a losing position']];
const standing = (wp) => STANDING.find(([min]) => wp >= min)[1];

/** The position a few moves down a line, once captures have settled. */
function settledFen(fen, pv, plies = 8) {
  const moves = pvMoves(fen, pv, plies + 3);
  let n = Math.min(plies, moves.length);
  while (n < moves.length && moves[n - 1].captured) n++;
  return n ? moves[n - 1].after : fen;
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

  const isBestMove = rec.played === rec.bestUci;
  const bestMoves = pvMoves(fenBefore, rec.bestPv, 8);
  const replyMoves = pvMoves(fenAfter, rec.replyPv, 8);
  const bestSan = bestMoves[0] ? bestMoves[0].san : null;
  const replySan = replyMoves[0] ? replyMoves[0].san : null;
  const played = allIdeas(fenBefore, move, prevMove);
  const best = isBestMove || !bestMoves[0] ? played : allIdeas(fenBefore, bestMoves[0], prevMove);
  const ideaText = (x, max, min) => personal(joinPhrases(x.list.filter((i) => i.weight >= min).slice(0, max).map((i) => i.text)));

  const playedOut = lineOutcome(fenBefore, [rec.played, ...rec.replyPv], mover);
  const bestOut = rec.bestPv.length ? lineOutcome(fenBefore, rec.bestPv, mover) : { delta: 0, gained: [], lost: [], moves: [] };
  const mBefore = mateFor(rec.bestEval, mover);
  const mAfter = mateFor(rec.afterEval, mover);

  const evalText = spoil ? `${formatEval(rec.bestEval)} → ${formatEval(rec.afterEval)}` : formatEval(rec.afterEval);
  const title = `${move.san} ${TITLE[cls]}`;
  const result = (extra = {}) => ({ title, cls, evalText, points, best: null, threat: null, theme: null, ...extra });
  const bestLine = () => (spoil && !isBestMove && bestSan ? { san: bestSan, line: formatLine(fenBefore, bestMoves) } : null);

  if (new Chess(fenAfter).isCheckmate()) {
    say(`checkmate: ${Who(mover)} ${verb(mover, 'win', 'wins')} the game.`);
    return result({ title: `${move.san} is checkmate!` });
  }

  /** Where the played line and the best line end up differently, for the mover. */
  const lineDiff = () => {
    if (isBestMove || !bestMoves.length || !replyMoves.length) return [];
    const n = Math.min(8, bestMoves.length, replyMoves.length + 1);
    return compareFacts(settledFen(fenBefore, rec.bestPv, n), settledFen(fenBefore, [rec.played, ...rec.replyPv], n), mover).filter((d) => d.effect <= -13);
  };
  /** "White ends up with an isolated pawn on d4" for something that only happens in the played line */
  const diffText = (d) =>
    d.appeared
      ? `${Who(d.owner)} ${verb(d.owner, 'end', 'ends')} up with ${personal(d.text)}`
      : d.owner === mover
        ? `${Who(mover)} ${verb(mover, 'miss', 'misses')} out on ${personal(d.text)}`
        : `${Who(opp)} ${verb(opp, 'avoid', 'avoids')} ${personal(d.text)}`;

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
    if (plan) say(`next on the list for ${Who(mover)}: ${plan}.`);
    if (spoil && !isBestMove && bestSan && rec.loss >= 2) say(`the engine slightly prefers ${bestSan}${ideaText(best, 1, 10) ? `, which ${ideaText(best, 1, 10)}` : ''}.`);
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
    if (mBefore > 0 && mAfter > mBefore + 0.5 && spoil) say(`${bestSan} was quicker, with mate in ${Math.ceil(mBefore)}; this takes ${Math.ceil(mAfter)}.`);
    else if (mAfter < 0) say(`${Who(opp)} ${verb(opp, 'have', 'has')} a forced mate whatever ${Who(mover)} ${verb(mover, 'play', 'plays')}${spoil && replySan ? `, starting with ${replySan}` : ''}.`);
    else if (mAfter > 0) say(`${Who(mover)} ${verb(mover, 'have', 'has')} a forced mate in ${Math.ceil(mAfter)}${spoil && replyMoves.length ? `: ${formatLine(fenAfter, replyMoves)}` : ''}.`);
    else if (mBefore > 0 && spoil) say(`there was a forced mate in ${Math.ceil(mBefore)} with ${bestSan}, but this keeps ${standing(rec.wpAfter)}.`);
    else if (playedOut.delta >= 1 && !/wins|forks|for free|takes back/.test(why)) {
      const mp = materialPhrase(playedOut.gained, playedOut.lost, playedOut.delta);
      if (mp) say(`it wins ${mp} by force${spoil ? `: ${formatLine(fenBefore, playedOut.moves)}` : ''}.`);
    }
    const stops = preventedText();
    if (stops && !/protects|out of danger/.test(why)) say(`${stops}.`);

    if (cls !== 'best' && cls !== 'great' && spoil && bestSan && rec.loss >= 1.5) {
      const d = lineDiff()[0];
      const bWhy = ideaText(best, 1, 12);
      say(`${bestSan} was a touch stronger${d ? `: after the move played, ${diffText(d)}` : bWhy && bWhy !== why ? `, as it ${bWhy}` : ''}.`);
    }
    if (points.length < 2) {
      const next = replyMoves[0] ? personal(joinPhrases(allIdeas(fenAfter, replyMoves[0], move).list.filter((i) => i.weight >= 12).slice(0, 1).map((i) => i.text))) : '';
      if (replySan && spoil) say(`expect ${replySan} next${next ? `, which ${next}` : ''}. That leaves ${Who(mover)} with ${standing(rec.wpAfter)}.`);
      const follow = spoil && replyMoves[1] && !why ? personal(joinPhrases(allIdeas(replyMoves[0].after, replyMoves[1], replyMoves[0]).list.filter((i) => i.weight >= 12).slice(0, 1).map((i) => i.text))) : '';
      if (follow) say(`the idea is to continue with ${replyMoves[1].san}, which ${follow}.`);
      const plan = spoil ? '' : planFor(fenAfter, mover, 1)[0];
      if (plan) say(`a good plan from here is to ${personal(plan)}.`);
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
    say(spoil ? `${Who(mover)} had a forced mate in ${Math.ceil(mBefore)}: ${formatLine(fenBefore, bestMoves)}.` : `there was a forced mate in ${Math.ceil(mBefore)} here. Look at every check.`);
    theme = 'missedMate';
  }

  // 3. Losing material
  if (!theme && playedOut.delta <= -1 && playedOut.delta < bestOut.delta - 0.5) {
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

  // 4. Missing a tactic / material win
  let mentionedBest = theme === 'missedMate';
  if (bestOut.delta >= 1 && bestOut.delta - playedOut.delta >= 1.5 && !mentionedBest) {
    const mp = materialPhrase(bestOut.gained, bestOut.lost, bestOut.delta);
    const bWhy = personal(motifText(describeMove(fenBefore, rec.bestUci), 1, 30));
    if (spoil) say(`${Who(mover)} could have played ${bestSan}, which ${[bWhy, mp && !/for free/.test(bWhy) ? `wins ${mp}` : ''].filter(Boolean).join(' and ') || 'wins material'}: ${formatLine(fenBefore, bestOut.moves)}.`);
    else say(`there was a way to win ${mp || 'material'} here.`);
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
      say(`${lead}it allows ${replySan}, which threatens ${what}.${spoil && replyMoves[1] ? ` ${cap(Who(mover))} ${verb(mover, 'have', 'has')} to respond, and ${replyMoves[1].san} is the best try.` : ''}`);
      theme = 'threat';
    }
  }

  // 6. What gets worse in the position: first what the move itself does, then where the lines lead
  if (!theme) {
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
    const diffs = lineDiff().filter((d) => !cost || d.type !== cost.key).slice(0, cost ? 1 : 2);
    if (diffs.length) {
      say(`if play goes on ${formatLine(fenAfter, replyMoves.slice(0, 4))}, ${joinPhrases(diffs.map((d, i) => (i && d.appeared && diffs[0].appeared && d.owner === diffs[0].owner ? personal(d.text) : diffText(d))))}${spoil ? `, compared with ${bestSan}` : ''}.`);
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
      say(`it also moves a pawn that was sheltering the king, which can't be undone.`);
      theme ||= 'king';
    }
  }

  if (!theme) {
    if (replySan) say(`nothing is lost at once, but ${replySan} is a strong answer${replyMoves[2] ? `, with ideas like ${replyMoves[2].san} to follow` : ''}.`);
    theme = 'quiet';
  }

  // 7. What was better, and why
  if (!mentionedBest && spoil && bestSan) {
    const bWhy = ideaText(best, 2, 10);
    const helped = preventedText();
    say(`better was ${bestSan}${bWhy ? `, which ${bWhy}` : helped ? `. ${cap(helped)}` : ''}.`);
  }
  // 8. How much it matters
  const [was, now] = [standing(rec.wpBefore), standing(rec.wpAfter)];
  if (was !== now) say(`it turns ${was} into ${now}.`);
  else if (rec.wpBefore >= 90) say(`${Who(mover)} ${verb(mover, 'are', 'is')} still winning, so the slip isn't costly.`);

  return result({ points, best: bestLine(), threat: replySan ? { san: replySan, line: formatLine(fenAfter, replyMoves) } : null, theme });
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
  const ideas = allIdeas(fen, m, null);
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
