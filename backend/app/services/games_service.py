"""Import and persistence logic for chess.com games.

Parses the raw game dicts returned by the chess.com API into `Game` rows,
determining the user's color/result and extracting PGN-derived metadata
(opening, time control). Upserts by chess.com game UUID so re-imports are idempotent.
"""
from __future__ import annotations

import io

import chess.pgn
from sqlalchemy.orm import Session

from ..models import Game
from .openings import detect_opening


def _side_fields(raw: dict, side: str) -> tuple[str, int]:
    info = raw.get(side, {}) or {}
    return (info.get("username", "") or "", int(info.get("rating", 0) or 0))


def _user_color(raw: dict, username: str) -> str:
    white = ((raw.get("white", {}) or {}).get("username", "") or "").lower()
    return "white" if white == username.lower() else "black"


def _user_result(raw: dict, color: str) -> tuple[str, str]:
    """Return (user_result, raw_result_string) from the user's POV."""
    side = raw.get(color, {}) or {}
    code = side.get("result", "")
    if code == "win":
        user_result = "win"
    elif code in {
        "checkmated", "timeout", "resigned", "lose", "abandoned",
        "kingofthehill", "threecheck", "bughousepartnerlose",
    }:
        user_result = "loss"
    else:
        # agreed, repetition, stalemate, insufficient, 50move, timevsinsufficient
        user_result = "draw"

    white_code = (raw.get("white", {}) or {}).get("result", "")
    if white_code == "win":
        raw_result = "1-0"
    elif (raw.get("black", {}) or {}).get("result", "") == "win":
        raw_result = "0-1"
    else:
        raw_result = "1/2-1/2"
    return user_result, raw_result


def parse_game(raw: dict, username: str, archive: str) -> Game | None:
    """Convert one chess.com game dict into a Game row (not yet persisted).

    Returns None for games we cannot use (missing PGN, non-standard variants).
    """
    pgn_text = raw.get("pgn")
    if not pgn_text:
        return None
    # Skip non-standard variants (we analyse standard chess only).
    rules = raw.get("rules", "chess")
    if rules and rules != "chess":
        return None

    game_id = raw.get("uuid") or raw.get("url", "")
    if not game_id:
        return None

    color = _user_color(raw, username)
    user_result, raw_result = _user_result(raw, color)
    white_name, white_rating = _side_fields(raw, "white")
    black_name, black_rating = _side_fields(raw, "black")

    eco = ""
    opening = ""
    try:
        parsed = chess.pgn.read_game(io.StringIO(pgn_text))
        if parsed is not None:
            eco, opening = detect_opening(parsed)
    except Exception:
        # Malformed PGN: keep the game but without opening info.
        pass

    return Game(
        id=game_id,
        username=username.lower(),
        url=raw.get("url", ""),
        pgn=pgn_text,
        white=white_name,
        black=black_name,
        white_rating=white_rating,
        black_rating=black_rating,
        user_color=color,
        user_result=user_result,
        result_raw=raw_result,
        time_class=raw.get("time_class", ""),
        time_control=raw.get("time_control", ""),
        end_time=int(raw.get("end_time", 0) or 0),
        archive=archive,
        eco=eco,
        opening_name=opening,
    )


def upsert_games(session: Session, games: list[Game]) -> int:
    """Insert games that are new; leave existing ones (and their analysis) alone."""
    count = 0
    for g in games:
        existing = session.get(Game, g.id)
        if existing is None:
            session.add(g)
            count += 1
        else:
            # Refresh lightweight metadata but keep cached analysis.
            existing.opening_name = g.opening_name or existing.opening_name
            existing.eco = g.eco or existing.eco
            existing.archive = g.archive or existing.archive
    session.commit()
    return count
