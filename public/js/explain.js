// Generates plain-English explanations for a move from engine data + chess heuristics.
import {
  NAME, VAL, colorName, other, describeMove, lineOutcome, materialPhrase, pvMoves, formatLine,
  hangingPieces, isEarlyQueenMove, kingShieldPawnMove, sanOf, Chess,
} from './chessutil.js';
import { CLASSES, BAD, formatEval, mateFor } from './analyzer.js';

const TITLE = {
  brilliant: 'is brilliant!!', great: 'is a great move!', best: 'is the best move', excellent: 'is excellent',
  good: 'is good', book: 'is a book move', forced: 'is forced', inaccuracy: 'is an inaccuracy', mistake: 'is a mistake',
  miss: 'is a missed opportunity', blunder: 'is a blunder',
};

const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s);

function joinPhrases(arr) {
  if (arr.length <= 1) return arr[0] || '';
  return arr.slice(0, -1).join(', ') + ' and ' + arr[arr.length - 1];
}

/** Pick the best 1-2 motif phrases from a describeMove() result. */
function motifText(desc, max = 2, minWeight = 0) {
  if (!desc) return '';
  const seen = new Set();
  const picked = [];
  for (const m of desc.motifs) {
    if (m.weight < minWeight) continue;
    // avoid saying "gives check" next to "forks the king..."
    if (m.key === 'check' && desc.motifs.some((x) => x.key === 'fork')) continue;
    if (seen.has(m.key)) continue;
    seen.add(m.key);
    picked.push(m.text);
    if (picked.length >= max) break;
  }
  return joinPhrases(picked);
}

/**
 * Build an explanation for one move.
 * Returns { title, cls, evalText, points: [string], best: {san, line} | null, threat: {san, line} | null }
 */
