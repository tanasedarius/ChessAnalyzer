import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import { Chessboard } from 'react-chessboard';
import type { Arrow, Square } from 'react-chessboard/dist/chessboard/types';
import { Chess } from 'chess.js';
import { api, ApiError } from '../api/client';
import type {
  Classification,
  ExploreResponse,
  GameDetail,
  MateLineMove,
  MoveDTO,
} from '../api/types';
import { parsePgn } from '../chess/pgn';
import { classStyle } from '../chess/classification';
import { formatEval, mateInFromCp, whiteToMoveFromFen } from '../chess/eval';
import {
  BEST_MOVE_ARROW_COLOR,
  BOARD_STYLE,
  LAST_MOVE_HIGHLIGHT,
  SECOND_BEST_ARROW_COLOR,
} from '../chess/boardTheme';
import { useBoardPreferences, useSound } from '../hooks/useAppPreferences';
import { soundForSan } from '../audio/sounds';
import { EvalBar } from '../components/EvalBar';
import { EvalGraph } from '../components/EvalGraph';
import { MoveList } from '../components/MoveList';
import { MoveBadgeOverlay } from '../components/MoveBadgeOverlay';
import { ClassificationIcon, ICON_SIZE } from '../components/ClassificationIcon';
import { GameSummary } from '../components/GameSummary';
import { useGameNavigation } from '../hooks/useGameNavigation';
import { useSession } from '../context/SessionContext';
import { useSettings } from '../context/SettingsContext';
import { Spinner } from '../components/Spinner';

const POLL_MS = 1200;

/** One move played inside a variation, with the badge it earned when played. */
interface ExploreMove {
  san: string;
  from: string;
  to: string;
  classification: Classification;
}

/** A forced mating line being stepped through on the board. */
interface MatePlayback {
  /** Position the line starts from (index 0). */
  baseFen: string;
  /** Eval of that position, so the bar stays meaningful during playback. */
  baseEvalCp: number;
  /** Side-to-move-relative distance; negative = the side to move gets mated. */
  mateIn: number;
  moves: MateLineMove[];
  /** 0 = base position, N = after N moves of the line. */
  index: number;
  reachesMate: boolean;
}

/** How long to linger on each move when the mate line auto-advances. */
const MATE_STEP_MS = 850;

/**
 * Wording for the mate button.
 *
 * The old label read "Show mate (M4) against", which was confusing in both
 * directions: the dangling "against" said nothing about who was mating, and M1
 * read oddly. Now it says plainly who mates and in how many.
 */
function mateButtonLabel(mateIn: number): string {
  const n = Math.abs(mateIn);
  const moves = `${n} move${n === 1 ? '' : 's'}`;
  return mateIn > 0 ? `♛ Show mate in ${moves}` : `♛ Opponent mates in ${moves}`;
}

/** Header tag for the mate playback panel; never leaves a dangling "against". */
function mateTagLabel(mateIn: number): string {
  const n = Math.abs(mateIn);
  const moves = `${n} move${n === 1 ? '' : 's'}`;
  return mateIn > 0 ? `Forced mate in ${moves}` : `Mated in ${moves}`;
}

