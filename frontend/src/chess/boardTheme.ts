// Shared react-chessboard styling so the analyzer and the puzzle trainer look
// identical. The square colours are the familiar green/cream pairing used by
// chess.com's default board.
export const LIGHT_SQUARE = { backgroundColor: '#ebecd0' };
export const DARK_SQUARE = { backgroundColor: '#779556' };

export const BOARD_STYLE: Record<string, string | number> = {
  borderRadius: '4px',
  boxShadow: '0 2px 10px rgba(0, 0, 0, 0.18)',
};

// Translucent yellow-green wash chess.com uses to mark the last move.
export const LAST_MOVE_HIGHLIGHT: Record<string, string | number> = {
  backgroundColor: 'rgba(255, 255, 51, 0.45)',
};

// Colour of the "best move" suggestion arrow, in chess.com's teal-green.
export const BEST_MOVE_ARROW_COLOR = 'rgba(26, 170, 134, 0.85)';

// How long react-chessboard animates a programmatic position change (ms).
// Puzzle replies rely on this to slide instead of teleport.
export const ANIMATION_MS = 220;
