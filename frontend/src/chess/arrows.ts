import type { Arrow, Square } from 'react-chessboard/dist/chessboard/types';
import { BEST_MOVE_ARROW_COLOR, SECOND_BEST_ARROW_COLOR } from './boardTheme';

// Suggestion arrows for the engine's top two moves, shared by the analyzer and
// the puzzle page so both boards draw them the same way.
//
// Arrow squares are absolute; react-chessboard maps them through the current
// board orientation, so a flipped board needs no special handling here.

// Accepts only well-formed algebraic squares, so the cast to the library's
// `Square` literal union below is safe for values coming off the wire.
const SQUARE_PATTERN = /^[a-h][1-8]$/;

/** Turn a UCI move ("e2e4", "e7e8q") into a board arrow, or null if unusable. */
export function arrowFromUci(uci: string, color: string): Arrow | null {
  if (uci.length < 4) return null;
  const from = uci.slice(0, 2);
  const to = uci.slice(2, 4);
  if (!SQUARE_PATTERN.test(from) || !SQUARE_PATTERN.test(to)) return null;
  return [from as Square, to as Square, color];
}

/**
 * Build the best / second-best arrow pair for one position.
 *
 * Callers decide WHICH moves apply to the board they are showing (and pass ""
 * to suppress an arrow, e.g. while an engine request is in flight); the display
 * rules live here: honour the user's toggles, and never draw the second-best
 * arrow on top of an identical best-move arrow.
 */
export function suggestionArrows(
  bestUci: string,
  secondUci: string,
  prefs: { bestArrow: boolean; secondBestArrow: boolean },
): Arrow[] {
  const arrows: Arrow[] = [];
  if (prefs.bestArrow && bestUci) {
    const arrow = arrowFromUci(bestUci, BEST_MOVE_ARROW_COLOR);
    if (arrow) arrows.push(arrow);
  }
  // Drawn second so it layers over the best arrow if they share a square.
  if (prefs.secondBestArrow && secondUci && secondUci !== bestUci) {
    const arrow = arrowFromUci(secondUci, SECOND_BEST_ARROW_COLOR);
    if (arrow) arrows.push(arrow);
  }
  return arrows;
}
