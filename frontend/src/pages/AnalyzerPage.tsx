import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import { Chessboard } from 'react-chessboard';
import type { Square } from 'react-chessboard/dist/chessboard/types';
import { Chess } from 'chess.js';
import { api, ApiError } from '../api/client';
import type { ExploreResponse, GameDetail, MoveDTO } from '../api/types';
import { parsePgn } from '../chess/pgn';
import { classStyle } from '../chess/classification';
import { formatEval } from '../chess/eval';
import {
  ANIMATION_MS,
  BOARD_STYLE,
  DARK_SQUARE,
  LAST_MOVE_HIGHLIGHT,
  LIGHT_SQUARE,
} from '../chess/boardTheme';
import { EvalBar } from '../components/EvalBar';
import { EvalGraph } from '../components/EvalGraph';
import { MoveList } from '../components/MoveList';
import { MoveBadgeOverlay } from '../components/MoveBadgeOverlay';
import { ClassificationIcon } from '../components/ClassificationIcon';
import { GameSummary } from '../components/GameSummary';
import { useGameNavigation } from '../hooks/useGameNavigation';
import { useSession } from '../context/SessionContext';
import { Spinner } from '../components/Spinner';

const POLL_MS = 1200;

export function AnalyzerPage() {
  const { id = '' } = useParams();
  const { getGame, putGame, getView, putView } = useSession();

  // Seed from the session cache so returning from another tab renders the game
  // immediately instead of flashing a spinner and resetting to move 0.
  const [game, setGame] = useState<GameDetail | null>(() => getGame(id) ?? null);
  const restoredView = useRef(getView(id));

  const [error, setError] = useState<string | null>(null);
  const [flipped, setFlipped] = useState(() => restoredView.current?.flipped ?? false);
  const [analyzing, setAnalyzing] = useState(false);
  const [progress, setProgress] = useState(0);

  // Explore (variation) mode. Entered automatically by playing a move on the
  // board; the variation never touches the cached mainline analysis.
  const [exploring, setExploring] = useState(false);
  const [exploreFen, setExploreFen] = useState<string>('');
  const [exploreSans, setExploreSans] = useState<string[]>([]);
  const [exploreInfo, setExploreInfo] = useState<ExploreResponse | null>(null);
  // Held separately from exploreInfo so the eval bar keeps showing a real
  // number while an engine request is in flight, instead of dropping to zero.
  const [exploreEvalCp, setExploreEvalCp] = useState(0);
  const [exploreThinking, setExploreThinking] = useState(false);
  const [exploreLastMove, setExploreLastMove] = useState<{
    from: string;
    to: string;
  } | null>(null);
  // Guards against a slow earlier response overwriting a newer position's eval.
  const exploreSeq = useRef(0);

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
    setExploreSans([]);
    setExploreInfo(null);
    setExploreThinking(false);
    setExploreLastMove(null);
  }, []);

  /** Ask the engine to evaluate an explored position (lighter depth). */
  const evaluateExplored = useCallback((fen: string) => {
    const seq = ++exploreSeq.current;
    setExploreThinking(true);
    void api
      .explore(fen)
      .then((r) => {
        if (seq !== exploreSeq.current) return; // superseded
        setExploreInfo(r);
        setExploreEvalCp(r.eval_cp);
      })
      .catch(() => {
        if (seq !== exploreSeq.current) return;
        setExploreInfo(null); // keep the last eval on the bar
      })
      .finally(() => {
        if (seq === exploreSeq.current) setExploreThinking(false);
      });
  }, []);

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

    const newFen = chess.fen();
    if (!exploring) {
      setExploring(true);
      setExploreSans([san]);
      // Seed the bar with the mainline eval so it never blanks on entry.
      setExploreEvalCp(currentEval);
    } else {
      setExploreSans((prev) => [...prev, san]);
    }
    setExploreFen(newFen);
    setExploreLastMove({ from: sourceSquare, to: targetSquare });
    evaluateExplored(newFen);
    return true;
  };

  /** Navigate the mainline, leaving explore mode if we were in it. */
  const goToMainlinePly = useCallback(
    (ply: number) => {
      if (exploring) exitExplore();
      nav.goTo(ply);
    },
    [exploring, exitExplore, nav],
  );

  const navButton = (label: string, action: () => void) => (
    <button
      className="btn secondary"
      onClick={() => {
        if (exploring) exitExplore();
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
        <Link to="/">← Back to games</Link>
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

  const boardFen = exploring ? exploreFen : mainlineFen;
  // The eval bar stays live in both modes: engine eval of the explored position
  // while exploring, cached mainline eval otherwise.
  const barEval = exploring ? exploreEvalCp : currentEval;

  // Highlight the last move on whichever line is on screen. The library expects
  // style objects as Record<string, string | number>, not React CSSProperties.
  const mainlineLast = nav.ply > 0 ? replay.plies[nav.ply - 1] : undefined;
  const highlightFrom = exploring ? exploreLastMove?.from : mainlineLast?.from;
  const highlightTo = exploring ? exploreLastMove?.to : mainlineLast?.to;
  const squareStyles: Partial<Record<Square, Record<string, string | number>>> =
    highlightFrom && highlightTo
      ? {
          [highlightFrom as Square]: LAST_MOVE_HIGHLIGHT,
          [highlightTo as Square]: LAST_MOVE_HIGHLIGHT,
        }
      : {};

  const currentStyle = classStyle(currentMove?.classification ?? '');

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
        <Link to="/">← Back to games</Link>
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
          <EvalBar cp={barEval} flipped={flipped} />
          <div>
            <div className="board-wrap" style={{ position: 'relative' }}>
              <Chessboard
                position={boardFen}
                boardOrientation={flipped ? 'black' : 'white'}
                // Always draggable: a move on the mainline forks into explore.
                arePiecesDraggable
                onPieceDrop={onPieceDrop}
                customSquareStyles={squareStyles}
                customBoardStyle={BOARD_STYLE}
                customLightSquareStyle={LIGHT_SQUARE}
                customDarkSquareStyle={DARK_SQUARE}
                animationDuration={ANIMATION_MS}
              />
              {/* Classification badge on the mainline move's destination square.
                  Not drawn over a variation, where that square belongs to a
                  different position — the notification below covers that case. */}
              {!exploring && mainlineLast && currentMove?.classification && (
                <MoveBadgeOverlay
                  square={mainlineLast.to}
                  classification={currentMove.classification}
                  flipped={flipped}
                />
              )}
            </div>

            <div className="toolbar" style={{ marginTop: 10 }}>
              {navButton('⏮', nav.start)}
              {navButton('◀', nav.prev)}
              {navButton('▶', nav.next)}
              {navButton('⏭', nav.end)}
              <button className="btn secondary" onClick={() => setFlipped((f) => !f)}>
                ⇅ Flip
              </button>
              {exploring && (
                <button className="btn" onClick={exitExplore}>
                  ← Return to game
                </button>
              )}
            </div>

            {/* Move classification notification — shown in BOTH modes. While
                exploring it describes the mainline move you branched from. */}
            <div style={{ marginTop: 6 }} className="muted">
              Eval: <strong>{formatEval(barEval)}</strong>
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
                      size={18}
                    />
                    <strong style={{ color: currentStyle.color }}>
                      {currentStyle.label}
                    </strong>
                  </span>
                </>
              )}
            </div>

            {exploring && (
              <div style={{ marginTop: 8 }}>
                <span className="variation-tag">Variation</span>{' '}
                <span className="muted">{exploreSans.join(' ')}</span>
                <div className="muted">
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
              <div style={{ marginTop: 12 }}>
                <EvalGraph
                  moves={game.moves}
                  currentPly={nav.ply}
                  onSelect={goToMainlinePly}
                />
              </div>
            )}
          </div>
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
    pv: [],
    classification: '',
  }));
}
