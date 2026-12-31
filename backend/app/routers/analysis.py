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
    MoveDTO,
    PlayerStats,
    TurningPoint,
)
from ..services import settings_service as cfg
from ..services.analysis_service import classify_single_move, start_analysis
from ..services.engine import get_pool

router = APIRouter(prefix="/api", tags=["analysis"])

# A lighter depth for live explore-mode evaluation so dragging pieces feels snappy.
EXPLORE_DEFAULT_DEPTH = 12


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
        classification=m.classification,
    )


def _player_stats(accuracy: float, acpl: float, counts_json: str) -> PlayerStats:
    try:
        counts = json.loads(counts_json) if counts_json else {}
    except json.JSONDecodeError:
        counts = {}
    return PlayerStats(accuracy=accuracy, acpl=acpl, counts=counts)


@router.get("/games/{game_id}", response_model=GameDetail)
def get_game(game_id: str, session: Session = Depends(get_app_session)) -> GameDetail:
    game = session.get(Game, game_id)
    if game is None:
        raise HTTPException(status_code=404, detail="Game not found.")
    meta = game.analysis

    white_stats = black_stats = None
    turning: TurningPoint | None = None
    if meta and meta.status == "done":
        white_stats = _player_stats(meta.white_accuracy, meta.white_acpl, meta.white_counts)
        black_stats = _player_stats(meta.black_accuracy, meta.black_acpl, meta.black_counts)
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
    game_id: str, session: Session = Depends(get_app_session)
) -> AnalysisStatus:
    game = session.get(Game, game_id)
    if game is None:
        raise HTTPException(status_code=404, detail="Game not found.")

    path = cfg.resolve_stockfish_path(session)
    depth = cfg.resolve_analysis_depth(session)

    started = await start_analysis(game_id, path, depth)
    meta = session.get(GameAnalysisMeta, game_id)
    status = meta.status if meta else ("running" if started else "none")
    return AnalysisStatus(
        game_id=game_id,
        status=status,
        progress=meta.progress if meta else 0.0,
        depth=depth,
        error=meta.error if meta else "",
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
    depth = req.depth or EXPLORE_DEFAULT_DEPTH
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
            label, cpl, _before, after = await classify_single_move(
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
        )

    # Plain position evaluation (no move context supplied).
    try:
        result = await pool.analyse(board, depth)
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
    )