export function AnalyzerPage() {
  const { id = '' } = useParams();
  const { getGame, putGame, getView, putView, setLastGameRoute } = useSession();
  const { settings, refresh: refreshSettings } = useSettings();
  const board = useBoardPreferences();
  const playSoundEffect = useSound();

  // Seed from the session cache so returning from another tab renders the game
  // immediately instead of flashing a spinner and resetting to move 0.
  const [game, setGame] = useState<GameDetail | null>(() => getGame(id) ?? null);
  const restoredView = useRef(getView(id));

  const [error, setError] = useState<string | null>(null);
  const [flipped, setFlipped] = useState(() => restoredView.current?.flipped ?? false);
  // Display preferences live in the session (see SessionContext.AnalyzerPrefs)
  // so the gear panel's choices persist while navigating around the app.
  const { analyzerPrefs, patchAnalyzerPrefs } = useSession();
  const arrowDefaultApplied = useRef(false);

  // Gear panel + whole-game auto-play.
  const [showAnalysisPanel, setShowAnalysisPanel] = useState(false);
  const [autoPlaying, setAutoPlaying] = useState(false);
  const autoPlayTimerRef = useRef<number | null>(null);
  const [reanalyzing, setReanalyzing] = useState(false);
  // Mirrors the stored explore depth while the slider is being dragged; the
  // value is written back to the settings table on release.
  const [exploreDepth, setExploreDepth] = useState(12);
  const [analyzing, setAnalyzing] = useState(false);
  const [progress, setProgress] = useState(0);

  // Explore (variation) mode. Entered automatically by playing a move on the
  // board; the variation never touches the cached mainline analysis.
  const [exploring, setExploring] = useState(false);
  const [exploreFen, setExploreFen] = useState<string>('');
  // Each explored move keeps the classification it was given when played.
  const [exploreMoves, setExploreMoves] = useState<ExploreMove[]>([]);
  const [exploreInfo, setExploreInfo] = useState<ExploreResponse | null>(null);
  // Held separately from exploreInfo so the eval bar keeps showing a real
  // number while an engine request is in flight, instead of dropping to zero.
  const [exploreEvalCp, setExploreEvalCp] = useState(0);
  const [exploreThinking, setExploreThinking] = useState(false);
  // Guards against a slow earlier response overwriting a newer position's eval
  // or landing a badge on the wrong move.
  const exploreSeq = useRef(0);

  // Guided "show the mate" playback. Like explore, it is a view over a
  // variation and never touches the cached mainline analysis.
  const [matePlayback, setMatePlayback] = useState<MatePlayback | null>(null);
  const [mateLoading, setMateLoading] = useState(false);
  const [mateAuto, setMateAuto] = useState(false);
  const mateTimerRef = useRef<number | null>(null);

  // AI explanation state.
  const [explainAvailable, setExplainAvailable] = useState(false);
  const [explainText, setExplainText] = useState<string | null>(null);
  const [explainLoading, setExplainLoading] = useState(false);
  const [explainError, setExplainError] = useState<string | null>(null);

  const pollRef = useRef<number | null>(null);
  // Only derive board orientation from the player's colour on the very first
  // load; afterwards a restored or user-chosen flip wins.
  const flipInitialized = useRef(restoredView.current != null);

  const replay = useMemo(() => (game ? parsePgn(game.pgn) : null), [game]);
  const totalPlies = replay?.plies.length ?? 0;

  const nav = useGameNavigation(
    totalPlies,
    exploring,
    restoredView.current?.ply ?? 0,
  );

  // Load the game detail.
  const loadGame = useCallback(async () => {
    setError(null);
    try {
      const g = await api.getGame(id);
      setGame(g);
      putGame(g);
      if (!flipInitialized.current) {
        setFlipped(g.user_color === 'black');
        flipInitialized.current = true;
      }
      if (g.analysis_status === 'running') {
        setAnalyzing(true);
        setProgress(g.analysis_progress);
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : String(err));
    }
  }, [id, putGame]);

  useEffect(() => {
    void loadGame();
    void api.explainAvailable().then((r) => setExplainAvailable(r.available));
  }, [loadGame]);

  // Remember where we were, so a tab switch and return restores it.
  useEffect(() => {
    if (id) putView(id, { ply: nav.ply, flipped });
  }, [id, nav.ply, flipped, putView]);

  // Keep the local slider in step with the stored setting.
  useEffect(() => {
    if (settings) setExploreDepth(settings.explore_depth);
  }, [settings?.explore_depth]);

  const commitExploreDepth = useCallback(() => {
    void api
      .updateSettings({ explore_depth: exploreDepth })
      .then(() => refreshSettings())
      .catch(() => {
        /* non-fatal: the slider just will not persist */
      });
  }, [exploreDepth, refreshSettings]);

  // Adopt the Settings-screen default for the best-move arrow once per session,
  // the first time settings arrive. After that the gear panel owns it, and
  // re-opening the analyzer must not undo a choice made there.
  useEffect(() => {
    if (arrowDefaultApplied.current || !settings) return;
    arrowDefaultApplied.current = true;
    if (analyzerPrefs.seededFromSettings) return;
    patchAnalyzerPrefs({
      bestArrow: settings.best_move_arrow,
      seededFromSettings: true,
    });
  }, [settings, patchAnalyzerPrefs, analyzerPrefs.seededFromSettings]);

  // Point the Games tab at this analysis while it is open.
  useEffect(() => {
    if (id) setLastGameRoute(`/game/${id}`);
  }, [id, setLastGameRoute]);

  // Poll analysis status while running.
  useEffect(() => {
    if (!analyzing) return;
    pollRef.current = window.setInterval(async () => {
      try {
        const st = await api.status(id);
        setProgress(st.progress);
        if (st.status === 'done') {
          setAnalyzing(false);
          await loadGame();
        } else if (st.status === 'error') {
          setAnalyzing(false);
          setError(st.error || 'Analysis failed.');
        }
      } catch {
        // transient; keep polling
      }
    }, POLL_MS);
    return () => {
      if (pollRef.current) window.clearInterval(pollRef.current);
    };
  }, [analyzing, id, loadGame]);

  const startAnalysis = async () => {
    setError(null);
    setExplainText(null);
    try {
      const st = await api.analyze(id);
      if (st.status === 'error') {
        setError(st.error || 'Analysis failed to start.');
        return;
      }
      setAnalyzing(true);
      setProgress(st.progress);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : String(err));
    }
  };

  // Auto-analyze on open, when enabled. Guarded by a ref so it fires once per
  // mount and never re-triggers while an analysis is already running or done.
  const autoAnalyzeTried = useRef(false);
  useEffect(() => {
    if (autoAnalyzeTried.current) return;
    if (!settings?.auto_analyze || !game) return;
    if (game.analysis_status !== 'none') return;
    autoAnalyzeTried.current = true;
    void startAnalysis();
    // startAnalysis is stable enough for this one-shot; see the ref guard.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings?.auto_analyze, game]);

  // Map ply -> analysed move (if available).
  const movesByPly = useMemo(() => {
    const m = new Map<number, MoveDTO>();
    game?.moves.forEach((mv) => m.set(mv.ply, mv));
    return m;
  }, [game]);

  // Reset the explanation whenever we move to a different ply.
  useEffect(() => {
    setExplainText(null);
    setExplainError(null);
  }, [nav.ply]);

  // Sound the move you navigate onto. The ref skips the very first render so
  // restoring a remembered ply on mount is silent — only user-driven steps make
  // noise, which also keeps us on the right side of autoplay policies.
  const lastSoundedPly = useRef<number | null>(null);
  useEffect(() => {
    const previous = lastSoundedPly.current;
    lastSoundedPly.current = nav.ply;
    if (previous === null || previous === nav.ply) return;
    if (exploring || nav.ply === 0 || !replay) return;
    const landed = replay.plies[nav.ply - 1];
    if (landed) playSoundEffect(soundForSan(landed.san));
  }, [nav.ply, exploring, replay, playSoundEffect]);

  // Current board FEN and eval for the mainline.
  const mainlineFen = replay?.fenAt(nav.ply) ?? new Chess().fen();
  const currentMove = movesByPly.get(nav.ply);
  // Eval shown: after the current move (or the start eval at ply 0).
  const currentEval =
    nav.ply === 0
      ? movesByPly.get(1)?.eval_before ?? 0
      : currentMove?.eval_after ?? 0;

  const hasAnalysis = game?.analysis_status === 'done';

  // ---- Explore mode ----
  const exitExplore = useCallback(() => {
    exploreSeq.current += 1; // invalidate any in-flight eval
    setExploring(false);
    setExploreFen('');
    setExploreMoves([]);
    setExploreInfo(null);
    setExploreThinking(false);
  }, []);

  /** Evaluate an explored position AND classify the move that produced it.
   *
   * One request does both (the backend reuses the full-game classification
   * code at the lighter explore depth). The sequence guard means a slow earlier
   * reply can neither flicker the eval bar nor badge the wrong move. */
  const evaluateExplored = useCallback(
    (fenBefore: string, moveUci: string, fenAfter: string, moveIndex: number) => {
      const seq = ++exploreSeq.current;
      setExploreThinking(true);
      void api
        .explore({ fen: fenAfter, fenBefore, moveUci })
        .then((r) => {
          if (seq !== exploreSeq.current) return; // superseded
          setExploreInfo(r);
          setExploreEvalCp(r.eval_cp);
          if (r.classification) {
            setExploreMoves((prev) =>
              prev.map((m, i) =>
                i === moveIndex ? { ...m, classification: r.classification } : m,
              ),
            );
          }
        })
        .catch(() => {
          if (seq !== exploreSeq.current) return;
          setExploreInfo(null); // keep the last eval on the bar
        })
        .finally(() => {
          if (seq === exploreSeq.current) setExploreThinking(false);
        });
    },
    [],
  );

  // Playing a move on the board automatically forks into explore mode. On the
  // mainline it branches from the position on screen; inside a variation it
  // extends that variation.
  const onPieceDrop = (sourceSquare: Square, targetSquare: Square): boolean => {
    const baseFen = exploring ? exploreFen : mainlineFen;
    const chess = new Chess(baseFen);
    let san: string;
    try {
      const move = chess.move({
        from: sourceSquare,
        to: targetSquare,
        promotion: 'q',
      });
      san = move.san;
    } catch {
      return false; // illegal move — board snaps back
    }
    // Playing a move enters explore mode, which takes over from auto-play.
    stopAutoPlay();

    const newFen = chess.fen();
    playSoundEffect(soundForSan(san));
    const entry: ExploreMove = {
      san,
      from: sourceSquare,
      to: targetSquare,
      classification: '',
    };
    // Index this move will occupy, so the async classification lands on it.
    const moveIndex = exploring ? exploreMoves.length : 0;
    if (!exploring) {
      setExploring(true);
      setExploreMoves([entry]);
      // Seed the bar with the mainline eval so it never blanks on entry.
      setExploreEvalCp(currentEval);
    } else {
      setExploreMoves((prev) => [...prev, entry]);
    }
    setExploreFen(newFen);
    evaluateExplored(baseFen, `${sourceSquare}${targetSquare}`, newFen, moveIndex);
    return true;
  };

  // ---- Whole-game auto-play ----
  const stopAutoPlay = useCallback(() => {
    if (autoPlayTimerRef.current !== null) {
      window.clearTimeout(autoPlayTimerRef.current);
      autoPlayTimerRef.current = null;
    }
    setAutoPlaying(false);
  }, []);

  // Step forward on a timer. One move per tick so each lands with the board's
  // own animation, and it stops by itself at the final ply.
  useEffect(() => {
    if (!autoPlaying) return;
    if (exploring || nav.ply >= totalPlies) {
      stopAutoPlay();
      return;
    }
    autoPlayTimerRef.current = window.setTimeout(() => {
      nav.next();
    }, analyzerPrefs.autoPlayMs);
    return () => {
      if (autoPlayTimerRef.current !== null) {
        window.clearTimeout(autoPlayTimerRef.current);
        autoPlayTimerRef.current = null;
      }
    };
  }, [
    autoPlaying, nav.ply, totalPlies, exploring, analyzerPrefs.autoPlayMs,
    nav, stopAutoPlay,
  ]);

  // Never leave a timer behind.
  useEffect(() => stopAutoPlay, [stopAutoPlay]);

  // ---- Re-analyze ----
  const reanalyze = useCallback(async () => {
    setReanalyzing(true);
    setError(null);
    setExplainText(null);
    stopAutoPlay();
    try {
      // force=true discards the cached analysis and restarts whatever the
      // current status is — which is also how a game left stuck on "running"
      // by an interrupted older run gets unstuck.
      const st = await api.analyze(id, { force: true });
      if (st.status === 'error') {
        setError(st.error || 'Analysis failed to start.');
        return;
      }
      setAnalyzing(true);
      setProgress(st.progress);
      // Drop the cached detail so the UI stops showing the old numbers.
      setGame((prev) =>
        prev ? { ...prev, analysis_status: 'running', moves: [] } : prev,
      );
    } catch (err) {
      setError(err instanceof ApiError ? err.message : String(err));
    } finally {
      setReanalyzing(false);
    }
  }, [id, stopAutoPlay]);

  // ---- Guided mate playback ----
  const clearMateTimer = useCallback(() => {
    if (mateTimerRef.current !== null) {
      window.clearTimeout(mateTimerRef.current);
      mateTimerRef.current = null;
    }
  }, []);

  const exitMatePlayback = useCallback(() => {
    clearMateTimer();
    setMateAuto(false);
    setMatePlayback(null);
  }, [clearMateTimer]);

  /** Move within the mate line. Any manual step stops the auto-advance. */
  const stepMate = useCallback(
    (to: number | ((current: number) => number), manual = true) => {
      if (manual) {
        clearMateTimer();
        setMateAuto(false);
      }
      setMatePlayback((prev) => {
        if (!prev) return prev;
        const target = typeof to === 'function' ? to(prev.index) : to;
        const index = Math.max(0, Math.min(prev.moves.length, target));
        if (index !== prev.index && index > 0) {
          playSoundEffect(soundForSan(prev.moves[index - 1].san));
        }
        return { ...prev, index };
      });
    },
    [clearMateTimer, playSoundEffect],
  );

  /** Fetch the forced line for the position on the board and start playing it.
   *
   * The line comes from the backend rather than the move's cached PV: that PV
   * is truncated when stored, so for anything past a short mate it would stop
   * before checkmate. */
  const showMate = useCallback(
    async (baseFen: string, evalCp: number, mateIn: number) => {
      setMateLoading(true);
      setError(null);
      try {
        const line = await api.mateLine(baseFen);
        if (line.moves.length === 0) {
          setError('The engine did not return a mating line for this position.');
          return;
        }
        if (exploring) exitExplore();
        setMatePlayback({
          baseFen,
          baseEvalCp: evalCp,
          mateIn: line.mate_in ?? mateIn,
          moves: line.moves,
          index: 0,
          reachesMate: line.reaches_mate,
        });
        setMateAuto(true);
      } catch (err) {
        setError(err instanceof ApiError ? err.message : String(err));
      } finally {
        setMateLoading(false);
      }
    },
    [exploring, exitExplore],
  );

  // Auto-advance one move at a time, so each step animates on the board.
  useEffect(() => {
    if (!mateAuto || !matePlayback) return;
    if (matePlayback.index >= matePlayback.moves.length) {
      setMateAuto(false);
      return;
    }
    mateTimerRef.current = window.setTimeout(() => {
      stepMate((i) => i + 1, false);
    }, MATE_STEP_MS);
    return clearMateTimer;
  }, [mateAuto, matePlayback, stepMate, clearMateTimer]);

  // Never leave a timer running behind us.
  useEffect(() => clearMateTimer, [clearMateTimer]);

  /** Navigate the mainline, leaving explore mode if we were in it. */
  const goToMainlinePly = useCallback(
    (ply: number) => {
      // Any deliberate navigation takes over from auto-play. The auto-play
      // timer calls nav.next() directly, so it does not cancel itself here.
      stopAutoPlay();
      if (exploring) exitExplore();
      if (matePlayback) exitMatePlayback();
      nav.goTo(ply);
    },
    [exploring, exitExplore, matePlayback, exitMatePlayback, nav, stopAutoPlay],
  );

  const navButton = (label: string, action: () => void) => (
    <button
      className="btn secondary"
      onClick={() => {
        stopAutoPlay();
        if (exploring) exitExplore();
        if (matePlayback) exitMatePlayback();
        action();
      }}
    >
      {label}
    </button>
  );

  const explain = async () => {
    if (!currentMove) return;
    setExplainLoading(true);
    setExplainError(null);
    try {
      const r = await api.explain(id, currentMove.ply);
      setExplainText(r.text);
    } catch (err) {
      setExplainError(err instanceof ApiError ? err.message : String(err));
    } finally {
      setExplainLoading(false);
    }
  };

  if (error && !game) {
    return (
      <div>
        <Link to="/" onClick={() => setLastGameRoute(null)}>
          ← Back to games
        </Link>
        <div className="error">{error}</div>
      </div>
    );
  }
  if (!game || !replay) {
    return (
      <div>
        <Spinner label="Loading game…" />
      </div>
    );
  }

  // Which line the board is showing. Mate playback wins, then an explored
  // variation, then the real game.
  const mateStep =
    matePlayback && matePlayback.index > 0
      ? matePlayback.moves[matePlayback.index - 1]
      : null;
  const boardFen = matePlayback
    ? mateStep?.fen_after ?? matePlayback.baseFen
    : exploring
      ? exploreFen
      : mainlineFen;
  // The eval bar stays live in every mode: during mate playback the line is
  // forced, so the position's eval stands for the whole sequence.
  const barEval = matePlayback
    ? matePlayback.baseEvalCp
    : exploring
      ? exploreEvalCp
      : currentEval;

  // Is a forced mate available from the position currently on the board?
  // Derived from the eval we already have (the MATE_SCORE encoding is
  // lossless), so no extra request and it works for cached analysis.
  const mateIn = mateInFromCp(barEval, whiteToMoveFromFen(boardFen));
  // 0 means "already checkmated", which has no sequence left to play out.
  const canShowMate = mateIn !== null && mateIn !== 0 && !matePlayback;

  // Highlight the last move on whichever line is on screen. The library expects
  // style objects as Record<string, string | number>, not React CSSProperties.
  const mainlineLast = nav.ply > 0 ? replay.plies[nav.ply - 1] : undefined;
  const exploreLast = exploreMoves[exploreMoves.length - 1];
  const highlightFrom = mateStep
    ? mateStep.uci.slice(0, 2)
    : exploring
      ? exploreLast?.from
      : mainlineLast?.from;
  const highlightTo = mateStep
    ? mateStep.uci.slice(2, 4)
    : exploring
      ? exploreLast?.to
      : mainlineLast?.to;
  const squareStyles: Partial<Record<Square, Record<string, string | number>>> =
    highlightFrom && highlightTo
      ? {
          [highlightFrom as Square]: LAST_MOVE_HIGHLIGHT,
          [highlightTo as Square]: LAST_MOVE_HIGHLIGHT,
        }
      : {};

  const currentStyle = classStyle(currentMove?.classification ?? '');

  // "Best move" suggestion arrow, chess.com-style.
  //  * Mainline: the engine's best move from the position BEFORE the move at
  //    this ply — i.e. "you played X, the best move was Y". Suppressed when the
  //    played move already WAS the best move, at the start position, and before
  //    the game has been analysed (no best-move data exists yet).
  //  * Explore: the best continuation from the position now on the board. Held
  //    back while a request is in flight, since `exploreInfo` still describes
  //    the previous position and the arrow would point at the wrong squares.
  // Arrow squares are absolute; react-chessboard maps them through the current
  // board orientation, so flipping needs no special handling here.
  const bestArrows: Arrow[] = [];
  {
    // Where each arrow's move comes from, per mode. Mate playback shows none:
    // the whole line is already being demonstrated.
    const bestUci = matePlayback
      ? ''
      : exploring
        ? exploreThinking
          ? ''
          : exploreInfo?.best_move_uci ?? ''
        : hasAnalysis && nav.ply > 0 && currentMove?.best_move_uci &&
            currentMove.uci !== currentMove.best_move_uci
          ? currentMove.best_move_uci
          : '';
    const secondUci = matePlayback
      ? ''
      : exploring
        ? exploreThinking
          ? ''
          : exploreInfo?.second_best_uci ?? ''
        : hasAnalysis && nav.ply > 0
          ? currentMove?.second_best_uci ?? ''
          : '';

    if (analyzerPrefs.bestArrow && bestUci) {
      const arrow = arrowFromUci(bestUci, BEST_MOVE_ARROW_COLOR);
      if (arrow) bestArrows.push(arrow);
    }
    // Drawn second so it layers over the best arrow if they share a square,
    // and skipped when it duplicates the best move.
    if (
      analyzerPrefs.secondBestArrow &&
      secondUci &&
      secondUci !== bestUci
    ) {
      const arrow = arrowFromUci(secondUci, SECOND_BEST_ARROW_COLOR);
      if (arrow) bestArrows.push(arrow);
    }
  }

  return (
    <div>
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          marginBottom: 12,
        }}
      >
        <Link to="/" onClick={() => setLastGameRoute(null)}>
          ← Back to games
        </Link>
        <div>
          <strong>{game.white}</strong> ({game.white_rating}) vs{' '}
          <strong>{game.black}</strong> ({game.black_rating}) · {game.result_raw}
          {game.opening_name && (
            <span className="muted">
              {' '}
              · {game.opening_name} {game.eco && `(${game.eco})`}
            </span>
          )}
        </div>
      </div>

      {error && <div className="error">{error}</div>}

      <div className="analyzer">
        <div className="board-column">
          {/* Bar + board only: keeps the bar's height equal to the board's. */}
          <div className="board-row">
            <EvalBar cp={barEval} flipped={flipped} />
            <div className="board-wrap" style={{ position: 'relative' }}>
              <Chessboard
                position={boardFen}
                boardOrientation={flipped ? 'black' : 'white'}
                // Draggable on the mainline (a move forks into explore), but
                // not during the guided mate replay.
                arePiecesDraggable={!matePlayback}
                onPieceDrop={onPieceDrop}
                customSquareStyles={squareStyles}
                customArrows={bestArrows}
                customBoardStyle={BOARD_STYLE}
                customLightSquareStyle={board.lightSquare}
                customDarkSquareStyle={board.darkSquare}
                animationDuration={board.animationMs}
                showBoardNotation={board.showCoordinates}
                customPieces={board.customPieces}
              />
              {/* Classification badge on the destination square of whichever
                  move produced the position on screen. */}
              {analyzerPrefs.moveTypeIcon && !exploring && !matePlayback &&
                mainlineLast && currentMove?.classification && (
                <MoveBadgeOverlay
                  square={mainlineLast.to}
                  classification={currentMove.classification}
                  flipped={flipped}
                />
              )}
              {analyzerPrefs.moveTypeIcon && exploring && !matePlayback &&
                exploreLast?.classification && (
                <MoveBadgeOverlay
                  square={exploreLast.to}
                  classification={exploreLast.classification}
                  flipped={flipped}
                />
              )}
            </div>
          </div>

          <div className="toolbar">
            {navButton('⏮', nav.start)}
            {navButton('◀', nav.prev)}
            {/* Auto-play sits in the middle of the transport controls. */}
            <button
              className={`btn${autoPlaying ? '' : ' secondary'}`}
              onClick={() => {
                if (autoPlaying) {
                  stopAutoPlay();
                  return;
                }
                if (exploring) exitExplore();
                if (matePlayback) exitMatePlayback();
                // Restart from the beginning if we are already at the end.
                if (nav.ply >= totalPlies) nav.start();
                setAutoPlaying(true);
              }}
              aria-pressed={autoPlaying}
              title={
                autoPlaying
                  ? 'Pause auto-play'
                  : 'Play the game through automatically'
              }
            >
              {autoPlaying ? '❚❚' : '▶▶'}
            </button>
            {navButton('▶', nav.next)}
            {navButton('⏭', nav.end)}
            <button className="btn secondary" onClick={() => setFlipped((f) => !f)}>
              ⇅ Flip
            </button>
            {/* Display options moved off the toolbar into this panel. */}
            <button
              className="btn secondary"
              onClick={() => setShowAnalysisPanel((v) => !v)}
              aria-expanded={showAnalysisPanel}
              title="Analysis display settings"
            >
              ⚙ Analysis
            </button>
            {exploring && (
              <button className="btn" onClick={exitExplore}>
                ← Return to game
              </button>
            )}
            {/* Only shown when the engine says this position is a forced mate
                with a sequence left to play. */}
            {canShowMate && mateIn !== null && (
              <button
                className="btn btn-mate"
                onClick={() => void showMate(boardFen, barEval, mateIn)}
                disabled={mateLoading}
                title={
                  mateIn > 0
                    ? `The side to move forces mate in ${mateIn}`
                    : `The side to move is mated in ${Math.abs(mateIn)}`
                }
              >
                {mateLoading ? <Spinner /> : mateButtonLabel(mateIn)}
              </button>
            )}
          </div>

          {/* Analyzer display settings. Rendered inline under the toolbar so it
              cannot overlap the board or shift it. */}
          {showAnalysisPanel && (
            <div className="card analysis-panel">
              <div className="analysis-panel-head">
                <strong>Analysis display</strong>
                <button
                  className="btn secondary analysis-panel-close"
                  onClick={() => setShowAnalysisPanel(false)}
                  aria-label="Close analysis settings"
                >
                  ✕
                </button>
              </div>

              <label className="analysis-opt">
                <input
                  type="checkbox"
                  checked={analyzerPrefs.bestArrow}
                  onChange={(e) =>
                    patchAnalyzerPrefs({ bestArrow: e.target.checked })
                  }
                />
                <span
                  className="arrow-swatch"
                  style={{ background: BEST_MOVE_ARROW_COLOR }}
                />
                Best move arrow
              </label>

              <label className="analysis-opt">
                <input
                  type="checkbox"
                  checked={analyzerPrefs.secondBestArrow}
                  onChange={(e) =>
                    patchAnalyzerPrefs({ secondBestArrow: e.target.checked })
                  }
                />
                <span
                  className="arrow-swatch"
                  style={{ background: SECOND_BEST_ARROW_COLOR }}
                />
                Second best move arrow
              </label>

              <label className="analysis-opt">
                <input
                  type="checkbox"
                  checked={analyzerPrefs.moveTypeIcon}
                  onChange={(e) =>
                    patchAnalyzerPrefs({ moveTypeIcon: e.target.checked })
                  }
                />
                Move-type icon on the board
              </label>

              <div className="field">
                <label htmlFor="an-explore-depth">
                  Explore engine depth ({exploreDepth})
                </label>
                <input
                  id="an-explore-depth"
                  type="range"
                  min={6}
                  max={20}
                  value={exploreDepth}
                  onChange={(e) => setExploreDepth(Number(e.target.value))}
                  onPointerUp={commitExploreDepth}
                  onKeyUp={commitExploreDepth}
                />
                <span className="hint">
                  Used when you play your own moves on the board. Lower is
                  snappier; takes effect on the next explored move.
                </span>
              </div>

              <div className="field">
                <label htmlFor="an-autoplay">
                  Auto-play speed ({(analyzerPrefs.autoPlayMs / 1000).toFixed(1)}s
                  per move)
                </label>
                <input
                  id="an-autoplay"
                  type="range"
                  min={200}
                  max={3000}
                  step={100}
                  value={analyzerPrefs.autoPlayMs}
                  onChange={(e) =>
                    patchAnalyzerPrefs({ autoPlayMs: Number(e.target.value) })
                  }
                />
                <span className="hint">
                  Speed of the ▶▶ button in the controls above.
                </span>
              </div>
            </div>
          )}

          {/* Mate playback controls, replacing the usual move readout while a
              forced line is being stepped through. */}
          {matePlayback && (
            <div className="card mate-panel">
              <div className="mate-panel-row">
                <span className="variation-tag mate-tag">
                  {mateTagLabel(matePlayback.mateIn)}
                </span>
                <span className="muted" style={{ fontSize: '0.8125rem' }}>
                  move {matePlayback.index} / {matePlayback.moves.length}
                </span>
                <div className="spacer" />
                <button
                  className="btn secondary"
                  onClick={() => stepMate(0)}
                  disabled={matePlayback.index === 0}
                >
                  ⏮
                </button>
                <button
                  className="btn secondary"
                  onClick={() => stepMate((i) => i - 1)}
                  disabled={matePlayback.index === 0}
                >
                  ◀
                </button>
                <button
                  className="btn secondary"
                  onClick={() => stepMate((i) => i + 1)}
                  disabled={matePlayback.index >= matePlayback.moves.length}
                >
                  ▶
                </button>
                <button
                  className="btn secondary"
                  onClick={() => stepMate(matePlayback.moves.length)}
                  disabled={matePlayback.index >= matePlayback.moves.length}
                >
                  ⏭
                </button>
                <button className="btn" onClick={exitMatePlayback}>
                  ← Return to game
                </button>
              </div>

              {/* The line itself; click any move to jump to it. */}
              <div className="mate-line">
                {matePlayback.moves.map((m, i) => (
                  <button
                    key={`${i}-${m.uci}`}
                    className={`btn secondary mate-move${
                      matePlayback.index === i + 1 ? ' is-current' : ''
                    }`}
                    onClick={() => stepMate(i + 1)}
                  >
                    {m.san}
                  </button>
                ))}
              </div>

              {!matePlayback.reachesMate && (
                <span className="hint">
                  The engine ran out of search budget before reaching mate; this
                  is the best forced line it found.
                </span>
              )}
            </div>
          )}

          {/* Move classification notification — shown in BOTH modes. While
              exploring it describes the mainline move you branched from. */}
          <div style={{ marginTop: 6 }} className="muted">
            Eval: <strong>{formatEval(barEval)}</strong>
            {mateIn !== null && mateIn !== 0 && (
              <>
                {' '}
                <span
                  className="variation-tag mate-tag"
                  title={
                    mateIn > 0
                      ? `The side to move mates in ${mateIn}`
                      : `The side to move is mated in ${Math.abs(mateIn)}`
                  }
                >
                  M{Math.abs(mateIn)}
                </span>
              </>
            )}
            {currentMove && currentStyle && (
              <>
                {' '}· {exploring ? 'branched from ' : ''}
                {currentMove.san}{' '}
                <span
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 6,
                    verticalAlign: 'middle',
                  }}
                >
                  <ClassificationIcon
                    classification={currentMove.classification}
                    size={ICON_SIZE.inline}
                  />
                  <strong style={{ color: currentStyle.color }}>
                    {currentStyle.label}
                  </strong>
                </span>
              </>
            )}
          </div>

          {exploring && (
            <div>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 6,
                  flexWrap: 'wrap',
                }}
              >
                <span className="variation-tag">Variation</span>
                {exploreMoves.map((m, i) => (
                  <span
                    key={`${i}-${m.san}`}
                    style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}
                  >
                    <span style={{ fontWeight: 600 }}>{m.san}</span>
                    {m.classification && (
                      <ClassificationIcon
                        classification={m.classification}
                        size={ICON_SIZE.compact}
                      />
                    )}
                  </span>
                ))}
              </div>
              <div className="muted" style={{ marginTop: 4 }}>
                {exploreThinking ? (
                  <Spinner label="Engine thinking…" />
                ) : exploreInfo ? (
                  <>
                    Engine: {formatEval(exploreInfo.eval_cp)} · best{' '}
                    {exploreInfo.best_move_san}
                  </>
                ) : (
                  'Engine unavailable for this position.'
                )}
              </div>
            </div>
          )}

          {hasAnalysis && (
            <EvalGraph
              moves={game.moves}
              currentPly={nav.ply}
              onSelect={goToMainlinePly}
            />
          )}
        </div>

        <div className="side-panel">
          {/* Analysis control / progress */}
          {!hasAnalysis && (
            <div className="card">
              {analyzing ? (
                <div>
                  <div style={{ marginBottom: 8 }}>
                    <Spinner label={`Analyzing… ${Math.round(progress * 100)}%`} />
                  </div>
                  <div className="progress-bar">
                    <div className="fill" style={{ width: `${progress * 100}%` }} />
                  </div>
                </div>
              ) : (
                <div>
                  <p className="muted" style={{ marginTop: 0 }}>
                    This game is not analysed yet.
                  </p>
                  <button className="btn" onClick={startAnalysis}>
                    Analyze with Stockfish
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Explanation — still about the mainline move at this ply. */}
          {hasAnalysis && (
            <div className="card">
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                }}
              >
                <strong>AI explanation</strong>
                <button
                  className="btn secondary"
                  onClick={explain}
                  disabled={!explainAvailable || !currentMove || explainLoading}
                  title={
                    !explainAvailable
                      ? 'Add a Gemini API key in Settings to enable explanations.'
                      : !currentMove
                        ? 'Step to a move first.'
                        : ''
                  }
                >
                  {explainLoading ? <Spinner /> : 'Explain this move'}
                </button>
              </div>
              {explainError && <div className="error">{explainError}</div>}
              {explainText && (
                <div className="explain-box" style={{ marginTop: 10 }}>
                  {explainText}
                </div>
              )}
            </div>
          )}

          {/* Summary */}
          {hasAnalysis && (
            <GameSummary game={game} onJumpToPly={goToMainlinePly} />
          )}

          {/* Re-analyze: available whenever an analysis exists OR the game is
              wedged on a stale "running" row from an interrupted older run. */}
          {(hasAnalysis || game.analysis_status === 'running') && !analyzing && (
            <button
              className="btn secondary"
              onClick={() => void reanalyze()}
              disabled={reanalyzing}
              title="Discard the cached analysis and run a fresh one"
            >
              {reanalyzing ? <Spinner label="Restarting…" /> : '↻ Re-analyze'}
            </button>
          )}

          {/* Move list — clicking a move returns to the mainline. */}
          <MoveList
            moves={moveListData(game, replay)}
            currentPly={exploring ? -1 : nav.ply}
            onSelect={goToMainlinePly}
          />
        </div>
      </div>
    </div>
  );
}

