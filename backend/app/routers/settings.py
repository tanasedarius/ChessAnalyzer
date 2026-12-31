"""Settings read/update + connection tests for Stockfish and Gemini."""
from __future__ import annotations

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from ..db import get_app_session
from ..schemas import ConnectionTest, SettingsDTO, SettingsUpdate
from ..services import gemini
from ..services import settings_service as cfg
from ..services.engine import probe_engine

router = APIRouter(prefix="/api/settings", tags=["settings"])


@router.get("", response_model=SettingsDTO)
def get_settings_dto(session: Session = Depends(get_app_session)) -> SettingsDTO:
    lo, hi = cfg.resolve_puzzle_rating_window(session)
    return SettingsDTO(
        default_username=cfg.resolve_default_username(session),
        analysis_depth=cfg.resolve_analysis_depth(session),
        stockfish_path=cfg.resolve_stockfish_path(session),
        gemini_key_set=bool(cfg.resolve_gemini_key(session)),
        gemini_model=cfg.resolve_gemini_model(session),
        gemini_models=list(gemini.KNOWN_MODELS),
        puzzle_min_rating=lo,
        puzzle_max_rating=hi,
    )


@router.put("", response_model=SettingsDTO)
def update_settings(
    body: SettingsUpdate, session: Session = Depends(get_app_session)
) -> SettingsDTO:
    if body.default_username is not None:
        cfg.set_value(session, cfg.DEFAULT_USERNAME, body.default_username.strip())
    if body.analysis_depth is not None:
        depth = max(6, min(30, body.analysis_depth))
        cfg.set_value(session, cfg.ANALYSIS_DEPTH, str(depth))
    if body.stockfish_path is not None:
        cfg.set_value(session, cfg.STOCKFISH_PATH, body.stockfish_path.strip())
    if body.gemini_api_key is not None:
        # Empty string clears the stored key.
        cfg.set_value(session, cfg.GEMINI_API_KEY, body.gemini_api_key.strip())
    if body.gemini_model is not None:
        # Empty string falls back to the env/default model.
        cfg.set_value(session, cfg.GEMINI_MODEL, body.gemini_model.strip())
    if body.puzzle_min_rating is not None:
        cfg.set_value(session, cfg.PUZZLE_MIN_RATING, str(body.puzzle_min_rating))
    if body.puzzle_max_rating is not None:
        cfg.set_value(session, cfg.PUZZLE_MAX_RATING, str(body.puzzle_max_rating))
    return get_settings_dto(session)


@router.post("/test/stockfish", response_model=ConnectionTest)
def test_stockfish(session: Session = Depends(get_app_session)) -> ConnectionTest:
    path = cfg.resolve_stockfish_path(session)
    ok, message = probe_engine(path)
    return ConnectionTest(ok=ok, message=message)


@router.post("/test/gemini", response_model=ConnectionTest)
async def test_gemini(session: Session = Depends(get_app_session)) -> ConnectionTest:
    key = cfg.resolve_gemini_key(session)
    if not key:
        return ConnectionTest(ok=False, message="No Gemini API key configured.")
    try:
        await gemini.explain(key, "Reply with the single word: ok",
                             cfg.resolve_gemini_model(session))
    except gemini.GeminiError as exc:
        return ConnectionTest(ok=False, message=exc.message)
    return ConnectionTest(
        ok=True, message=f"Gemini works ({cfg.resolve_gemini_model(session)})."
    )
