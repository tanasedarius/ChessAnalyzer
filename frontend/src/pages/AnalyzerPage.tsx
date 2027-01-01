import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import { Chessboard } from 'react-chessboard';
import type { Arrow, Square } from 'react-chessboard/dist/chessboard/types';
import { Chess } from 'chess.js';
import { api, ApiError } from '../api/client';
import type { GameDetail, MoveDTO } from '../api/types';
import { parsePgn } from '../chess/pgn';
import { classStyle } from '../chess/classification';
import { mateInFromCp, whiteToMoveFromFen } from '../chess/eval';
import { BOARD_STYLE, LAST_MOVE_HIGHLIGHT } from '../chess/boardTheme';
import { suggestionArrows } from '../chess/arrows';
import { useBoardPreferences, useSound } from '../hooks/useAppPreferences';
import { soundForSan } from '../audio/sounds';
import { EvalBar } from '../components/EvalBar';
import { EvalGraph } from '../components/EvalGraph';
import { MoveList } from '../components/MoveList';
import { MoveBadgeOverlay } from '../components/MoveBadgeOverlay';
import { AnalysisDisplayPanel } from '../components/AnalysisDisplayPanel';
import { GameSummary } from '../components/GameSummary';
import { AnalysisProgressCard } from '../components/analyzer/AnalysisProgressCard';
import { EvalReadout } from '../components/analyzer/EvalReadout';
import { ExplainPanel } from '../components/analyzer/ExplainPanel';
import { MatePanel } from '../components/analyzer/MatePanel';
import { PlaybackControls } from '../components/analyzer/PlaybackControls';
import { VariationStrip } from '../components/analyzer/VariationStrip';
import { useAutoPlay } from '../hooks/useAutoPlay';
import { useExplore } from '../hooks/useExplore';
import { useMatePlayback } from '../hooks/useMatePlayback';
import { useGameNavigation } from '../hooks/useGameNavigation';
import { useSession } from '../context/SessionContext';
import { useSettings } from '../context/SettingsContext';
import { Spinner } from '../components/Spinner';

const POLL_MS = 1200;

/**
 * Game analyzer: board, navigation, explore mode, mate playback and the
 * analysis side panel.
 *
 * This component orchestrates. The self-contained pieces live next door:
 * explore state in `useExplore`, auto-play in `useAutoPlay`, the forced-mate
 * walkthrough in `useMatePlayback`, and the presentational blocks in
 * `components/analyzer/`.
 */