// Accepts only well-formed algebraic squares, so the cast to the library's
// `Square` literal union below is safe for values coming off the wire.
const SQUARE_PATTERN = /^[a-h][1-8]$/;

/** Turn a UCI move ("e2e4", "e7e8q") into a board arrow, or null if unusable. */
function arrowFromUci(uci: string, color: string): Arrow | null {
  if (uci.length < 4) return null;
  const from = uci.slice(0, 2);
  const to = uci.slice(2, 4);
  if (!SQUARE_PATTERN.test(from) || !SQUARE_PATTERN.test(to)) return null;
  return [from as Square, to as Square, color];
}

// Build the move list from analysed moves when available, else from the raw PGN
// replay (so navigation works before analysis).
function moveListData(
  game: GameDetail,
  replay: ReturnType<typeof parsePgn>,
): MoveDTO[] {
  if (game.moves.length > 0) return game.moves;
  return replay.plies.map((p) => ({
    ply: p.ply,
    move_number: p.moveNumber,
    color: p.color,
    san: p.san,
    uci: `${p.from}${p.to}`,
    fen_before: '',
    fen_after: p.fenAfter,
    eval_before: 0,
    eval_after: 0,
    cpl: 0,
    best_move_uci: '',
    best_move_san: '',
    second_best_uci: '',
    second_best_san: '',
    pv: [],
    classification: '',
  }));
}
