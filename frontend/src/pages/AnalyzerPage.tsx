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
import { Spinner } from '../components/Spinner';

const POLL_MS = 1200;

export function AnalyzerPage() {
  const { id = '' } = useParams();
  const [game, setGame] = useState<GameDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [flipped, setFlipped] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [progress, setProgress] = useState(0);

  // Explore (variation) mode state.
  const [exploring, setExploring] = useState(false);
  const [exploreFen, setExploreFen] = useState<string>('');
  const [exploreSans, setExploreSans] = useState<string[]>([]);
  const [exploreEval, setExploreEval] = useState<ExploreResponse | null>(null);

  // AI explanation state.
  const [explainAvailable, setExplainAvailable] = useState(false);
  const [explainText, setExplainText] = useState<string | null>(null);
  const [explainLoading, setExplainLoading] = useState(false);
  const [explainError, setExplainError] = useState<string | null>(null);

  const pollRef = useRef<number | null>(null);

  const replay = useMemo(() => (game ? parsePgn(game.pgn) : null), [game]);
  const totalPlies = replay?.plies.length ?? 0;

  const nav = useGameNavigation(totalPlies, exploring);

  // Load the game detail.
  const loadGame = useCallback(async () => {
    setError(null);
    try {
      const g = await api.getGame(id);
      setGame(g);
      setFlipped(g.user_color === 'black');
      if (g.analysis_status === 'running') {
        setAnalyzing(true);
        setProgress(g.analysis_progress);
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : String(err));
    }
  }, [id]);

  useEffect(() => {
    void loadGame();
    void api.explainAvailable().then((r) => setExplainAvailable(r.available));
  }, [loadGame]);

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
  // Eval shown: after the current move (or 0 at start, or start eval).
  const currentEval =
    nav.ply === 0
      ? movesByPly.get(1)?.eval_before ?? 0
      : currentMove?.eval_after ?? 0;

  const hasAnalysis = game?.analysis_status === 'done';

  // ---- Explore mode ----
  const enterExplore = () => {
    setExploring(true);
    setExploreFen(mainlineFen);
    setExploreSans([]);
    setExploreEval(null);
  };

  const exitExplore = () => {
    setExploring(false);
    setExploreFen('');
    setExploreSans([]);
    setExploreEval(null);
  };

  const onPieceDrop = (sourceSquare: Square, targetSquare: Square): boolean => {
    if (!exploring) return false;
    const chess = new Chess(exploreFen);
    let moveSan: string | null = null;
    try {
      const move = chess.move({ from: sourceSquare, to: targetSquare, promotion: 'q' });
      moveSan = move.san;
    } catch {
      return false; // illegal move
    }
    const newFen = chess.fen();
    setExploreFen(newFen);
    setExploreSans((prev) => [...prev, moveSan!]);
    // Live, lighter engine eval of the new position.
    void api
      .explore(newFen)
      .then(setExploreEval)
      .catch(() => setExploreEval(null));
    return true;
  };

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
  const barEval = exploring ? exploreEval?.eval_cp ?? 0 : currentEval;

  // Highlight the move just played on the mainline board. The library expects
  // style objects as Record<string, string | number>, not React CSSProperties.
  const lastPly = nav.ply > 0 ? replay.plies[nav.ply - 1] : undefined;
  const squareStyles: Partial<Record<Square, Record<string, string | number>>> =
    !exploring && lastPly
      ? {
          [lastPly.from as Square]: LAST_MOVE_HIGHLIGHT,
          [lastPly.to as Square]: LAST_MOVE_HIGHLIGHT,
        }
      : {};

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
                arePiecesDraggable={exploring}
                onPieceDrop={onPieceDrop}
                customSquareStyles={squareStyles}
                customBoardStyle={BOARD_STYLE}
                customLightSquareStyle={LIGHT_SQUARE}
                customDarkSquareStyle={DARK_SQUARE}
                animationDuration={ANIMATION_MS}
              />
              {/* Classification badge on the move's destination square. Only on
                  the analysed mainline — never while exploring a variation. */}
              {!exploring && lastPly && currentMove?.classification && (
                <MoveBadgeOverlay
                  square={lastPly.to}
                  classification={currentMove.classification}
                  flipped={flipped}
                />
              )}
            </div>

            <div className="toolbar" style={{ marginTop: 10 }}>
              <button className="btn secondary" onClick={nav.start} disabled={exploring}>
                ⏮
              </button>
              <button className="btn secondary" onClick={nav.prev} disabled={exploring}>
                ◀
              </button>
              <button className="btn secondary" onClick={nav.next} disabled={exploring}>
                ▶
              </button>
              <button className="btn secondary" onClick={nav.end} disabled={exploring}>
                ⏭
              </button>
              <button className="btn secondary" onClick={() => setFlipped((f) => !f)}>
                ⇅ Flip
              </button>
              {!exploring ? (
                <button className="btn secondary" onClick={enterExplore}>
                  Explore
                </button>
              ) : (
                <button className="btn" onClick={exitExplore}>
                  ← Back to game
                </button>
              )}
            </div>

            {!exploring && (
              <div style={{ marginTop: 6 }} className="muted">
                Eval: <strong>{formatEval(currentEval)}</strong>
                {currentMove && (
                  <>
                    {' '}· {currentMove.san}{' '}
                    {(() => {
                      const s = classStyle(currentMove.classification);
                      return s ? (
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
                          <strong style={{ color: s.color }}>{s.label}</strong>
                        </span>
                      ) : null;
                    })()}
                  </>
                )}
              </div>
            )}

            {exploring && (
              <div style={{ marginTop: 8 }}>
                <span className="variation-tag">Variation</span>{' '}
                <span className="muted">{exploreSans.join(' ') || '(drag a piece to start)'}</span>
                {exploreEval && (
                  <div className="muted">
                    Engine: {formatEval(exploreEval.eval_cp)} · best{' '}
                    {exploreEval.best_move_san}
                  </div>
                )}
              </div>
            )}

            {hasAnalysis && !exploring && (
              <div style={{ marginTop: 12 }}>
                <EvalGraph moves={game.moves} currentPly={nav.ply} onSelect={nav.goTo} />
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

          {/* Explanation */}
          {hasAnalysis && !exploring && (
            <div className="card">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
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
              {explainText && <div className="explain-box" style={{ marginTop: 10 }}>{explainText}</div>}
            </div>
          )}

          {/* Summary */}
          {hasAnalysis && <GameSummary game={game} onJumpToPly={nav.goTo} />}

          {/* Move list */}
          <MoveList moves={moveListData(game, replay)} currentPly={nav.ply} onSelect={nav.goTo} />
        </div>
      </div>
    </div>
  );
}

// Build the move list from analysed moves when available, else from the raw PGN
// replay (so navigation works before analysis).
function moveListData(game: GameDetail, replay: ReturnType<typeof parsePgn>): MoveDTO[] {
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
