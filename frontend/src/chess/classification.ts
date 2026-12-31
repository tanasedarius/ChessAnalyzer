// Colour/label mapping for move classifications.
//
// Labels are chess.com's exact wording. Colours echo chess.com's associations
// (teal Brilliant, blue Great, green Best/Excellent, grey Good, brown Book,
// yellow/orange/red error ladder) but are brightened for the dark theme so the
// badges and graph dots stay vivid and legible against dark panels. `text` is
// the glyph colour, chosen dark on the bright yellows/greens and light
// elsewhere to keep the glyph readable inside the badge.
import type { Classification } from '../api/types';

export interface ClassStyle {
  label: string;
  color: string; // badge fill
  text: string; // glyph colour on that fill
}

export const CLASS_STYLES: Record<Exclude<Classification, ''>, ClassStyle> = {
  Brilliant: { label: 'Brilliant', color: '#26c6bd', text: '#06302d' },
  Great: { label: 'Great', color: '#6aa9e0', text: '#07243b' },
  Best: { label: 'Best', color: '#95bb4a', text: '#16240a' },
  Excellent: { label: 'Excellent', color: '#a8cc5c', text: '#1a2a0b' },
  Good: { label: 'Good', color: '#b4bda6', text: '#22271b' },
  Book: { label: 'Book', color: '#c7a87d', text: '#2e2213' },
  Inaccuracy: { label: 'Inaccuracy', color: '#ffd53d', text: '#3d2f04' },
  Mistake: { label: 'Mistake', color: '#ff9d3d', text: '#3d2104' },
  Miss: { label: 'Miss', color: '#ff7f63', text: '#3d1105' },
  Blunder: { label: 'Blunder', color: '#fa5350', text: '#3d0b0a' },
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

// Classifications worth marking on the eval graph (B3) — the error ladder.
export const GRAPH_MARKED: Exclude<Classification, ''>[] = [
  'Inaccuracy',
  'Mistake',
  'Miss',
  'Blunder',
];