export function explainMove({ fenBefore, move, rec, prev, threat }) {
  const mover = move.color;
  const you = colorName(mover);
  const them = colorName(other(mover));
  const fenAfter = move.after;
  const cls = rec.cls;
  const info = CLASSES[cls];
  const points = [];

  const playedDesc = describeMove(fenBefore, rec.played);
  const isBestMove = rec.played === rec.bestUci;
  const bestDesc = !isBestMove && rec.bestUci ? describeMove(fenBefore, rec.bestUci) : playedDesc;
  const bestMoves = pvMoves(fenBefore, rec.bestPv, 8);
  const replyMoves = pvMoves(fenAfter, rec.replyPv, 8);
  const bestSan = bestMoves[0] ? bestMoves[0].san : null;
  const replySan = replyMoves[0] ? replyMoves[0].san : null;
  const replyDesc = rec.replyPv[0] ? describeMove(fenAfter, rec.replyPv[0]) : null;

  const playedOut = lineOutcome(fenBefore, [rec.played, ...rec.replyPv], mover);
  const bestOut = rec.bestPv.length ? lineOutcome(fenBefore, rec.bestPv, mover) : { delta: 0, gained: [], lost: [] };

  const mBefore = mateFor(rec.bestEval, mover);
  const mAfter = mateFor(rec.afterEval, mover);

  const evalText = `${formatEval(rec.bestEval)} → ${formatEval(rec.afterEval)}`;
  const title = `${move.san} ${TITLE[cls]}`;

  // ------------------------------------------------------------ game over
  if (new Chess(fenAfter).isCheckmate()) {
    points.push(`Checkmate — ${you} wins the game.`);
    return { title: `${move.san} is checkmate!`, cls, evalText, points, best: null, threat: null };
  }

  if (cls === 'forced') {
    points.push('This was the only legal move.');
    return { title: `${move.san} is forced`, cls, evalText, points, best: null, threat: null };
  }

  // ------------------------------------------------------------ book moves
  if (cls === 'book') {
    points.push(`A standard opening move — this position is well-known theory${rec.book ? `: ${rec.book.name} (${rec.book.eco})` : ''}.`);
    const why = motifText(playedDesc, 2, 10);
    if (why) points.push(`${cap(why)}.`);
    if (!isBestMove && bestSan) points.push(`The engine's slight preference here is ${bestSan}, but both are fine.`);
    return { title, cls, evalText, points, best: null, threat: null };
  }

  // ------------------------------------------------------------ good moves
  if (!BAD.has(cls)) {
    if (cls === 'brilliant' && rec.sac) {
      const what = `${NAME[rec.sac.type]} on ${rec.sac.sq}`;
      if (mAfter > 0) points.push(`A brilliant sacrifice! You offer your ${what}, but taking it leads to a forced mate in ${Math.ceil(mAfter)}.`);
      else points.push(`A brilliant sacrifice! Your ${what} can be taken, but the engine shows ${you} is better off for it — the compensation is worth more than the material.`);
    } else if (cls === 'great') {
      const secondTxt = rec.second ? ` (the next-best move would only give ${formatEval(rec.second)})` : '';
      points.push(`The only good move in the position — every alternative is clearly worse${secondTxt}.`);
    } else if (cls === 'best') {
      points.push("This is the engine's top choice.");
    } else if (cls === 'excellent') {
      points.push(`Almost as strong as the best move, ${bestSan}.`);
    } else if (cls === 'good') {
      points.push(`A reasonable move, though ${bestSan} was a bit more precise.`);
    }

    if (mAfter > 0 && mAfter < 1) {
      /* checkmate handled above */
    } else if (mAfter > 0 && cls !== 'brilliant') {
      points.push(`It keeps a forced mate in ${Math.ceil(mAfter)}.`);
    } else if (mBefore > 0 && !(mAfter > 0)) {
      points.push(`(There was a forced mate in ${Math.ceil(mBefore)} with ${bestSan}.)`);
    }

    const why = motifText(playedDesc, 2, 10);
    if (why) points.push(`${cap(why)}.`);
    if (playedOut.delta >= 1 && !/wins|forks|for free/.test(why)) {
      const mp = materialPhrase(playedOut.gained, playedOut.lost, playedOut.delta);
      if (mp) points.push(`By force it wins ${mp}: ${formatLine(fenBefore, playedOut.moves)}.`);
    }
    if (!why && playedOut.delta < 1) {
      // explain what it prevents
      if (replyDesc) {
        const hang = hangingPieces(fenBefore, mover);
        if (hang.length && !hangingPieces(fenAfter, mover).some((h) => h.sq === hang[0].sq && h.type === hang[0].type))
          points.push(`It deals with the threat to your ${NAME[hang[0].type]} on ${hang[0].sq}.`);
      }
      if (points.length < 2) {
        const state = rec.wpAfter > 60 ? 'keeps your advantage' : rec.wpAfter < 40 ? 'holds things together' : 'keeps the balance';
        points.push(`It ${state} (${formatEval(rec.afterEval)}).`);
      }
    }

    return {
      title, cls, evalText, points,
      best: !isBestMove && bestSan ? { san: bestSan, line: formatLine(fenBefore, bestMoves) } : null,
      threat: null,
    };
  }

  // ------------------------------------------------------------ bad moves
  let explained = false;

  if (cls === 'miss' && prev) {
    points.push(`${them}'s last move was a mistake, but this doesn't punish it.`);
  }

  // 1. Walking into mate
  if (mAfter < 0) {
    points.push(`This allows ${them} a forced mate in ${Math.ceil(-mAfter)}: ${formatLine(fenAfter, replyMoves)}.`);
    explained = true;
  }

  // 2. Missing a mate
  if (!explained && mBefore > 0 && !(mAfter > 0)) {
    points.push(`You had a forced mate in ${Math.ceil(mBefore)} starting with ${bestSan}.`);
    explained = true;
  }

  // 3. Losing material
  if (!explained && playedOut.delta <= -1 && playedOut.delta < bestOut.delta - 0.5) {
    const lostPhrase = materialPhrase(playedOut.lost, playedOut.gained, -playedOut.delta) || 'material';
    const hangNow = hangingPieces(fenAfter, mover);
    const target = hangNow.find((h) => replyMoves[0] && h.sq === replyMoves[0].to);
    const replyWhy = motifText(replyDesc, 1, 30);
    const alreadyThreatened = target && target.sq !== move.to && hangingPieces(fenBefore, mover).some((h) => h.sq === target.sq);
    if (alreadyThreatened && !replyWhy.startsWith('forks')) {
      points.push(
        `This ignores the threat to your ${NAME[target.type]} on ${target.sq} — ${them} takes it with ${replySan}, and you end up losing ${lostPhrase}.`
      );
    } else if (target && !replyWhy.startsWith('forks')) {
      const which = target.sq === move.to ? `the ${NAME[target.type]} you just moved` : `your ${NAME[target.type]} on ${target.sq}`;
      points.push(
        `This leaves ${which} ${target.defended ? 'insufficiently defended' : 'undefended'} — ${them} can take it with ${replySan}, and you end up losing ${lostPhrase}.`
      );
    } else if (replyWhy) {
      points.push(`It allows ${replySan}, which ${replyWhy}. You end up losing ${lostPhrase}.`);
    } else {
      points.push(`After ${replySan}, you end up losing ${lostPhrase}: ${formatLine(fenAfter, playedOut.moves.slice(1))}.`);
    }
    explained = true;
  }

  // 4. Missing a tactic / material win
  if (bestOut.delta >= 1 && bestOut.delta - playedOut.delta >= 1.5) {
    const mp = materialPhrase(bestOut.gained, bestOut.lost, bestOut.delta);
    const bWhy = motifText(bestDesc, 1, 30);
    points.push(
      `You missed ${bestSan}, which ${[bWhy, mp ? `wins ${mp}` : ''].filter(Boolean).join(' and ') || 'wins material'}: ${formatLine(fenBefore, bestOut.moves)}.`
    );
    explained = true;
  }

  // 5. The opponent's reply sets up a threat (found by the engine: what they'd play if you passed)
  if (!explained && threat && threat.pv.length && replySan) {
    const tMoves = pvMoves(threat.fen, threat.pv, 8);
    const tSan = tMoves[0] ? tMoves[0].san : null;
    const defence = replyMoves[1] ? replyMoves[1].san : null;
    const defenceTxt = defence
      ? ` Your best defence is ${defence}, but you're still worse off than after ${bestSan}.`
      : '';
    if (threat.mate > 0 && tSan) {
      points.push(`It allows ${replySan}, which threatens mate: ${tMoves.slice(0, threat.mate * 2 - 1).map((m) => m.san).join(' ')}.${defenceTxt}`);
      explained = true;
    } else if (tSan) {
      const tOut = lineOutcome(threat.fen, threat.pv, other(mover));
      if (tOut.delta >= 2) {
        const tWhy = motifText(describeMove(threat.fen, threat.pv[0]), 1, 30);
        const mp = materialPhrase(tOut.gained, tOut.lost, tOut.delta) || 'material';
        points.push(`It allows ${replySan}, which threatens ${tSan}${tWhy ? ` (it ${tWhy})` : ''}, winning ${mp}.${defenceTxt}`);
        explained = true;
      }
    }
  }

  // 6. Opponent gets a strong (non-material) reply
  if (!explained && replyDesc) {
    const replyWhy = motifText(replyDesc, 2, 25);
    if (replyWhy) {
      points.push(`It allows ${replySan}, which ${replyWhy}.`);
      explained = true;
    }
  }

  // 7. General principles — only when nothing concrete was found
  const hints = [];
  if (!explained) {
  if (isEarlyQueenMove(move, fenBefore)) hints.push('Bringing the queen out this early lets your opponent gain time by attacking it.');
  if (move.piece === 'k' && !/O-O/.test(move.san) && (+fenBefore.split(' ')[5] || 1) < 20 && /[KQkq]/.test(fenBefore.split(' ')[2]))
    hints.push('Moving the king gives up your right to castle and leaves it more exposed.');
  if (kingShieldPawnMove(move, fenBefore)) hints.push("Pushing a pawn in front of your castled king weakens its shelter.");
  if (move.piece === 'n' && /^[ah]/.test(move.to)) hints.push('A knight on the rim controls fewer squares.');
  if (move.piece === 'p' && !move.captured && (+fenBefore.split(' ')[5] || 1) <= 10 && /^[abgh]/.test(move.to) && rec.loss >= 5 && !hints.length)
    hints.push('Flank pawn moves in the opening usually do less than developing a piece or fighting for the center.');
  }
  points.push(...hints.map((h) => `General principle: ${h}`));

  // 8. What the engine wanted instead
  if (bestSan && !/You missed/.test(points.join(' '))) {
    const bWhy = motifText(bestDesc, 2, 10);
    points.push(`Better was ${bestSan}${bWhy ? `, which ${bWhy}` : ''}.`);
  }

  if (!explained && !hints.length) {
    const drop = Math.round(rec.loss);
    points.push(
      `There is no immediate tactic, but the position gets noticeably worse (your winning chances drop by about ${drop}%). Compare the lines below to see the difference.`
    );
  }

  return {
    title, cls, evalText, points,
    best: bestSan ? { san: bestSan, line: formatLine(fenBefore, bestMoves) } : null,
    threat: replySan ? { san: replySan, line: formatLine(fenAfter, replyMoves) } : null,
  };
}

export { sanOf, VAL };
