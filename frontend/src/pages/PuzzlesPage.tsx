import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Chessboard } from 'react-chessboard';
import type { Arrow } from 'react-chessboard/dist/chessboard/types';
import { Chess } from 'chess.js';
import { api, ApiError } from '../api/client';
import type {
  Classification,
  ExploreResponse,
  PuzzleDTO,
  RatingDTO,
} from '../api/types';
import { BOARD_STYLE, LAST_MOVE_HIGHLIGHT } from '../chess/boardTheme';
import { suggestionArrows } from '../chess/arrows';
import { useBoardPreferences, useSound } from '../hooks/useAppPreferences';
import { useSession } from '../context/SessionContext';
import { soundForSan } from '../audio/sounds';
import { formatEval } from '../chess/eval';
import { ClassificationIcon, ICON_SIZE } from '../components/ClassificationIcon';
import { EvalBar } from '../components/EvalBar';
import { MoveBadgeOverlay } from '../components/MoveBadgeOverlay';
import { AnalysisDisplayPanel } from '../components/AnalysisDisplayPanel';
import { Spinner } from '../components/Spinner';

// 'intro' = the puzzle's opening opponent move is animating in; the board is
// visible but not yet playable.
// Note there is no 'failed' phase: a wrong move is rejected and the user stays
// on the puzzle (chess.com behaviour). Failure is a RATING outcome, tracked by
// `erred`, not a phase.
type Phase = 'loading' | 'intro' | 'playing' | 'solved' | 'error' | 'empty';

/** Styling bucket for the feedback line under the board. */
type MessageKind = '' | 'retry' | 'correct';

/** One position in the puzzle's move history. Entry 0 is the starting FEN. */
interface PlyEntry {
  fen: string;
  san: string;
  from: string;
  to: string;
  /** Only set for moves played in "continue from here" mode. */
  classification?: Classification;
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
  const board = useBoardPreferences();
  const playSoundEffect = useSound();
  // Same preferences the analyzer's gear panel writes, so the arrow and badge
  // toggles are one shared set across both boards.
  const { analyzerPrefs } = useSession();
  const [showAnalysisPanel, setShowAnalysisPanel] = useState(false);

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
  const [messageKind, setMessageKind] = useState<MessageKind>('');
  // True once the user has played any wrong move on THIS puzzle. The puzzle
  // then counts as failed for rating even if they go on to find the line.
  const [erred, setErred] = useState(false);
  const [ratingDelta, setRatingDelta] = useState<string>('');
  const [recentIds, setRecentIds] = useState<string[]>([]);
  const [orientation, setOrientation] = useState<'white' | 'black'>('white');

  // Move history + which entry is on screen. viewIndex < last => review mode.
  // The ref is authoritative so `pushMove` never has to nest state updates.
  const [history, setHistory] = useState<PlyEntry[]>([]);
  const [viewIndex, setViewIndex] = useState(0);
  const historyRef = useRef<PlyEntry[]>([]);

  // "Continue from here": free play off the END of the finished solution.
  // Appends to the same history, so the solution itself is never modified and
  // the review controls keep working over the whole line.
  const [continuing, setContinuing] = useState(false);
  /** History index where the solution ends; the continuation starts after it. */
  const [solutionEnd, setSolutionEnd] = useState(0);
  const [contInfo, setContInfo] = useState<ExploreResponse | null>(null);
  const [contEvalCp, setContEvalCp] = useState(0);
  const [contThinking, setContThinking] = useState(false);
  // Same stale-response guard the analyzer's explore uses.
  const contSeq = useRef(0);

