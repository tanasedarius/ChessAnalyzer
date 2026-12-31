import { Chess } from 'chess.js';

export interface PlyInfo {
  ply: number; // 1-based
  moveNumber: number;
  color: 'white' | 'black';
  san: string;
  from: string;
  to: string;
  fenAfter: string;
}

export interface ReplayData {
  startFen: string;
  plies: PlyInfo[];
  // FEN for a given ply index, 0 = start.
  fenAt: (ply: number) => string;
}

// Parse a PGN into a sequence of plies + per-position FENs using chess.js.
// This lets the board replay a game before (or without) backend analysis.
export function parsePgn(pgn: string): ReplayData {
  const chess = new Chess();
  let startFen = chess.fen();
  try {
    chess.loadPgn(pgn);
  } catch {
    // Malformed PGN — return an empty replay at the standard start position.
    return { startFen, plies: [], fenAt: () => startFen };
  }

  // chess.js after loadPgn holds the final position. Replay from history to get
  // per-ply FENs. history({verbose}) gives from/to/san for each move.
  const verbose = chess.history({ verbose: true });

  const replay = new Chess();
  // If the game had a non-standard start (FEN header), reset to it.
  const headerFen = chess.getHeaders().FEN;
  if (headerFen) {
    try {
      replay.load(headerFen);
      startFen = headerFen;
    } catch {
      // ignore bad header FEN
    }
  }

  const fens: string[] = [replay.fen()];
  const plies: PlyInfo[] = [];
  verbose.forEach((mv, i) => {
    replay.move(mv.san);
    const fenAfter = replay.fen();
    fens.push(fenAfter);
    plies.push({
      ply: i + 1,
      moveNumber: Math.floor(i / 2) + 1,
      color: mv.color === 'w' ? 'white' : 'black',
      san: mv.san,
      from: mv.from,
      to: mv.to,
      fenAfter,
    });
  });

  return {
    startFen,
    plies,
    fenAt: (ply: number) => fens[Math.max(0, Math.min(fens.length - 1, ply))],
  };
}
