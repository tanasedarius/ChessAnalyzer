import type { Classification } from '../api/types';
import { ClassificationIcon, ICON_SIZE } from './ClassificationIcon';

// chess.com-style classification badge pinned to the top-right corner of the
// square a move landed on. Positioned in percentages over the board wrapper so
// it scales with the board, and mirrored when the board is flipped.
const BADGE_PX = ICON_SIZE.board;

export function MoveBadgeOverlay({
  square,
  classification,
  flipped,
}: {
  square: string;
  classification: Classification;
  flipped: boolean;
}) {
  if (!classification || square.length < 2) return null;

  const file = square.charCodeAt(0) - 'a'.charCodeAt(0); // a..h -> 0..7
  const rank = Number(square[1]) - 1; // 1..8 -> 0..7
  if (Number.isNaN(rank) || file < 0 || file > 7 || rank < 0 || rank > 7) {
    return null;
  }

  // Column/row of the square as drawn, accounting for orientation.
  const col = flipped ? 7 - file : file;
  const row = flipped ? rank : 7 - rank;

  return (
    <div
      style={{
        position: 'absolute',
        // Centre the badge on the square's top-right corner.
        left: `calc(${(col + 1) * 12.5}% - ${BADGE_PX / 2}px)`,
        top: `calc(${row * 12.5}% - ${BADGE_PX / 2}px)`,
        pointerEvents: 'none',
        zIndex: 3,
        filter: 'drop-shadow(0 1px 2px rgba(0,0,0,0.35))',
      }}
    >
      <ClassificationIcon classification={classification} size={BADGE_PX} />
    </div>
  );
}
