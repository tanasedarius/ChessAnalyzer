// Visual mapping for move classifications — colors/icons chosen to echo
// chess.com's trainer UI. Labels themselves match chess.com exactly.
import type { Classification } from '../api/types';

export interface ClassStyle {
  label: string;
  symbol: string; // short glyph shown on the move
  color: string; // badge background
  text: string; // badge text color
}

export const CLASS_STYLES: Record<Exclude<Classification, ''>, ClassStyle> = {
  Brilliant: { label: 'Brilliant', symbol: '!!', color: '#1baca6', text: '#fff' },
  Great: { label: 'Great', symbol: '!', color: '#5c8bb0', text: '#fff' },
  Best: { label: 'Best', symbol: '★', color: '#95bb4a', text: '#fff' },
  Excellent: { label: 'Excellent', symbol: '✓', color: '#96bc4b', text: '#fff' },
  Good: { label: 'Good', symbol: '✓', color: '#a8a8a8', text: '#fff' },
  Book: { label: 'Book', symbol: '📖', color: '#a88865', text: '#fff' },
  Inaccuracy: { label: 'Inaccuracy', symbol: '?!', color: '#f0c15c', text: '#3a2f10' },
  Mistake: { label: 'Mistake', symbol: '?', color: '#e58f2a', text: '#fff' },
  Miss: { label: 'Miss', symbol: '✗', color: '#d36b4b', text: '#fff' },
  Blunder: { label: 'Blunder', symbol: '??', color: '#ca3431', text: '#fff' },
};

export function classStyle(c: Classification): ClassStyle | null {
  if (!c) return null;
  return CLASS_STYLES[c] ?? null;
}

// Order for the summary panel.
export const CLASS_ORDER: Exclude<Classification, ''>[] = [
  'Brilliant',
  'Great',
  'Best',
  'Excellent',
  'Good',
  'Book',
  'Inaccuracy',
  'Mistake',
  'Miss',
  'Blunder',
];
