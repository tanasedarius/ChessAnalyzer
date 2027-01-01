// Original SVG icon set for move classifications.
//
// These are drawn from scratch here — no chess.com artwork is copied or
// embedded. They deliberately echo the same visual LANGUAGE (a filled circular
// badge carrying a short glyph, with chess.com's colour associations: teal for
// Brilliant, blue for Great, green for Best/Excellent, grey for Good, brown for
// Book, yellow/orange/red for the error ladder) so the UI reads familiarly.
import type { Classification } from '../api/types';
import { CLASS_STYLES } from '../chess/classification';

/**
 * Central sizes for the classification badges, in px.
 *
 * Deliberately prominent — these are the thing the eye goes to when scanning a
 * game, and at the old 14-16px they read as decoration rather than information.
 * Kept here rather than at each call site so the set stays consistent.
 */
export const ICON_SIZE = {
  /** Beside each SAN in the move list. */
  list: 22,
  /** Overlaid on the board square a move landed on — the most prominent one. */
  board: 34,
  /** Legend rows in the summary panel and the Info page. */
  summary: 22,
  /** Inline with the under-board move readout. */
  inline: 26,
  /** Inside a compact chip, e.g. a variation move. */
  compact: 19,
} as const;

type Glyph =
  | { kind: 'text'; text: string }
  | { kind: 'check' }
  | { kind: 'star' }
  | { kind: 'book' }
  | { kind: 'cross' };

// Which glyph each classification draws inside its badge.
const GLYPHS: Record<Exclude<Classification, ''>, Glyph> = {
  Brilliant: { kind: 'text', text: '!!' },
  Great: { kind: 'text', text: '!' },
  Best: { kind: 'star' },
  Excellent: { kind: 'check' },
  Good: { kind: 'check' },
  Book: { kind: 'book' },
  Inaccuracy: { kind: 'text', text: '?!' },
  Mistake: { kind: 'text', text: '?' },
  Miss: { kind: 'cross' },
  Blunder: { kind: 'text', text: '??' },
};

function GlyphShape({ glyph, fg }: { glyph: Glyph; fg: string }) {
  switch (glyph.kind) {
    case 'text':
      return (
        <text
          x={12}
          y={12.5}
          textAnchor="middle"
          dominantBaseline="central"
          fill={fg}
          fontSize={glyph.text.length > 1 ? 12 : 14}
          fontWeight={900}
          fontFamily="'Segoe UI', system-ui, sans-serif"
        >
          {glyph.text}
        </text>
      );
    case 'check':
      return (
        <polyline
          points="6.5,12.5 10.3,16.3 17.5,8.2"
          fill="none"
          stroke={fg}
          strokeWidth={2.6}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      );
    case 'star':
      return (
        <path
          d="M12 5.2l2.07 4.46 4.68.6-3.45 3.3.9 4.74L12 15.95l-4.2 2.35.9-4.74-3.45-3.3 4.68-.6z"
          fill={fg}
        />
      );
    case 'book':
      return (
        <g fill="none" stroke={fg} strokeWidth={1.9} strokeLinejoin="round">
          <path d="M12 7.6v9.2" strokeLinecap="round" />
          <path d="M12 7.6C10.6 6.6 8.9 6.3 6.4 6.5v8.9c2.5-.2 4.2.1 5.6 1.1" />
          <path d="M12 7.6c1.4-1 3.1-1.3 5.6-1.1v8.9c-2.5-.2-4.2.1-5.6 1.1" />
        </g>
      );
    case 'cross':
      return (
        <g stroke={fg} strokeWidth={2.6} strokeLinecap="round">
          <line x1={8} y1={8} x2={16} y2={16} />
          <line x1={16} y1={8} x2={8} y2={16} />
        </g>
      );
  }
}

/** A circular classification badge. `size` is the rendered pixel box. */
export function ClassificationIcon({
  classification,
  size = 18,
  title,
}: {
  classification: Classification;
  size?: number;
  title?: string;
}) {
  if (!classification) return null;
  const style = CLASS_STYLES[classification];
  const glyph = GLYPHS[classification];
  if (!style || !glyph) return null;

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      role="img"
      aria-label={style.label}
      style={{ display: 'block', flex: 'none' }}
    >
      {title !== undefined && <title>{title || style.label}</title>}
      {/* The ring keeps the pale fills (Good, Excellent) from bleeding into a
          light theme's white cards. Its colour is a theme token, so each theme
          decides how pronounced the edge needs to be. */}
      <circle
        cx={12}
        cy={12}
        r={11}
        fill={style.color}
        stroke="var(--badge-ring)"
        strokeWidth={1}
      />
      <GlyphShape glyph={glyph} fg={style.text} />
    </svg>
  );
}