export function AnalyzerPage() {
  const { id = '' } = useParams();
  const { getGame, putGame, getView, putView, setLastGameRoute } = useSession();
  const { settings } = useSettings();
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

  const [showAnalysisPanel, setShowAnalysisPanel] = useState(false);
  const [reanalyzing, setReanalyzing] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [progress, setProgress] = useState(0);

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

  const explore = useExplore();

  const nav = useGameNavigation(
    totalPlies,
    explore.exploring,
    restoredView.current?.ply ?? 0,
  );

  const autoPlay = useAutoPlay({
    ply: nav.ply,
    totalPlies,
    next: nav.next,
    goToStart: nav.start,
    blocked: explore.exploring,
    delayMs: analyzerPrefs.autoPlayMs,
  });

  const mate = useMatePlayback({
    playSoundEffect,
    onBeforeStart: explore.exit,
    onError: setError,
  });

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

  /** Start or pause auto-play. Shared by the ▶▶ button and the Space key, so
   * both behave identically. */
  const toggleAutoPlay = useCallback(() => {
    if (autoPlay.playing) {
      autoPlay.stop();
      return;
    }
    if (explore.exploring) explore.exit();
    if (mate.playback) mate.exit();
    autoPlay.start();
  }, [autoPlay, explore, mate]);

  // The key handler below is registered once, so it reads the latest action
  // from a ref instead of closing over a stale render.
  const toggleAutoPlayRef = useRef(toggleAutoPlay);
  useEffect(() => {
    toggleAutoPlayRef.current = toggleAutoPlay;
  }, [toggleAutoPlay]);

  // Board shortcuts that belong to this page: F flips, Space toggles auto-play.
  // Move navigation (arrows) lives in useGameNavigation. Ignored while typing,
  // and Space is prevented so it cannot scroll the page.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      const tag = el?.tagName ?? '';
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(tag)) return;
      if (e.key === 'f' || e.key === 'F') {
        e.preventDefault();
        setFlipped((f) => !f);
      } else if (e.key === ' ') {
        // The browser uses Space to activate a focused control; hijacking it
        // would break keyboard use of the toolbar.
        if (['BUTTON', 'A'].includes(tag) || el?.getAttribute('role') === 'button') {
          return;
        }
        e.preventDefault();
        toggleAutoPlayRef.current();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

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
    if (explore.exploring || nav.ply === 0 || !replay) return;
    const landed = replay.plies[nav.ply - 1];
    if (landed) playSoundEffect(soundForSan(landed.san));
  }, [nav.ply, explore.exploring, replay, playSoundEffect]);

  // Current board FEN and eval for the mainline.
  const mainlineFen = replay?.fenAt(nav.ply) ?? new Chess().fen();
  const currentMove = movesByPly.get(nav.ply);
  // Eval shown: after the current move (or the start eval at ply 0).
  const currentEval =
    nav.ply === 0
      ? movesByPly.get(1)?.eval_before ?? 0
      : currentMove?.eval_after ?? 0;

  const hasAnalysis = game?.analysis_status === 'done';

  // Playing a move on the board automatically forks into explore mode. On the
  // mainline it branches from the position on screen; inside a variation it
  // extends that variation.
  const onPieceDrop = (sourceSquare: Square, targetSquare: Square): boolean => {
    const baseFen = explore.exploring ? explore.fen : mainlineFen;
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
    autoPlay.stop();
    playSoundEffect(soundForSan(san));
    explore.playMove({
      baseFen,
      fenAfter: chess.fen(),
      san,
      from: sourceSquare,
      to: targetSquare,
      seedEvalCp: currentEval,
    });
    return true;
  };

  // ---- Re-analyze ----
  const reanalyze = useCallback(async () => {
    setReanalyzing(true);
    setError(null);
    setExplainText(null);
    autoPlay.stop();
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
  }, [id, autoPlay]);

  /** Leave every variation view and stop auto-play: what any deliberate
   * navigation does before it moves. */
  const returnToMainline = useCallback(() => {
    autoPlay.stop();
    if (explore.exploring) explore.exit();
    if (mate.playback) mate.exit();
  }, [autoPlay, explore, mate]);

  /** Navigate the mainline, leaving explore mode if we were in it. */
  const goToMainlinePly = useCallback(
    (ply: number) => {
      // Any deliberate navigation takes over from auto-play. The auto-play
      // timer calls nav.next() directly, so it does not cancel itself here.
      returnToMainline();
      nav.goTo(ply);
    },
    [returnToMainline, nav],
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
  const boardFen = mate.playback
    ? mate.currentStep?.fen_after ?? mate.playback.baseFen
    : explore.exploring
      ? explore.fen
      : mainlineFen;
  // The eval bar stays live in every mode: during mate playback the line is
  // forced, so the position's eval stands for the whole sequence.
  const barEval = mate.playback
    ? mate.playback.baseEvalCp
    : explore.exploring
      ? explore.evalCp
      : currentEval;

  // Is a forced mate available from the position currently on the board?
  // Derived from the eval we already have (the MATE_SCORE encoding is
  // lossless), so no extra request and it works for cached analysis.
  const mateIn = mateInFromCp(barEval, whiteToMoveFromFen(boardFen));
  // 0 means "already checkmated", which has no sequence left to play out.
  const canShowMate = mateIn !== null && mateIn !== 0 && !mate.playback;

  // Highlight the last move on whichever line is on screen. The library expects
  // style objects as Record<string, string | number>, not React CSSProperties.
  const mainlineLast = nav.ply > 0 ? replay.plies[nav.ply - 1] : undefined;
  const exploreLast = explore.moves[explore.moves.length - 1];
  const highlightFrom = mate.currentStep
    ? mate.currentStep.uci.slice(0, 2)
    : explore.exploring
      ? exploreLast?.from
      : mainlineLast?.from;
  const highlightTo = mate.currentStep
    ? mate.currentStep.uci.slice(2, 4)
    : explore.exploring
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

  // The eval bar is a shared display preference, so the same toggle governs
  // this board and the puzzle board.
  const showEvalBar = analyzerPrefs.evalBar;

  // "Best move" suggestion arrow, chess.com-style.
  //  * Mainline: the engine's best move from the position BEFORE the move at
  //    this ply — i.e. "you played X, the best move was Y". Suppressed when the
  //    played move already WAS the best move, at the start position, and before
  //    the game has been analysed (no best-move data exists yet).
  //  * Explore: the best continuation from the position now on the board. Held
  //    back while a request is in flight, since `explore.info` still describes
  //    the previous position and the arrow would point at the wrong squares.
  // Mate playback shows none: the whole line is already being demonstrated. The
  // toggles and the "skip a duplicate second-best" rule live in
  // suggestionArrows.
  const bestArrows: Arrow[] = suggestionArrows(
    mate.playback
      ? ''
      : explore.exploring
        ? explore.thinking
          ? ''
          : explore.info?.best_move_uci ?? ''
        : hasAnalysis && nav.ply > 0 && currentMove?.best_move_uci &&
            currentMove.uci !== currentMove.best_move_uci
          ? currentMove.best_move_uci
          : '',
    mate.playback
      ? ''
      : explore.exploring
        ? explore.thinking
          ? ''
          : explore.info?.second_best_uci ?? ''
        : hasAnalysis && nav.ply > 0
          ? currentMove?.second_best_uci ?? ''
          : '',
    analyzerPrefs,
  );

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
        <div className={`board-column${showEvalBar ? '' : ' no-eval-bar'}`}>
          {/* Bar + board only: keeps the bar's height equal to the board's. */}
          <div className="board-row">
            {showEvalBar && <EvalBar cp={barEval} flipped={flipped} />}
            <div className="board-wrap" style={{ position: 'relative' }}>
              <Chessboard
                position={boardFen}
                boardOrientation={flipped ? 'black' : 'white'}
                // Draggable on the mainline (a move forks into explore), but
                // not during the guided mate replay.
                arePiecesDraggable={!mate.playback}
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
              {analyzerPrefs.moveTypeIcon && !explore.exploring && !mate.playback &&
                mainlineLast && currentMove?.classification && (
                <MoveBadgeOverlay
                  square={mainlineLast.to}
                  classification={currentMove.classification}
                  flipped={flipped}
                />
              )}
              {analyzerPrefs.moveTypeIcon && explore.exploring && !mate.playback &&
                exploreLast?.classification && (
                <MoveBadgeOverlay
                  square={exploreLast.to}
                  classification={exploreLast.classification}
                  flipped={flipped}
                />
              )}
            </div>
          </div>

          <PlaybackControls
            onNavigate={(action) => {
              returnToMainline();
              action();
            }}
            nav={nav}
            autoPlaying={autoPlay.playing}
            onToggleAutoPlay={toggleAutoPlay}
            onFlip={() => setFlipped((f) => !f)}
            analysisPanelOpen={showAnalysisPanel}
            onToggleAnalysisPanel={() => setShowAnalysisPanel((v) => !v)}
            exploring={explore.exploring}
            onExitExplore={explore.exit}
            mateIn={canShowMate ? mateIn : null}
            mateLoading={mate.loading}
            onShowMate={() => {
              if (mateIn === null) return;
              setError(null);
              void mate.show(boardFen, barEval, mateIn);
            }}
          />

          {/* Analyzer display settings. Rendered inline under the toolbar so it
              cannot overlap the board or shift it. Shared with the puzzle page,
              over one set of preferences. */}
          {showAnalysisPanel && (
            <AnalysisDisplayPanel
              onClose={() => setShowAnalysisPanel(false)}
              showAutoPlay
            />
          )}

          {mate.playback && (
            <MatePanel
              playback={mate.playback}
              onStep={mate.step}
              onExit={mate.exit}
            />
          )}

          <EvalReadout
            evalCp={barEval}
            mateIn={mateIn}
            move={currentMove}
            style={currentStyle}
            exploring={explore.exploring}
          />

          {explore.exploring && (
            <VariationStrip
              moves={explore.moves}
              info={explore.info}
              thinking={explore.thinking}
            />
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
            <AnalysisProgressCard
              analyzing={analyzing}
              progress={progress}
              onStart={() => void startAnalysis()}
            />
          )}

          {/* Explanation — still about the mainline move at this ply. */}
          {hasAnalysis && (
            <ExplainPanel
              available={explainAvailable}
              hasMove={!!currentMove}
              loading={explainLoading}
              text={explainText}
              error={explainError}
              onExplain={() => void explain()}
            />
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
            currentPly={explore.exploring ? -1 : nav.ply}
            onSelect={goToMainlinePly}
          />
        </div>
      </div>
    </div>
  );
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
    classification: '' as const,
  }));
}
