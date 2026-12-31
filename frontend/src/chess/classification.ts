// Colour/label mapping for move classifications.
//
// Labels are chess.com's exact wording. Colours echo chess.com's associations
// (teal Brilliant, blue Great, green Best/Excellent, grey Good, brown Book,
// yellow/orange/red error ladder). The glyph for each label is drawn by
// `components/ClassificationIcon.tsx` as original SVG — no chess.com assets.
import type { Classification } from '../api/types';

export interface ClassStyle {
  label: string;
  color: string; // badge fill
  text: string; // glyph colour on that fill
}

export const CLASS_STYLES: Record<Exclude<Classification, ''>, ClassStyle> = {
  Brilliant: { label: 'Brilliant', color: '#1baca6', text: '#ffffff' },
  Great: { label: 'Great', color: '#5c8bb0', text: '#ffffff' },
  Best: { label: 'Best', color: '#81b64c', text: '#ffffff' },
  Excellent: { label: 'Excellent', color: '#95bb4a', text: '#ffffff' },
  Good: { label: 'Good', color: '#96af8b', text: '#ffffff' },
  Book: { label: 'Book', color: '#a88865', text: '#ffffff' },
  Inaccuracy: { label: 'Inaccuracy', color: '#f7c631', text: '#4a3a06' },
  Mistake: { label: 'Mistake', color: '#e58f2a', text: '#ffffff' },
  Miss: { label: 'Miss', color: '#ee6b55', text: '#ffffff' },
  Blunder: { label: 'Blunder', color: '#ca3431', text: '#ffffff' },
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
