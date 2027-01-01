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


def _flag(value: bool) -> str:
    """Booleans are stored as "1"/"0" in the generic key/value settings table."""
    return "1" if value else "0"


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
        app_theme=cfg.resolve_app_theme(session),
        board_theme=cfg.resolve_board_theme(session),
        piece_set=cfg.resolve_piece_set(session),
        show_coordinates=cfg.resolve_show_coordinates(session),
        animation_ms=cfg.resolve_animation_ms(session),
        sound_enabled=cfg.resolve_sound_enabled(session),
        sound_volume=cfg.resolve_sound_volume(session),
        best_move_arrow=cfg.resolve_best_move_arrow(session),
        auto_analyze=cfg.resolve_auto_analyze(session),
        explore_depth=cfg.resolve_explore_depth(session),
        puzzle_categories=cfg.resolve_puzzle_categories(session),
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

    # --- Appearance ---
    if body.app_theme is not None:
        cfg.set_value(session, cfg.APP_THEME, body.app_theme.strip())
    if body.board_theme is not None:
        cfg.set_value(session, cfg.BOARD_THEME, body.board_theme.strip())
    if body.piece_set is not None:
        cfg.set_value(session, cfg.PIECE_SET, body.piece_set.strip())
    if body.show_coordinates is not None:
        cfg.set_value(session, cfg.SHOW_COORDINATES, _flag(body.show_coordinates))
    if body.animation_ms is not None:
        cfg.set_value(
            session,
            cfg.ANIMATION_MS,
            str(cfg.clamp(body.animation_ms, cfg.ANIMATION_MS_RANGE)),
        )

    # --- Sound ---
    if body.sound_enabled is not None:
        cfg.set_value(session, cfg.SOUND_ENABLED, _flag(body.sound_enabled))
    if body.sound_volume is not None:
        cfg.set_value(
            session,
            cfg.SOUND_VOLUME,
            str(cfg.clamp(body.sound_volume, cfg.SOUND_VOLUME_RANGE)),
        )

    # --- Analyzer behaviour ---
    if body.best_move_arrow is not None:
        cfg.set_value(session, cfg.BEST_MOVE_ARROW, _flag(body.best_move_arrow))
    if body.auto_analyze is not None:
        cfg.set_value(session, cfg.AUTO_ANALYZE, _flag(body.auto_analyze))
    if body.explore_depth is not None:
        cfg.set_value(
            session,
            cfg.EXPLORE_DEPTH,
            str(cfg.clamp(body.explore_depth, cfg.EXPLORE_DEPTH_RANGE)),
        )

    # --- Puzzles --- (empty list clears the filter, meaning "all categories")
    if body.puzzle_categories is not None:
        cleaned = [c.strip() for c in body.puzzle_categories if c.strip()]
        cfg.set_value(session, cfg.PUZZLE_CATEGORIES, ",".join(cleaned))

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
