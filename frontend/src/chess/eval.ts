// Eval formatting helpers. Backend sends centipawns from White's POV; mate is
// encoded near +/-10000 (MATE_SCORE), so detect that range and show "M".

export const MATE_SCORE = 10000;
const MATE_BAND = MATE_SCORE - 1000; // anything beyond this is a mate score

export function isMate(cp: number): boolean {
  return Math.abs(cp) >= MATE_BAND;
}

// Human-readable eval string, always from White's POV: "+1.35", "-0.40", "M4".
export function formatEval(cp: number): string {
  if (isMate(cp)) {
    const movesToMate = MATE_SCORE - Math.abs(cp);
    const sign = cp > 0 ? '' : '-';
    return `${sign}M${Math.max(1, movesToMate)}`;
  }
  const pawns = cp / 100;
  const sign = pawns > 0 ? '+' : pawns < 0 ? '' : '';
  return `${sign}${pawns.toFixed(2)}`;
}

// Fraction of the eval bar that should be White (0..1). Clamped logistic so the
// bar saturates smoothly rather than pinning at tiny advantages.
export function whiteBarFraction(cp: number): number {
  if (isMate(cp)) return cp > 0 ? 1 : 0;
  // Same logistic constant the backend uses for win%.
  const k = 0.00368;
  const p = 1 / (1 + Math.exp(-k * cp));
  // Keep a sliver visible at extremes.
  return Math.min(0.97, Math.max(0.03, p));
}

/**
 * Forced-mate distance from the SIDE TO MOVE's point of view, or null.
 *
 * Positive = the side to move mates in N. Negative = it gets mated in N.
 * Zero = it is checkmated right now, so there is no sequence left to play out
 * (callers offering a "show the mate" action must treat 0 as nothing to show).
 *
 * The backend encodes a mate as `MATE_SCORE - distance` (see
 * `score_to_cp_white`), which is lossless, so cached analysis rows yield the
 * distance without needing a column of their own. Mirrors the Python helper
 * `engine.mate_in_from_cp`.
 */
export function mateInFromCp(cp: number, whiteToMove: boolean): number | null {
  if (!isMate(cp)) return null;
  const distance = MATE_SCORE - Math.abs(cp);
  const whiteMates = cp > 0;
  return whiteMates === whiteToMove ? distance : -distance;
}

/** Side to move for a FEN, read straight off the active-colour field. */
export function whiteToMoveFromFen(fen: string): boolean {
  return fen.split(' ')[1] !== 'b';
}

