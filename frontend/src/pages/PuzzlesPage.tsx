import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Chessboard } from 'react-chessboard';
import { Chess } from 'chess.js';
import { api, ApiError } from '../api/client';
import type { PuzzleDTO, RatingDTO } from '../api/types';
import { Spinner } from '../components/Spinner';

type Phase = 'loading' | 'playing' | 'solved' | 'failed' | 'error' | 'empty';

// Convert a UCI move (e.g. "e2e4", "e7e8q") into chess.js move fields.
function uciToMove(uci: string): { from: string; to: string; promotion?: string } {
  return {
    from: uci.slice(0, 2),
    to: uci.slice(2, 4),
    promotion: uci.length > 4 ? uci[4] : undefined,
  };
}

export function PuzzlesPage() {
  const [categories, setCategories] = useState<string[]>([]);
  const [category, setCategory] = useState<string>('');
  const [ratings, setRatings] = useState<RatingDTO[]>([]);

  const [puzzle, setPuzzle] = useState<PuzzleDTO | null>(null);
  const [phase, setPhase] = useState<Phase>('loading');
  const [error, setError] = useState<string | null>(null);

  // Live board + solving state.
  const [fen, setFen] = useState<string>('');
  const [solution, setSolution] = useState<string[]>([]); // full UCI solution
  const [solveIndex, setSolveIndex] = useState(0); // next solution move the user must find
  const [message, setMessage] = useState<string>('');
  const [ratingDelta, setRatingDelta] = useState<string>('');
  const [recentIds, setRecentIds] = useState<string[]>([]);

  // Orientation: the side to move *after* the opponent's first move.
  const [orientation, setOrientation] = useState<'white' | 'black'>('white');
  const chessRef = useRef<Chess>(new Chess());

  const loadRatings = useCallback(async () => {
    try {
      setRatings(await api.puzzleRatings());
    } catch {
      // non-fatal
    }
  }, []);

  // Initial: categories + ratings.
  useEffect(() => {
    void (async () => {
      try {
        const cats = await api.puzzleCategories();
        setCategories(cats);
      } catch (err) {
        setError(err instanceof ApiError ? err.message : String(err));
        setPhase('empty');
      }
      await loadRatings();
    })();
  }, [loadRatings]);

  const loadPuzzle = useCallback(
    async (cat: string) => {
      setPhase('loading');
      setError(null);
      setMessage('');
      setRatingDelta('');
      try {
        const p = await api.nextPuzzle(cat || undefined, recentIds.slice(-30));
        const sol = await api.puzzleSolution(p.id);
        setPuzzle(p);
        setSolution(sol.moves);
        setSolveIndex(0);

        // Set up the board: Lichess puzzles start with the OPPONENT's move,
        // which we auto-play. The user then solves from the resulting position.
        const chess = new Chess(p.fen);
        if (sol.moves.length > 0) {
          chess.move(uciToMove(sol.moves[0]));
        }
        chessRef.current = chess;
        setFen(chess.fen());
        // Side to move now is the solver's side.
        setOrientation(chess.turn() === 'w' ? 'white' : 'black');
        setSolveIndex(1); // index 0 was the auto-played opponent move
        setPhase('playing');
      } catch (err) {
        setError(err instanceof ApiError ? err.message : String(err));
        setPhase('error');
      }
    },
    [recentIds],
  );

  // Load the first puzzle once categories arrive (default = overall).
  useEffect(() => {
    if (categories.length > 0 && !puzzle && phase === 'loading') {
      void loadPuzzle('');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [categories]);

  const finish = useCallback(
    async (solved: boolean) => {
      if (!puzzle) return;
      setPhase(solved ? 'solved' : 'failed');
      // Reveal the full solution line on the board for review.
      const chess = new Chess(puzzle.fen);
      for (const uci of solution) {
        try {
          chess.move(uciToMove(uci));
        } catch {
          break;
        }
      }
      setFen(chess.fen());
      try {
        const res = await api.puzzleResult(
          puzzle.id,
          puzzle.category,
          puzzle.rating,
          solved,
        );
        const diff = res.overall_after - res.overall_before;
        setRatingDelta(
          `Overall ${res.overall_after.toFixed(0)} (${diff >= 0 ? '+' : ''}${diff.toFixed(0)})`,
        );
        await loadRatings();
      } catch {
        // non-fatal
      }
      setRecentIds((prev) => [...prev, puzzle.id].slice(-50));
    },
    [puzzle, solution, loadRatings],
  );

  const onDrop = (from: string, to: string): boolean => {
    if (phase !== 'playing' || !puzzle) return false;
    const expected = solution[solveIndex];
    if (!expected) return false;

    const chess = chessRef.current;
    let playedUci = '';
    try {
      const mv = chess.move({ from, to, promotion: 'q' });
      playedUci = `${mv.from}${mv.to}${mv.promotion ?? ''}`;
    } catch {
      return false; // illegal
    }

    // Compare against the expected solution move (first 4 chars = from+to;
    // promotion defaults to queen which matches typical puzzle solutions).
    const ok =
      playedUci === expected || playedUci.slice(0, 4) === expected.slice(0, 4);
    if (!ok) {
      // Wrong move — undo it and mark failed.
      chess.undo();
      setMessage(`Not quite. The move was ${sanOf(puzzle.fen, solution, solveIndex)}.`);
      void finish(false);
      return false;
    }

    setFen(chess.fen());
    const nextIndex = solveIndex + 1;

    if (nextIndex >= solution.length) {
      setMessage('Solved! 🎉');
      void finish(true);
      return true;
    }

    // Auto-play the opponent's reply (the next solution move).
    const reply = solution[nextIndex];
    chess.move(uciToMove(reply));
    setFen(chess.fen());
    setSolveIndex(nextIndex + 1);
    setMessage('Correct — keep going.');
    return true;
  };

  const next = () => {
    setPuzzle(null);
    void loadPuzzle(category);
  };

  const overall = useMemo(
    () => ratings.find((r) => r.category === 'overall'),
    [ratings],
  );

  return (
    <div>
      <h2>Puzzles</h2>

      {phase === 'empty' && (
        <div className="error">
          {error ?? 'No puzzles found.'} Run{' '}
          <code>python scripts/import_puzzles.py</code> to populate the puzzle DB.
        </div>
      )}

      {categories.length > 0 && (
        <div className="category-tabs">
          <button
            className={category === '' ? 'active' : ''}
            onClick={() => {
              setCategory('');
              setPuzzle(null);
              void loadPuzzle('');
            }}
          >
            All
          </button>
          {categories.map((c) => (
            <button
              key={c}
              className={category === c ? 'active' : ''}
              onClick={() => {
                setCategory(c);
                setPuzzle(null);
                void loadPuzzle(c);
              }}
            >
              {c}
            </button>
          ))}
        </div>
      )}

      <div className="puzzle-layout">
        <div className="board-wrap">
          {phase === 'loading' && <Spinner label="Loading puzzle…" />}
          {error && phase === 'error' && <div className="error">{error}</div>}
          {fen && (
            <Chessboard
              position={fen}
              boardOrientation={orientation}
              arePiecesDraggable={phase === 'playing'}
              onPieceDrop={onDrop}
              customBoardStyle={{ borderRadius: 6 }}
            />
          )}

          {message && (
            <div
              className={`feedback ${phase === 'failed' ? 'wrong' : 'correct'}`}
              style={{ marginTop: 10 }}
            >
              {message} {ratingDelta && <span>· {ratingDelta}</span>}
            </div>
          )}

          {(phase === 'solved' || phase === 'failed') && (
            <div style={{ marginTop: 10 }}>
              <button className="btn" onClick={next}>
                Next puzzle →
              </button>
            </div>
          )}
        </div>

        <div className="side-panel">
          {puzzle && (
            <div className="card">
              <div>
                <strong>Rating:</strong> {puzzle.rating}
              </div>
              <div>
                <strong>Category:</strong> {puzzle.category}
              </div>
              <div className="muted" style={{ marginTop: 6 }}>
                Themes: {puzzle.themes.join(', ') || '—'}
              </div>
              <div className="muted" style={{ marginTop: 6 }}>
                {orientation === 'white' ? 'White' : 'Black'} to move.
              </div>
            </div>
          )}

          <div className="card">
            <h3 style={{ marginTop: 0 }}>Your ratings</h3>
            {overall && (
              <div className="rating-item" style={{ fontWeight: 700 }}>
                <span>Overall</span>
                <span>
                  {overall.rating.toFixed(0)}{' '}
                  <span className="muted">({overall.attempts})</span>
                </span>
              </div>
            )}
            <div className="rating-list" style={{ marginTop: 6 }}>
              {ratings
                .filter((r) => r.category !== 'overall')
                .map((r) => (
                  <div className="rating-item" key={r.category}>
                    <span>{r.category}</span>
                    <span>
                      {r.rating.toFixed(0)}{' '}
                      <span className="muted">({r.attempts})</span>
                    </span>
                  </div>
                ))}
              {ratings.length === 0 && (
                <span className="muted">Solve a puzzle to start rating.</span>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

// Human-readable SAN of the expected solution move, for the failure message.
function sanOf(startFen: string, solution: string[], index: number): string {
  const chess = new Chess(startFen);
  for (let i = 0; i < index; i++) {
    try {
      chess.move(uciToMove(solution[i]));
    } catch {
      return solution[index] ?? '';
    }
  }
  try {
    const mv = chess.move(uciToMove(solution[index]));
    return mv.san;
  } catch {
    return solution[index] ?? '';
  }
}
