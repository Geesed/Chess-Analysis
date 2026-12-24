// Clock times from a PGN's [%clk h:mm:ss] comments.

/** Returns { clocks: [seconds left after each move, or null] | null, tc: { base, inc } | null } */
export function parseClocks(chess, moves, headers) {
  const byFen = new Map();
  for (const { fen, comment } of chess.getComments()) {
    const m = comment && comment.match(/\[%clk\s+(\d+):(\d+):(\d+(?:\.\d+)?)\]/);
    if (m) byFen.set(fen, +m[1] * 3600 + +m[2] * 60 + +m[3]);
  }
  const clocks = moves.map((m) => (byFen.has(m.after) ? byFen.get(m.after) : null));
  if (!clocks.some((c) => c != null)) return { clocks: null, tc: null };
  const t = (headers.TimeControl || '').match(/^(\d+)(?:\+(\d+(?:\.\d+)?))?/);
  return { clocks, tc: t ? { base: +t[1], inc: +(t[2] || 0) } : null };
}

/** Seconds spent on move i, or null when the PGN doesn't say. */
export function timeSpent(clocks, tc, i) {
  if (!clocks || clocks[i] == null) return null;
  const prev = i >= 2 ? clocks[i - 2] : tc ? tc.base : null;
  if (prev == null) return null;
  return Math.max(0, prev - clocks[i] + (tc ? tc.inc : 0));
}
