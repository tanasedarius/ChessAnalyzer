"""On-demand AI explanation endpoint (Gemini), cached per position+move."""
from __future__ import annotations

import chess
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..db import get_app_session
from ..models import Explanation, MoveAnalysis
from ..schemas import ExplainRequest, ExplainResponse
from ..services import gemini
from ..services import settings_service as cfg

router = APIRouter(prefix="/api", tags=["explain"])


def _pv_to_san(fen: str, pv_uci: list[str]) -> list[str]:
    """Convert a UCI PV into SAN for a readable prompt."""
    try:
        board = chess.Board(fen)
    except ValueError:
        return []
    out: list[str] = []
    for u in pv_uci:
        try:
            mv = chess.Move.from_uci(u)
            out.append(board.san(mv))
            board.push(mv)
        except (ValueError, AssertionError):
            break
    return out


@router.get("/explain/available")
def explain_available(session: Session = Depends(get_app_session)) -> dict[str, bool]:
    return {"available": bool(cfg.resolve_gemini_key(session))}


@router.post("/explain", response_model=ExplainResponse)
async def explain_move(
    req: ExplainRequest, session: Session = Depends(get_app_session)
) -> ExplainResponse:
    move = (
        session.execute(
            select(MoveAnalysis).where(
                MoveAnalysis.game_id == req.game_id, MoveAnalysis.ply == req.ply
            )
        )
        .scalars()
        .first()
    )
    if move is None:
        raise HTTPException(
            status_code=404,
            detail="Move not found. Analyse the game first.",
        )

    # Cache hit?
    cached = (
        session.execute(
            select(Explanation).where(
                Explanation.fen == move.fen_before,
                Explanation.move_uci == move.uci,
            )
        )
        .scalars()
        .first()
    )
    if cached is not None:
        return ExplainResponse(text=cached.text, cached=True)

    api_key = cfg.resolve_gemini_key(session)
    if not api_key:
        raise HTTPException(
            status_code=400,
            detail="No Gemini API key set. Add one in Settings to use explanations.",
        )

    # Previous move SAN for a little context.
    prev_san: str | None = None
    if req.ply > 1:
        prev = (
            session.execute(
                select(MoveAnalysis).where(
                    MoveAnalysis.game_id == req.game_id,
                    MoveAnalysis.ply == req.ply - 1,
                )
            )
            .scalars()
            .first()
        )
        prev_san = prev.san if prev else None

    pv_san = _pv_to_san(move.fen_before, move.pv.split() if move.pv else [])
    prompt = gemini.build_prompt(
        san=move.san,
        fen=move.fen_before,
        color=move.color,
        eval_before_cp=move.eval_before,
        eval_after_cp=move.eval_after,
        cpl=move.cpl,
        classification=move.classification or "played",
        best_move_san=move.best_move_san,
        pv_san=pv_san,
        prev_san=prev_san,
    )

    try:
        text = await gemini.explain(
            api_key, prompt, cfg.resolve_gemini_model(session)
        )
    except gemini.GeminiError as exc:
        raise HTTPException(status_code=exc.status, detail=exc.message) from exc

    session.add(Explanation(fen=move.fen_before, move_uci=move.uci, text=text))
    session.commit()
    return ExplainResponse(text=text, cached=False)
