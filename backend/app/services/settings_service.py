"""Runtime settings resolution.

Effective value = DB override (Settings table) if present, else env default.
Keys stored in the DB mirror the env names in lowercase.
"""
from __future__ import annotations

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..config import get_settings
from ..models import Setting

# Keys the user may override at runtime via the Settings screen.
GEMINI_API_KEY = "gemini_api_key"
GEMINI_MODEL = "gemini_model"
STOCKFISH_PATH = "stockfish_path"
ANALYSIS_DEPTH = "analysis_depth"
DEFAULT_USERNAME = "default_username"
PUZZLE_MIN_RATING = "puzzle_min_rating"
PUZZLE_MAX_RATING = "puzzle_max_rating"

# Appearance / behaviour preferences. Every default below reproduces the app's
# behaviour before these keys existed, so an unset key changes nothing.
APP_THEME = "app_theme"
BOARD_THEME = "board_theme"
PIECE_SET = "piece_set"
SOUND_ENABLED = "sound_enabled"
SOUND_VOLUME = "sound_volume"
BEST_MOVE_ARROW = "best_move_arrow"
AUTO_ANALYZE = "auto_analyze"
ANIMATION_MS = "animation_ms"
SHOW_COORDINATES = "show_coordinates"
EXPLORE_DEPTH = "explore_depth"
PUZZLE_CATEGORIES = "puzzle_categories"

DEFAULT_APP_THEME = "dark"
DEFAULT_BOARD_THEME = "green"
DEFAULT_PIECE_SET = "default"
DEFAULT_SOUND_VOLUME = 40
DEFAULT_ANIMATION_MS = 220
DEFAULT_EXPLORE_DEPTH = 12

# Bounds applied on write so a bad value can never wedge the UI or the engine.
ANIMATION_MS_RANGE = (0, 600)
EXPLORE_DEPTH_RANGE = (6, 20)
SOUND_VOLUME_RANGE = (0, 100)


def _get(session: Session, key: str) -> str | None:
    row = session.get(Setting, key)
    return row.value if row else None


def _get_bool(session: Session, key: str, default: bool) -> bool:
    raw = _get(session, key)
    if raw is None or raw == "":
        return default
    return raw.strip().lower() in {"1", "true", "yes", "on"}


def _get_int(session: Session, key: str, default: int) -> int:
    raw = _get(session, key)
    if raw:
        try:
            return int(raw)
        except ValueError:
            pass
    return default


def clamp(value: int, bounds: tuple[int, int]) -> int:
    """Clamp an int into an inclusive (low, high) range."""
    low, high = bounds
    return max(low, min(high, value))


def set_value(session: Session, key: str, value: str) -> None:
    row = session.get(Setting, key)
    if row is None:
        session.add(Setting(key=key, value=value))
    else:
        row.value = value
    session.commit()


def get_all(session: Session) -> dict[str, str]:
    rows = session.execute(select(Setting)).scalars().all()
    return {r.key: r.value for r in rows}


def resolve_stockfish_path(session: Session) -> str:
    return _get(session, STOCKFISH_PATH) or get_settings().stockfish_path


def resolve_gemini_key(session: Session) -> str:
    return _get(session, GEMINI_API_KEY) or get_settings().gemini_api_key


def resolve_gemini_model(session: Session) -> str:
    return _get(session, GEMINI_MODEL) or get_settings().gemini_model


def resolve_analysis_depth(session: Session) -> int:
    raw = _get(session, ANALYSIS_DEPTH)
    if raw:
        try:
            return int(raw)
        except ValueError:
            pass
    return get_settings().analysis_depth


def resolve_default_username(session: Session) -> str:
    return _get(session, DEFAULT_USERNAME) or ""


def resolve_puzzle_rating_window(session: Session) -> tuple[int | None, int | None]:
    lo = _get(session, PUZZLE_MIN_RATING)
    hi = _get(session, PUZZLE_MAX_RATING)
    lo_i = int(lo) if lo and lo.isdigit() else None
    hi_i = int(hi) if hi and hi.isdigit() else None
    return lo_i, hi_i


# --------------------------------------------------------------------------- #
# Appearance / behaviour preferences
# --------------------------------------------------------------------------- #
def resolve_app_theme(session: Session) -> str:
    return _get(session, APP_THEME) or DEFAULT_APP_THEME


def resolve_board_theme(session: Session) -> str:
    return _get(session, BOARD_THEME) or DEFAULT_BOARD_THEME


def resolve_piece_set(session: Session) -> str:
    return _get(session, PIECE_SET) or DEFAULT_PIECE_SET


def resolve_sound_enabled(session: Session) -> bool:
    return _get_bool(session, SOUND_ENABLED, True)


def resolve_sound_volume(session: Session) -> int:
    return clamp(
        _get_int(session, SOUND_VOLUME, DEFAULT_SOUND_VOLUME), SOUND_VOLUME_RANGE
    )


def resolve_best_move_arrow(session: Session) -> bool:
    return _get_bool(session, BEST_MOVE_ARROW, True)


def resolve_auto_analyze(session: Session) -> bool:
    return _get_bool(session, AUTO_ANALYZE, False)


def resolve_animation_ms(session: Session) -> int:
    return clamp(
        _get_int(session, ANIMATION_MS, DEFAULT_ANIMATION_MS), ANIMATION_MS_RANGE
    )


def resolve_show_coordinates(session: Session) -> bool:
    return _get_bool(session, SHOW_COORDINATES, True)


def resolve_explore_depth(session: Session) -> int:
    return clamp(
        _get_int(session, EXPLORE_DEPTH, DEFAULT_EXPLORE_DEPTH), EXPLORE_DEPTH_RANGE
    )


def resolve_puzzle_categories(session: Session) -> list[str]:
    """Categories puzzles may be drawn from. An empty list means "all".

    Stored as a comma-separated string in the generic settings table.
    """
    raw = _get(session, PUZZLE_CATEGORIES)
    if not raw:
        return []
    return [part.strip() for part in raw.split(",") if part.strip()]
