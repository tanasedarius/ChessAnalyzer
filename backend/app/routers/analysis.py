"""Analysis endpoints: fetch a game's detail, trigger analysis, poll status,
and the lightweight explore-mode evaluation.
"""
from __future__ import annotations

import json

import chess
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from ..db import get_app_session
from ..models import Game, GameAnalysisMeta, MoveAnalysis
from ..schemas import (
    AnalysisStatus,
    ExploreRequest,
    ExploreResponse,
    GameDetail,
    MateLineMove,
    MateLineRequest,
    MateLineResponse,
    MoveDTO,
    PhaseStats,
    PlayerStats,
    TurningPoint,
)
from ..services import settings_service as cfg
from ..services.analysis_service import (
    build_mate_line,
    classify_single_move,
    start_analysis,
)
from ..services.engine import get_pool

router = APIRouter(prefix="/api", tags=["analysis"])


def _move_dto(m: MoveAnalysis) -> MoveDTO:
    return MoveDTO(
        ply=m.ply,
        move_number=m.move_number,
        color=m.color,
        san=m.san,
        uci=m.uci,
        fen_before=m.fen_before,
        fen_after=m.fen_after,
        eval_before=m.eval_before,
        eval_after=m.eval_after,
        cpl=m.cpl,
        best_move_uci=m.best_move_uci,
        best_move_san=m.best_move_san,
        pv=m.pv.split() if m.pv else [],
        second_best_uci=m.second_best_uci,
        second_best_san=m.second_best_san,
        classification=m.classification,
    )


def _player_stats(
    accuracy: float, acpl: float, counts_json: str, phases_json: str
) -> PlayerStats:
    try:
        counts = json.loads(counts_json) if counts_json else {}
    except json.JSONDecodeError:
        counts = {}
    # Analyses cached before the per-phase fields existed have an empty blob;
    # the UI simply omits the section for those until the game is re-analysed.
    try:
        raw_phases = json.loads(phases_json) if phases_json else {}
    except json.JSONDecodeError:
        raw_phases = {}
    phases = {
        name: PhaseStats(**values)
        for name, values in raw_phases.items()
        if isinstance(values, dict)
    }
    return PlayerStats(accuracy=accuracy, acpl=acpl, counts=counts, phases=phases)


@router.get("/games/{game_id}", response_model=GameDetail)
def get_game(game_id: str, session: Session = Depends(get_app_session)) -> GameDetail:
    game = session.get(Game, game_id)
    if game is None:
        raise HTTPException(status_code=404, detail="Game not found.")
    meta = game.analysis

    white_stats = black_stats = None
    turning: TurningPoint | None = None
    if meta and meta.status == "done":
        white_stats = _player_stats(
            meta.white_accuracy, meta.white_acpl, meta.white_counts,
            meta.white_phases,
        )
        black_stats = _player_stats(
            meta.black_accuracy, meta.black_acpl, meta.black_counts,
            meta.black_phases,
        )
        try:
            tp = json.loads(meta.turning_point) if meta.turning_point else None
        except json.JSONDecodeError:
            tp = None
        if tp:
            turning = TurningPoint(**tp)

    return GameDetail(
        id=game.id,
        pgn=game.pgn,
        white=game.white,
        black=game.black,
        white_rating=game.white_rating,
        black_rating=game.black_rating,
        user_color=game.user_color,
        user_result=game.user_result,
        result_raw=game.result_raw,
        eco=game.eco,
        opening_name=game.opening_name,
        analysis_status=meta.status if meta else "none",
        analysis_depth=meta.depth if meta else 0,
        analysis_progress=meta.progress if meta else 0.0,
        analysis_error=meta.error if meta else "",
        white_stats=white_stats,
        black_stats=black_stats,
        turning_point=turning,
        moves=[_move_dto(m) for m in game.moves],
    )


@router.post("/games/{game_id}/analyze", response_model=AnalysisStatus)
async def analyze_game(
    game_id: str,
    force: bool = False,
    session: Session = Depends(get_app_session),
) -> AnalysisStatus:
    """Start a full-game analysis.

    `force=true` is the "Re-analyze" action: it throws away the cached result
    and starts over whatever the current status is, which is also how a game
    left stuck at "running" by an interrupted older run gets recovered.
    """
    game = session.get(Game, game_id)
    if game is None:
        raise HTTPException(status_code=404, detail="Game not found.")

    path = cfg.resolve_stockfish_path(session)
    depth = cfg.resolve_analysis_depth(session)

    started = await start_analysis(game_id, path, depth, force=force)
    # The force path rewrites the row, so re-read it rather than trusting the
    # copy this session loaded earlier.
    session.expire_all()
    meta = session.get(GameAnalysisMeta, game_id)
    if started:
        # The background task may not have flipped the row to "running" yet;
        # report it now so the UI shows progress instead of the stale state.
        status = "running"
        progress = 0.0 if force else (meta.progress if meta else 0.0)
    else:
        status = meta.status if meta else "none"
        progress = meta.progress if meta else 0.0
    return AnalysisStatus(
        game_id=game_id,
        status=status,
        progress=progress,
        depth=depth,
        error="" if force else (meta.error if meta else ""),
    )