  const chessRef = useRef<Chess>(new Chess());
  // The rating endpoint is called exactly once per puzzle, whichever way it
  // resolves, so a wrong move followed by the correct line cannot double-count.
  const resultSentRef = useRef(false);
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
        playSoundEffect(soundForSan(mv.san));
        return true;
      } catch {
        return false;
      }
    },
    [applyHistory, playSoundEffect],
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
      setMessageKind('');
      setErred(false);
      resultSentRef.current = false;
      setContinuing(false);
      setSolutionEnd(0);
      setContInfo(null);
      // Also clear the eval so a new puzzle's bar cannot briefly show the
      // previous position's number.
      setContEvalCp(0);
      setContThinking(false);
      contSeq.current += 1; // drop any in-flight continuation eval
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

  /** Send the rating outcome exactly once per puzzle. */
  const recordResult = useCallback(
    async (solved: boolean) => {
      if (!puzzle || resultSentRef.current) return;
      resultSentRef.current = true;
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
    [puzzle, loadRatings],
  );

  /** The full line is done: expand history so the whole thing can be reviewed. */
  const completePuzzle = useCallback(() => {
    if (!puzzle) return;
    clearTimers();
    setPhase('solved');

    // Rebuild the whole line from the start so the user can scrub all of it.
    const replay = new Chess(puzzle.fen);
    const full: PlyEntry[] = [{ fen: puzzle.fen, san: '', from: '', to: '' }];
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
    // Anything appended past this index is the user's own exploration.
    setSolutionEnd(full.length - 1);

    // Only a clean solve scores a win. If they already erred, the loss was
    // recorded on that first wrong move and must not be overwritten.
    void recordResult(!erred);
  }, [puzzle, solution, clearTimers, applyHistory, recordResult, erred]);

  /** Evaluate a continued position (and classify the move that produced it). */
  const evaluateContinued = useCallback(
    (fenBefore: string, moveUci: string, fenAfter: string, index: number) => {
      const seq = ++contSeq.current;
      setContThinking(true);
      void api
        .explore({ fen: fenAfter, fenBefore, moveUci })
        .then((r) => {
          if (seq !== contSeq.current) return; // superseded by a newer move
          setContInfo(r);
          setContEvalCp(r.eval_cp);
          if (r.classification) {
            applyHistory(
              historyRef.current.map((e, i) =>
                i === index ? { ...e, classification: r.classification } : e,
              ),
              index,
            );
          }
        })
        .catch(() => {
          if (seq !== contSeq.current) return;
          setContInfo(null); // keep the last eval rather than blanking it
        })
        .finally(() => {
          if (seq === contSeq.current) setContThinking(false);
        });
    },
    [applyHistory],
  );

  /** Switch into free play from the end of the solved line. */
  const startContinue = useCallback(() => {
    const tip = historyRef.current.length - 1;
    setContinuing(true);
    setViewIndex(tip);
    setMessage('');
    setMessageKind('');
    // Seed the readout with the engine's view of the final position.
    const fen = historyRef.current[tip]?.fen;
    if (!fen) return;
    const seq = ++contSeq.current;
    setContThinking(true);
    void api
      .explore({ fen })
      .then((r) => {
        if (seq !== contSeq.current) return;
        setContInfo(r);
        setContEvalCp(r.eval_cp);
      })
      .catch(() => {
        if (seq === contSeq.current) setContInfo(null);
      })
      .finally(() => {
        if (seq === contSeq.current) setContThinking(false);
      });
  }, []);

  /** Playing a move while continuing: append it and evaluate it. */
  const onContinueDrop = (from: string, to: string): boolean => {
    // Free play may branch from any position at or after the end of the scored
    // solution. Earlier positions belong to the solution line and stay
    // review-only, so reviewing a solve can never destroy it.
    if (viewIndex < solutionEnd) return false;
    const base = historyRef.current[viewIndex];
    if (!base) return false;

    const probe = new Chess(base.fen);
    let uci: string;
    try {
      const mv = probe.move({ from, to, promotion: 'q' });
      uci = `${mv.from}${mv.to}${mv.promotion ?? ''}`;
    } catch {
      return false; // illegal — the board snaps back
    }

    // Branching off an earlier position discards everything after it, so the
    // history stays a single line. The authoritative board is re-seeded at the
    // branch point to match.
    if (viewIndex < historyRef.current.length - 1) {
      chessRef.current = new Chess(base.fen);
      applyHistory(historyRef.current.slice(0, viewIndex + 1));
    }

    // pushMove is the single place that mutates the board + history, so the
    // two cannot drift apart.
    if (!pushMove(uci)) return false;
    evaluateContinued(base.fen, uci, probe.fen(), viewIndex + 1);
    return true;
  };

  const onDrop = (from: string, to: string): boolean => {
    if (continuing) return onContinueDrop(from, to);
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
      // Reject the move and let the user keep trying. The solution is NOT
      // revealed. The first wrong move books the loss for rating purposes.
      setMessage('Not quite — try again.');
      setMessageKind('retry');
      playSoundEffect('puzzleWrong');
      if (!erred) {
        setErred(true);
        void recordResult(false);
      }
      return false;
    }

    pushMove(expected);
    const nextIndex = solveIndex + 1;

    if (nextIndex >= solution.length) {
      setMessage(
        erred
          ? 'Correct line completed — but this one was already counted as failed.'
          : 'Solved!',
      );
      setMessageKind('correct');
      playSoundEffect('puzzleCorrect');
      completePuzzle();
      return true;
    }

    // Animate the opponent's reply on a later tick.
    setSolveIndex(nextIndex);
    setMessage('Correct — keep going.');
    setMessageKind('correct');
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
  // While continuing, a move may be played from any free-play position: doing
  // so branches the line and discards whatever followed.
  const canContinuePlay = continuing && viewIndex >= solutionEnd;

  // Highlight the move that produced the position on screen.
  const squareStyles: Record<string, Record<string, string | number>> = {};
  if (shown?.from && shown?.to) {
    squareStyles[shown.from] = LAST_MOVE_HIGHLIGHT;
    squareStyles[shown.to] = LAST_MOVE_HIGHLIGHT;
  }

  // Engine suggestion arrows, free play only — the scored solve must not be
  // given the answer. `contInfo.fen` is the position the engine was asked
  // about, so comparing it with the position on screen keeps stale arrows off
  // the board both while a request is in flight and after a review rewind.
  const suggestionReady =
    continuing && !contThinking && !!shown && contInfo?.fen === shown.fen;
  const boardArrows: Arrow[] = suggestionArrows(
    suggestionReady ? contInfo?.best_move_uci ?? '' : '',
    suggestionReady ? contInfo?.second_best_uci ?? '' : '',
    analyzerPrefs,
  );

  // Eval bar: the shared toggle, and free play only, for the same reason as the
  // arrows — during the scored solve the bar would say whether the tactic works
  // before the user has found it. `contEvalCp` is held across requests under
  // the same sequence guard, so the bar holds its last real value instead of
  // flickering to zero while the engine thinks.
  const showEvalBar = analyzerPrefs.evalBar && continuing;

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
        <div className={`board-column${showEvalBar ? '' : ' no-eval-bar'}`}>
          {phase === 'loading' && <Spinner label="Loading puzzle…" />}
          {error && phase === 'error' && <div className="error">{error}</div>}

          {shown && (
            /* Bar + board share this row, so the bar matches the board's
               height exactly — the same arrangement the analyzer uses. */
            <div className="board-row">
              {showEvalBar && (
                <EvalBar cp={contEvalCp} flipped={orientation === 'black'} />
              )}
              <div className="board-wrap" style={{ position: 'relative' }}>
                <Chessboard
                  position={shown.fen}
                  boardOrientation={orientation}
                  arePiecesDraggable={canPlay || canContinuePlay}
                  onPieceDrop={onDrop}
                  customSquareStyles={squareStyles}
                  customArrows={boardArrows}
                  customBoardStyle={BOARD_STYLE}
                  customLightSquareStyle={board.lightSquare}
                  customDarkSquareStyle={board.darkSquare}
                  animationDuration={board.animationMs}
                  showBoardNotation={board.showCoordinates}
                  customPieces={board.customPieces}
                />
                {/* Classification badge for free-play moves, on the square the
                    move landed on — the same treatment as the analyzer, under
                    the same toggle. */}
                {analyzerPrefs.moveTypeIcon &&
                  shown.classification &&
                  shown.to && (
                  <MoveBadgeOverlay
                    square={shown.to}
                    classification={shown.classification}
                    flipped={orientation === 'black'}
                  />
                )}
              </div>
            </div>
          )}

          {/* History controls */}
          {history.length > 1 && (
            <div className="toolbar">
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
            <div className={`feedback ${messageKind || 'correct'}`}>
              {message} {ratingDelta && <span>· {ratingDelta}</span>}
            </div>
          )}

          {phase === 'solved' && (
            <div className="toolbar">
              <button className="btn" onClick={next}>
                Next puzzle →
              </button>
              {!continuing ? (
                <button className="btn secondary" onClick={startContinue}>
                  ▷ Continue from here
                </button>
              ) : (
                <button
                  className="btn secondary"
                  onClick={() => setViewIndex(solutionEnd)}
                  disabled={viewIndex === solutionEnd}
                  title="Jump back to the position the solution ended on"
                >
                  ↩ Back to solution
                </button>
              )}
            </div>
          )}

          {/* Live engine readout for the continued line. The rating was already
              settled on solve/fail, so nothing here can change it. */}
          {continuing && (
            <div className="card" style={{ padding: 12 }}>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  flexWrap: 'wrap',
                }}
              >
                <span className="variation-tag">Exploring</span>
                <span className="muted" style={{ fontSize: 13 }}>
                  Play any line from the solved position — your rating is
                  already recorded and will not change.
                </span>
                <button
                  className="btn secondary btn-compact"
                  style={{ marginLeft: 'auto' }}
                  onClick={() => setShowAnalysisPanel((v) => !v)}
                  aria-expanded={showAnalysisPanel}
                  title="Analysis display settings"
                >
                  ⚙ Analysis
                </button>
              </div>
              <div className="muted" style={{ marginTop: 6 }}>
                {contThinking ? (
                  <Spinner label="Engine thinking…" />
                ) : contInfo ? (
                  <>
                    Eval: <strong>{formatEval(contEvalCp)}</strong> · best{' '}
                    {contInfo.best_move_san || '—'}
                  </>
                ) : (
                  'Engine unavailable for this position.'
                )}
              </div>
              {!isLive && (
                <span className="hint" style={{ display: 'block', marginTop: 6 }}>
                  {viewIndex >= solutionEnd
                    ? 'Playing a move here replaces the moves that followed it.'
                    : 'This is part of the puzzle solution — step forward to keep playing.'}
                </span>
              )}
            </div>
          )}

          {/* Same gear panel the analyzer uses, over the same preferences.
              Inline under the board so it cannot overlap or shift it. */}
          {continuing && showAnalysisPanel && (
            <div>
              <AnalysisDisplayPanel
                onClose={() => setShowAnalysisPanel(false)}
                idPrefix="pz"
              />
            </div>
          )}
        </div>

        <div className="side-panel">
          {!puzzle && phase === 'loading' && (
            <div className="card">
              <Spinner label="Loading puzzle…" />
            </div>
          )}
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
                {history.slice(1).map((h, i) => {
                  const index = i + 1;
                  // Moves past the solution are the user's own exploration.
                  const isContinuation = solutionEnd > 0 && index > solutionEnd;
                  return (
                    <button
                      key={`${i}-${h.san}`}
                      className="btn secondary"
                      style={{
                        padding: '3px 8px',
                        fontSize: 13,
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 4,
                        ...(isContinuation
                          ? { borderStyle: 'dashed' as const }
                          : {}),
                        ...(viewIndex === index
                          ? {
                              background: 'var(--accent)',
                              color: 'var(--accent-ink)',
                              borderColor: 'var(--accent)',
                            }
                          : {}),
                      }}
                      title={
                        isContinuation ? 'Played after the puzzle finished' : undefined
                      }
                      onClick={() => setViewIndex(index)}
                    >
                      {h.san}
                      {h.classification && (
                        <ClassificationIcon
                          classification={h.classification}
                          size={ICON_SIZE.compact}
                        />
                      )}
                    </button>
                  );
                })}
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
