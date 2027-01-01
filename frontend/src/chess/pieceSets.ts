// Selectable piece sets, backed by SVGs bundled under assets/pieces/<set>/.
//
// Every bundled set is redistributable under a clearly stated open licence; see
// PIECE_SETS below, the README, and the Info page for per-set attribution. None
// of chess.com's artwork is used.
//
// Adding a set is two steps: drop `assets/pieces/<name>/{w,b}{K,Q,R,B,N,P}.svg`
// in, and add an entry to PIECE_SETS. The glob below picks the files up.
import { createElement } from 'react';
import type {
  CustomPieces,
  Piece,
} from 'react-chessboard/dist/chessboard/types';

/** Sentinel for react-chessboard's own built-in pieces. */
export const DEFAULT_PIECE_SET = 'default';

export interface PieceSetInfo {
  label: string;
  /** Empty for the built-in set, which bundles no files of ours. */
  author: string;
  license: string;
  licenseUrl: string;
  source: string;
}

export const PIECE_SETS: Record<string, PieceSetInfo> = {
  [DEFAULT_PIECE_SET]: {
    label: 'Default',
    author: 'react-chessboard',
    license: 'MIT',
    licenseUrl: 'https://github.com/Clariity/react-chessboard/blob/main/LICENSE',
    source: 'Built into react-chessboard',
  },
  cburnett: {
    label: 'Cburnett',
    author: 'Colin M.L. Burnett',
    license: 'CC BY-SA 3.0',
    licenseUrl: 'https://creativecommons.org/licenses/by-sa/3.0/',
    source: 'https://commons.wikimedia.org/wiki/Category:SVG_chess_pieces',
  },
  chessnut: {
    label: 'Chessnut',
    author: 'Alexis Luengas',
    license: 'Apache-2.0',
    licenseUrl:
      'https://github.com/LexLuengas/chessnut-pieces/blob/master/LICENSE.txt',
    source: 'https://github.com/LexLuengas/chessnut-pieces',
  },
  fantasy: {
    label: 'Fantasy',
    author: 'Maurizio Monge',
    license: 'MIT',
    licenseUrl: 'https://github.com/maurimo/chess-art/blob/main/LICENSE',
    source: 'https://github.com/maurimo/chess-art',
  },
};

// Vite inlines these as URLs at build time, so the SVGs stay separate cacheable
// files rather than being stuffed into the JS bundle.
const PIECE_URLS = import.meta.glob<string>('../assets/pieces/*/*.svg', {
  eager: true,
  query: '?url',
  import: 'default',
});

/** set name -> piece code -> asset URL, built once from the glob. */
const SET_ASSETS: Record<string, Partial<Record<Piece, string>>> = (() => {
  const out: Record<string, Partial<Record<Piece, string>>> = {};
  for (const [path, url] of Object.entries(PIECE_URLS)) {
    // .../assets/pieces/<set>/<code>.svg
    const match = /\/pieces\/([^/]+)\/([wb][KQRBNP])\.svg$/.exec(path);
    if (!match) continue;
    const [, setName, code] = match;
    (out[setName] ??= {})[code as Piece] = url;
  }
  return out;
})();

/** Which sets actually have all 12 assets present. */
export function availablePieceSets(): string[] {
  const complete = Object.keys(SET_ASSETS).filter(
    (name) => Object.keys(SET_ASSETS[name]).length === 12,
  );
  // Default first, then the bundled sets in the order PIECE_SETS declares.
  return [
    DEFAULT_PIECE_SET,
    ...Object.keys(PIECE_SETS).filter(
      (n) => n !== DEFAULT_PIECE_SET && complete.includes(n),
    ),
  ];
}

/**
 * The `customPieces` map for a set, or undefined for the built-in pieces.
 *
 * Returning undefined (rather than an empty object) matters: react-chessboard
 * only falls back to its own pieces when the prop is absent.
 */
export function customPiecesFor(
  setName: string | undefined,
): CustomPieces | undefined {
  if (!setName || setName === DEFAULT_PIECE_SET) return undefined;
  const assets = SET_ASSETS[setName];
  if (!assets || Object.keys(assets).length === 0) return undefined;

  const pieces: CustomPieces = {};
  for (const [code, url] of Object.entries(assets)) {
    pieces[code as Piece] = ({ squareWidth }) =>
      createElement('img', {
        src: url,
        alt: '',
        draggable: false,
        style: {
          width: squareWidth,
          height: squareWidth,
          // Let clicks and drags reach the square underneath.
          pointerEvents: 'none',
          userSelect: 'none',
        },
      });
  }
  return pieces;
}