@router.get("/games/{game_id}/status", response_model=AnalysisStatus)
def analysis_status(
    game_id: str, session: Session = Depends(get_app_session)
) -> AnalysisStatus:
    meta = session.get(GameAnalysisMeta, game_id)
    if meta is None:
        if session.get(Game, game_id) is None:
            raise HTTPException(status_code=404, detail="Game not found.")
        return AnalysisStatus(game_id=game_id, status="none", progress=0.0, depth=0, error="")
    return AnalysisStatus(
        game_id=game_id,
        status=meta.status,
        progress=meta.progress,
        depth=meta.depth,
        error=meta.error,
    )


@router.post("/explore", response_model=ExploreResponse)
async def explore(
    req: ExploreRequest, session: Session = Depends(get_app_session)
) -> ExploreResponse:
    """Evaluate an arbitrary position for explore/replay mode (lighter depth).

    When `fen_before` and `move_uci` are supplied, the move that produced the
    position is also classified with the same rules as full-game analysis, so
    explored moves get a move-type badge. Nothing here touches the cached
    mainline analysis — no rows are written.
    """
    try:
        board = chess.Board(req.fen)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=f"Invalid FEN: {exc}") from exc
    # chess.Board parses positions that are illegal (e.g. the side not to move
    # left in check). Stockfish EXITS when handed one, so screen it out here.
    if not board.is_valid():
        raise HTTPException(
            status_code=400,
            detail=f"Position is not legal ({board.status()!r}).",
        )

    path = cfg.resolve_stockfish_path(session)
    # Explore depth is user-configurable; an explicit request value still wins.
    depth = req.depth or cfg.resolve_explore_depth(session)
    pool = get_pool(path)

    # Classify the played move when we were told what it was.
    if req.fen_before and req.move_uci:
        try:
            board_before = chess.Board(req.fen_before)
            move = chess.Move.from_uci(req.move_uci)
        except ValueError as exc:
            raise HTTPException(
                status_code=400, detail=f"Invalid position or move: {exc}"
            ) from exc
        if not board_before.is_valid():
            raise HTTPException(
                status_code=400,
                detail=f"Starting position is not legal ({board_before.status()!r}).",
            )
        if move not in board_before.legal_moves:
            raise HTTPException(
                status_code=400, detail="Move is not legal in that position."
            )
        try:
            label, cpl, _before, after, second_best = await classify_single_move(
                pool, board_before, move, depth
            )
        except Exception as exc:
            raise HTTPException(
                status_code=503, detail=f"Engine unavailable: {exc}"
            ) from exc
        return ExploreResponse(
            fen=req.fen,
            eval_cp=after.score_cp,
            best_move_uci=after.best_move_uci,
            best_move_san=after.best_move_san,
            pv=after.pv_uci[:8],
            classification=label,
            cpl=cpl,
            second_best_uci=second_best[0],
            second_best_san=second_best[1],
            mate_in=after.mate_in,
        )

    # Plain position evaluation (no move context supplied).
    try:
        # multipv=2 so this path can also feed the second-best arrow.
        result = await pool.analyse(board, depth, 2)
    except Exception as exc:
        raise HTTPException(
            status_code=503, detail=f"Engine unavailable: {exc}"
        ) from exc
    return ExploreResponse(
        fen=req.fen,
        eval_cp=result.score_cp,
        best_move_uci=result.best_move_uci,
        best_move_san=result.best_move_san,
        pv=result.pv_uci[:8],
        second_best_uci=result.second_best_move_uci,
        second_best_san=result.second_best_move_san,
        mate_in=result.mate_in,
    )


@router.post("/mate-line", response_model=MateLineResponse)
async def mate_line(
    req: MateLineRequest, session: Session = Depends(get_app_session)
) -> MateLineResponse:
    """Return the engine's forced line from a position, extended until mate.

    Backs the analyzer's "Show mate" playback. A single search only returns a
    PV about as long as its depth, and the per-move PV cached with a game is
    truncated anyway, so this walks the line and re-searches from wherever it
    runs out until checkmate appears. Read-only: nothing is written to the
    cached analysis.
    """
    try:
        board = chess.Board(req.fen)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=f"Invalid FEN: {exc}") from exc
    if not board.is_valid():
        raise HTTPException(
            status_code=400,
            detail=f"Position is not legal ({board.status()!r}).",
        )
    if board.is_game_over():
        raise HTTPException(
            status_code=400, detail="The game is already over in that position."
        )

    path = cfg.resolve_stockfish_path(session)
    depth = req.depth or cfg.resolve_explore_depth(session)
    pool = get_pool(path)

    try:
        first = await pool.analyse(board, depth)
        moves, reaches_mate = await build_mate_line(pool, board, depth)
    except Exception as exc:
        raise HTTPException(
            status_code=503, detail=f"Engine unavailable: {exc}"
        ) from exc

    # Convert to SAN (and capture each resulting FEN) by replaying the line.
    replay = board.copy()
    out: list[MateLineMove] = []
    for move in moves:
        san = replay.san(move)
        replay.push(move)
        out.append(
            MateLineMove(uci=move.uci(), san=san, fen_after=replay.fen())
        )

    return MateLineResponse(
        fen=req.fen,
        mate_in=first.mate_in,
        moves=out,
        reaches_mate=reaches_mate,
    )
