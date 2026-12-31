import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Chessboard } from 'react-chessboard';
import { Chess } from 'chess.js';
import { api, ApiError } from '../api/client';
import type { PuzzleDTO, RatingDTO } from '../api/types';
import {
  ANIMATION_MS,
  BOARD_STYLE,
  DARK_SQUARE,
  LAST_MOVE_HIGHLIGHT,
  LIGHT_SQUARE,
} from '../chess/boardTheme';
import { Spinner } from '../components/Spinner';

// 'intro' = the puzzle's opening opponent move is animating in; the board is
// visible but not yet playable.
type Phase =
  | 'loading'
  | 'intro'
  | 'playing'
  | 'solved'
  | 'failed'
  | 'error'
  | 'empty';

/** One position in the puzzle's move history. Entry 0 is the starting FEN. */
interface PlyEntry {
  fen: string;
  san: string;
  from: string;
  to: string;
}

// Delay before an opponent reply is pushed to the board. The move is applied on
// a later tick so react-chessboard sees a position *change* and slides the
// piece, instead of both moves collapsing into one instant jump.
const REPLY_DELAY_MS = 320;
// Slightly longer for the puzzle's opening move so the start position registers.
const INTRO_DELAY_MS = 420;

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

  // Solve state.
  const [solution, setSolution] = useState<string[]>([]); // full UCI solution
  const [solveIndex, setSolveIndex] = useState(0); // next solution ply to find
  const [message, setMessage] = useState<string>('');
  const [ratingDelta, setRatingDelta] = useState<string>('');
  const [recentIds, setRecentIds] = useState<string[]>([]);
  const [orientation, setOrientation] = useState<'white' | 'black'>('white');

  // Move history + which entry is on screen. viewIndex < last => review mode.
  // The ref is authoritative so `pushMove` never has to nest state updates.
  const [history, setHistory] = useState<PlyEntry[]>([]);
  const [viewIndex, setViewIndex] = useState(0);
  const historyRef = useRef<PlyEntry[]>([]);

  const chessRef = useRef<Chess>(new Chess());
  // Pending animation timers, so a fast solver or a puzzle switch can never
  // leave a stale reply to fire onto the next puzzle's board.
  const timersRef = useRef<number[]>([]);

  const clearTimers = useCallback(() => {
    timersRef.current.forEach((id) => window.clearTimeout(id));
    timersRef.current = [];
  }, []);

  const later = useCallback((fn: () => void, ms: number) => {
    const id = window.setTimeout(fn, ms);
    timersRef.current.push(id);
  }, []);

  // Drop any pending timers when the page unmounts.
  useEffect(() => clearTimers, [clearTimers]);

  const lastIndex = history.length - 1;
  const isLive = viewIndex >= lastIndex;
  const inReview = history.length > 1 && !isLive;

  /** Replace the history and choose which entry to show (default: the latest). */
  const applyHistory = useCallback((entries: PlyEntry[], view?: number) => {
    historyRef.current = entries;
    setHistory(entries);
    setViewIndex(view ?? entries.length - 1);
  }, []);

  /** Append a move to both the authoritative board and the visible history. */
  const pushMove = useCallback(
    (uci: string): boolean => {
      try {
        const mv = chessRef.current.move(uciToMove(uci));
        applyHistory([
          ...historyRef.current,
          {
            fen: chessRef.current.fen(),
            san: mv.san,
            from: mv.from,
            to: mv.to,
          },
        ]);
        return true;
      } catch {
        return false;
      }
    },
    [applyHistory],
  );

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
        setCategories(await api.puzzleCategories());
      } catch (err) {
        setError(err instanceof ApiError ? err.message : String(err));
        setPhase('empty');
      }
      await loadRatings();
    })();
  }, [loadRatings]);

  const loadPuzzle = useCallback(
    async (cat: string) => {
      clearTimers();
      setPhase('loading');
      setError(null);
      setMessage('');
      setRatingDelta('');
      applyHistory([], 0);
      try {
        const p = await api.nextPuzzle(cat || undefined, recentIds.slice(-30));
        const sol = await api.puzzleSolution(p.id);
        setPuzzle(p);
        setSolution(sol.moves);

        // Lichess puzzles open with the OPPONENT's move, so the solver plays
        // the side that is NOT to move in the raw FEN.
        const board = new Chess(p.fen);
        setOrientation(board.turn() === 'w' ? 'black' : 'white');

        // Show the position *before* that opening move, then animate it in.
        chessRef.current = board;
        applyHistory([{ fen: p.fen, san: '', from: '', to: '' }], 0);
        setSolveIndex(0);
        setPhase('intro');

        if (sol.moves.length > 0) {
          later(() => {
            pushMove(sol.moves[0]);
            setSolveIndex(1);
            setPhase('playing');
          }, INTRO_DELAY_MS);
        } else {
          setPhase('playing');
        }
      } catch (err) {
        setError(err instanceof ApiError ? err.message : String(err));
        setPhase('error');
      }
    },
    [recentIds, clearTimers, later, pushMove, applyHistory],
  );

  // Load the first puzzle once categories arrive (default = all).
  useEffect(() => {
    if (categories.length > 0 && !puzzle && phase === 'loading') {
      void loadPuzzle('');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [categories]);

  /** Finish the puzzle and expand history to the full solution for review. */
  const finish = useCallback(
    async (solved: boolean) => {
      if (!puzzle) return;
      clearTimers();
      setPhase(solved ? 'solved' : 'failed');

      // Rebuild the whole line from the start so the user can scrub all of it.
      const replay = new Chess(puzzle.fen);
      const full: PlyEntry[] = [
        { fen: puzzle.fen, san: '', from: '', to: '' },
      ];
      for (const uci of solution) {
        try {
          const mv = replay.move(uciToMove(uci));
          full.push({ fen: replay.fen(), san: mv.san, from: mv.from, to: mv.to });
        } catch {
          break;
        }
      }
      chessRef.current = replay;
      applyHistory(full);

      try {
        const res = await api.puzzleResult(
          puzzle.id,
          puzzle.category,
          puzzle.rating,
          solved,
        );
        const diff = res.overall_after - res.overall_before;
        setRatingDelta(
          `Overall ${res.overall_after.toFixed(0)} (${
            diff >= 0 ? '+' : ''
          }${diff.toFixed(0)})`,
        );
        await loadRatings();
      } catch {
        // non-fatal
      }
      setRecentIds((prev) => [...prev, puzzle.id].slice(-50));
    },
    [puzzle, solution, loadRatings, clearTimers, applyHistory],
  );

  const onDrop = (from: string, to: string): boolean => {
    // Review-only guard: no input unless we are playing AND at the live position.
    if (phase !== 'playing' || !isLive || !puzzle) return false;
    const expected = solution[solveIndex];
    if (!expected) return false;

    const chess = chessRef.current;
    let playedUci = '';
    try {
      const mv = chess.move({ from, to, promotion: 'q' });
      playedUci = `${mv.from}${mv.to}${mv.promotion ?? ''}`;
    } catch {
      return false; // illegal move
    }
    // Undo immediately: pushMove below is the single place that mutates state,
    // so the board and history can never drift apart.
    chess.undo();

    const ok =
      playedUci === expected || playedUci.slice(0, 4) === expected.slice(0, 4);
    if (!ok) {
      setMessage(
        `Not quite. The move was ${sanOf(puzzle.fen, solution, solveIndex)}.`,
      );
      void finish(false);
      return false;
    }

    pushMove(expected);
    const nextIndex = solveIndex + 1;

    if (nextIndex >= solution.length) {
      setMessage('Solved!');
      void finish(true);
      return true;
    }

    // Animate the opponent's reply on a later tick.
    setSolveIndex(nextIndex);
    setMessage('Correct — keep going.');
    later(() => {
      pushMove(solution[nextIndex]);
      setSolveIndex(nextIndex + 1);
    }, REPLY_DELAY_MS);
    return true;
  };

  // Keyboard history navigation. Kept local rather than reusing the analyzer's
  // hook because the history grows while you play: the hook clamps against a
  // move count captured in its closure, which would fight the live position.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName)) return;
      const max = history.length - 1;
      switch (e.key) {
        case 'ArrowLeft':
          e.preventDefault();
          setViewIndex((i) => Math.max(0, i - 1));
          break;
        case 'ArrowRight':
          e.preventDefault();
          setViewIndex((i) => Math.min(max, i + 1));
          break;
        case 'ArrowUp':
          e.preventDefault();
          setViewIndex(0);
          break;
        case 'ArrowDown':
          e.preventDefault();
          setViewIndex(max);
          break;
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [history.length]);

  const next = () => {
    clearTimers();
    setPuzzle(null);
    void loadPuzzle(category);
  };

  const pickCategory = (cat: string) => {
    setCategory(cat);
    setPuzzle(null);
    void loadPuzzle(cat);
  };

  const overall = useMemo(
    () => ratings.find((r) => r.category === 'overall'),
    [ratings],
  );

  const shown = history[viewIndex];
  const canPlay = phase === 'playing' && isLive;

  // Highlight the move that produced the position on screen.
  const squareStyles: Record<string, Record<string, string | number>> = {};
  if (shown?.from && shown?.to) {
    squareStyles[shown.from] = LAST_MOVE_HIGHLIGHT;
    squareStyles[shown.to] = LAST_MOVE_HIGHLIGHT;
  }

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
            onClick={() => pickCategory('')}
          >
            All
          </button>
          {categories.map((c) => (
            <button
              key={c}
              className={category === c ? 'active' : ''}
              onClick={() => pickCategory(c)}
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

          {shown && (
            <Chessboard
              position={shown.fen}
              boardOrientation={orientation}
              arePiecesDraggable={canPlay}
              onPieceDrop={onDrop}
              customSquareStyles={squareStyles}
              customBoardStyle={BOARD_STYLE}
              customLightSquareStyle={LIGHT_SQUARE}
              customDarkSquareStyle={DARK_SQUARE}
              animationDuration={ANIMATION_MS}
            />
          )}

          {/* History controls */}
          {history.length > 1 && (
            <div className="toolbar" style={{ marginTop: 10 }}>
              <button
                className="btn secondary"
                onClick={() => setViewIndex(0)}
                disabled={viewIndex === 0}
                title="Start of puzzle"
              >
                ⏮
              </button>
              <button
                className="btn secondary"
                onClick={() => setViewIndex((i) => Math.max(0, i - 1))}
                disabled={viewIndex === 0}
                title="Previous move"
              >
                ◀
              </button>
              <button
                className="btn secondary"
                onClick={() => setViewIndex((i) => Math.min(lastIndex, i + 1))}
                disabled={isLive}
                title="Next move"
              >
                ▶
              </button>
              <button
                className="btn secondary"
                onClick={() => setViewIndex(lastIndex)}
                disabled={isLive}
                title="Latest position"
              >
                ⏭
              </button>
              <span className="muted" style={{ fontSize: 13 }}>
                move {viewIndex} / {lastIndex}
              </span>
            </div>
          )}

          {/* Review-mode banner: input is disabled until you return to live. */}
          {inReview && phase === 'playing' && (
            <div className="review-banner">
              <span>Reviewing an earlier position — moves are disabled.</span>
              <button className="btn" onClick={() => setViewIndex(lastIndex)}>
                Return to live
              </button>
            </div>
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
                {phase === 'intro'
                  ? 'Opponent is moving…'
                  : `${orientation === 'white' ? 'White' : 'Black'} to move.`}
              </div>
            </div>
          )}

          {history.length > 1 && (
            <div className="card">
              <h3 style={{ marginTop: 0 }}>Moves</h3>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                {history.slice(1).map((h, i) => (
                  <button
                    key={`${i}-${h.san}`}
                    className="btn secondary"
                    style={{
                      padding: '3px 8px',
                      fontSize: 13,
                      ...(viewIndex === i + 1
                        ? {
                            background: 'var(--accent)',
                            color: 'var(--accent-ink)',
                            borderColor: 'var(--accent)',
                          }
                        : {}),
                    }}
                    onClick={() => setViewIndex(i + 1)}
                  >
                    {h.san}
                  </button>
                ))}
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
    return chess.move(uciToMove(solution[index])).san;
  } catch {
    return solution[index] ?? '';
  }
}
