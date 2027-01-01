// Shared react-chessboard styling so the analyzer and the puzzle trainer look
// identical.

/** A board square-colour pairing, chess.com-style. */
export interface BoardTheme {
  label: string;
  light: string;
  dark: string;
}

// Square colours only — react-chessboard takes these as props, not CSS, so they
// live here rather than in styles.css. "green" reproduces the original board.
// Adding a theme is purely a matter of adding a light/dark pair here: the
// Settings picker, the preview, and both boards all read from this map.
export const BOARD_THEMES: Record<string, BoardTheme> = {
  green: { label: 'Green', light: '#ebecd0', dark: '#779556' },
  brown: { label: 'Brown / Wood', light: '#f0d9b5', dark: '#b58863' },
  blue: { label: 'Blue', light: '#dee3e6', dark: '#8ca2ad' },
  gray: { label: 'Gray', light: '#dcdcdc', dark: '#909090' },
  purple: { label: 'Purple', light: '#e6e0ee', dark: '#8878b0' },
  tournament: { label: 'Tournament', light: '#e3e8e4', dark: '#4e7d74' },
  walnut: { label: 'Walnut', light: '#e4cca9', dark: '#8a5a3b' },
  ice: { label: 'Ice', light: '#e8f1f7', dark: '#6f9bc0' },
  charcoal: { label: 'Charcoal', light: '#b8b8b8', dark: '#595959' },
  coral: { label: 'Coral', light: '#f6e2dc', dark: '#c6756a' },
};

export const DEFAULT_BOARD_THEME = 'green';

/** Resolve a stored theme name, falling back to the default if unknown. */
export function boardTheme(name: string | undefined): BoardTheme {
  return BOARD_THEMES[name ?? ''] ?? BOARD_THEMES[DEFAULT_BOARD_THEME];
}

/** The two square styles react-chessboard expects, for a theme name. */
export function squareStylesFor(name: string | undefined): {
  light: { backgroundColor: string };
  dark: { backgroundColor: string };
} {
  const theme = boardTheme(name);
  return {
    light: { backgroundColor: theme.light },
    dark: { backgroundColor: theme.dark },
  };
}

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

// The optional second-best arrow. Amber, chosen to stay clearly distinct from
// the teal best-move arrow on every board theme — a blue would collide with the
// Blue and Ice boards, and a red would read as "mistake".
export const SECOND_BEST_ARROW_COLOR = 'rgba(232, 164, 42, 0.85)';

// Fallback animation duration (ms) when settings have not loaded yet. The
// effective value comes from the user's "Board animation speed" setting.
export const ANIMATION_MS = 220;
