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


def _get(session: Session, key: str) -> str | None:
    row = session.get(Setting, key)
    return row.value if row else None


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
