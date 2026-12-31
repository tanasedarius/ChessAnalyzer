"""Puzzle trainer endpoints."""
from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session

from ..db import get_app_session, get_puzzle_session
from ..models import Puzzle
from ..schemas import (
    PuzzleDTO,
    PuzzleResultRequest,
    PuzzleResultResponse,
    PuzzleSolution,
    RatingDTO,
)
from ..services import puzzle_service as ps
from ..services import settings_service as cfg

router = APIRouter(prefix="/api/puzzles", tags=["puzzles"])


def _to_dto(p: Puzzle) -> PuzzleDTO:
    solution = p.moves.split()
    return PuzzleDTO(
        id=p.id,
        fen=p.fen,
        rating=p.rating,
        themes=p.themes.split() if p.themes else [],
        category=p.category,
        first_move_uci=solution[0] if solution else "",
        solution_length=len(solution),
        game_url=p.game_url,
    )


@router.get("/categories", response_model=list[str])
def list_categories(session: Session = Depends(get_puzzle_session)) -> list[str]:
    cats = ps.categories(session)
    if not cats:
        raise HTTPException(
            status_code=404,
            detail="No puzzles found. Run scripts/import_puzzles.py first.",
        )
    return cats


@router.get("/next", response_model=PuzzleDTO)
def next_puzzle(
    category: str | None = Query(None),
    exclude: str | None = Query(None, description="comma-separated puzzle ids"),
    puzzle_session: Session = Depends(get_puzzle_session),
    app_session: Session = Depends(get_app_session),
) -> PuzzleDTO:
    cat = category or ps.OVERALL
    rating_row = ps.get_or_create_rating(app_session, cat)
    hard_min, hard_max = cfg.resolve_puzzle_rating_window(app_session)
    exclude_ids = set(exclude.split(",")) if exclude else set()

    puzzle = ps.pick_puzzle(
        puzzle_session,
        None if cat == ps.OVERALL else cat,
        rating_row.rating,
        hard_min=hard_min,
        hard_max=hard_max,
        exclude=exclude_ids,
        allowed_categories=cfg.resolve_puzzle_categories(app_session),
    )
    if puzzle is None:
        raise HTTPException(status_code=404, detail="No matching puzzle found.")
    return _to_dto(puzzle)


@router.get("/{puzzle_id}/solution", response_model=PuzzleSolution)
def get_solution(
    puzzle_id: str, session: Session = Depends(get_puzzle_session)
) -> PuzzleSolution:
    p = session.get(Puzzle, puzzle_id)
    if p is None:
        raise HTTPException(status_code=404, detail="Puzzle not found.")
    return PuzzleSolution(puzzle_id=puzzle_id, moves=p.moves.split())


@router.post("/result", response_model=PuzzleResultResponse)
def submit_result(
    req: PuzzleResultRequest, session: Session = Depends(get_app_session)
) -> PuzzleResultResponse:
    out = ps.record_attempt(
        session, req.puzzle_id, req.category, req.puzzle_rating, req.solved
    )
    return PuzzleResultResponse(
        rating_before=round(out.get("rating_before", 0.0), 1),
        rating_after=round(out.get("rating_after", 0.0), 1),
        overall_before=round(out.get("overall_before", 0.0), 1),
        overall_after=round(out.get("overall_after", 0.0), 1),
    )


@router.get("/ratings", response_model=list[RatingDTO])
def ratings(session: Session = Depends(get_app_session)) -> list[RatingDTO]:
    rows = ps.all_ratings(session)
    return [
        RatingDTO(category=r.category, rating=round(r.rating, 1), attempts=r.attempts)
        for r in rows
    ]
