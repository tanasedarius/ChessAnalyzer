"""ORM models for both databases.

App DB (mutable):
  * Setting            — key/value runtime settings (overrides env defaults).
  * Game               — one imported chess.com game + its PGN and metadata.
  * MoveAnalysis       — per-ply engine analysis for a game (eval, best move,
                         PV, centipawn loss, classification).
  * GameAnalysisMeta   — per-game analysis summary (accuracy, counts, opening,
                         turning point) and analysis status.
  * Explanation        — cached Gemini explanation keyed by FEN + move.
  * PuzzleAttempt      — history of puzzle solve attempts.
  * PuzzleRating       — current puzzle rating per category (+ overall).

Puzzle DB (committed, read-mostly):
  * Puzzle             — an imported Lichess puzzle.
"""
from __future__ import annotations

from datetime import datetime, timezone

from sqlalchemy import (
    Float,
    ForeignKey,
    Integer,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from .db import Base, PuzzleBase


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


# --------------------------------------------------------------------------- #
# App DB models
# --------------------------------------------------------------------------- #
class Setting(Base):
    __tablename__ = "settings"

    key: Mapped[str] = mapped_column(String, primary_key=True)
    value: Mapped[str] = mapped_column(Text)


class Game(Base):
    __tablename__ = "games"

    # chess.com game UUID (stable) used as the primary key so re-imports
    # upsert instead of duplicating.
    id: Mapped[str] = mapped_column(String, primary_key=True)
    username: Mapped[str] = mapped_column(String, index=True)
    url: Mapped[str] = mapped_column(String, default="")
    pgn: Mapped[str] = mapped_column(Text)

    white: Mapped[str] = mapped_column(String, default="")
    black: Mapped[str] = mapped_column(String, default="")
    white_rating: Mapped[int] = mapped_column(Integer, default=0)
    black_rating: Mapped[int] = mapped_column(Integer, default=0)

    # Color the imported user played: "white" or "black".
    user_color: Mapped[str] = mapped_column(String, default="white")
    # Result from the user's POV: "win" | "loss" | "draw".
    user_result: Mapped[str] = mapped_column(String, default="draw")
    result_raw: Mapped[str] = mapped_column(String, default="")  # e.g. "1-0"

    time_class: Mapped[str] = mapped_column(String, default="")  # blitz/rapid/...
    time_control: Mapped[str] = mapped_column(String, default="")
    end_time: Mapped[int] = mapped_column(Integer, default=0)  # unix seconds
    archive: Mapped[str] = mapped_column(String, default="", index=True)  # "YYYY/MM"

    eco: Mapped[str] = mapped_column(String, default="")
    opening_name: Mapped[str] = mapped_column(String, default="")

    analysis: Mapped["GameAnalysisMeta | None"] = relationship(
        back_populates="game", uselist=False, cascade="all, delete-orphan"
    )
    moves: Mapped[list["MoveAnalysis"]] = relationship(
        back_populates="game", cascade="all, delete-orphan",
        order_by="MoveAnalysis.ply",
    )


class GameAnalysisMeta(Base):
    __tablename__ = "game_analysis_meta"

    game_id: Mapped[str] = mapped_column(
        ForeignKey("games.id", ondelete="CASCADE"), primary_key=True
    )
    # "none" | "running" | "done" | "error"
    status: Mapped[str] = mapped_column(String, default="none")
    depth: Mapped[int] = mapped_column(Integer, default=0)
    progress: Mapped[float] = mapped_column(Float, default=0.0)  # 0..1
    error: Mapped[str] = mapped_column(Text, default="")

    white_accuracy: Mapped[float] = mapped_column(Float, default=0.0)
    black_accuracy: Mapped[float] = mapped_column(Float, default=0.0)
    white_acpl: Mapped[float] = mapped_column(Float, default=0.0)
    black_acpl: Mapped[float] = mapped_column(Float, default=0.0)

    # JSON blobs (stored as text) with per-player classification counts and
    # the turning-point descriptor. Kept as JSON for schema flexibility.
    white_counts: Mapped[str] = mapped_column(Text, default="{}")
    black_counts: Mapped[str] = mapped_column(Text, default="{}")
    turning_point: Mapped[str] = mapped_column(Text, default="null")  # JSON

    # Per-phase accuracy/ACPL/estimated strength, keyed by phase name. JSON for
    # the same reason as the counts above: the phase set is a tuning decision,
    # not something worth a column each. Added after the original schema, so
    # `_migrate_app_schema` backfills them on existing databases.
    white_phases: Mapped[str] = mapped_column(Text, default="{}")
    black_phases: Mapped[str] = mapped_column(Text, default="{}")

    updated_at: Mapped[datetime] = mapped_column(default=_utcnow)

    game: Mapped[Game] = relationship(back_populates="analysis")


class MoveAnalysis(Base):
    __tablename__ = "move_analysis"
    __table_args__ = (UniqueConstraint("game_id", "ply", name="uq_game_ply"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    game_id: Mapped[str] = mapped_column(
        ForeignKey("games.id", ondelete="CASCADE"), index=True
    )
    ply: Mapped[int] = mapped_column(Integer)  # 1-based half-move index
    move_number: Mapped[int] = mapped_column(Integer)  # full-move number
    color: Mapped[str] = mapped_column(String)  # "white" | "black"

    san: Mapped[str] = mapped_column(String)
    uci: Mapped[str] = mapped_column(String)
    fen_before: Mapped[str] = mapped_column(String)
    fen_after: Mapped[str] = mapped_column(String)

    # Evals in centipawns from White's POV. Mate scores are encoded as a large
    # magnitude value (see engine.MATE_SCORE).
    eval_before: Mapped[int] = mapped_column(Integer, default=0)
    eval_after: Mapped[int] = mapped_column(Integer, default=0)
    # Centipawn loss for the mover (>= 0), relative to the engine best move.
    cpl: Mapped[int] = mapped_column(Integer, default=0)

    best_move_uci: Mapped[str] = mapped_column(String, default="")
    best_move_san: Mapped[str] = mapped_column(String, default="")
    pv: Mapped[str] = mapped_column(Text, default="")  # space-separated UCI PV

    # The engine's SECOND choice in this position, from the same multipv gap
    # probe that feeds the "Great" label. Drawn as the optional second-best
    # arrow. Added after the original schema, so `_migrate_app_schema`
    # backfills it; empty on rows analysed before this existed.
    second_best_uci: Mapped[str] = mapped_column(String, default="")
    second_best_san: Mapped[str] = mapped_column(String, default="")

    classification: Mapped[str] = mapped_column(String, default="")

    game: Mapped[Game] = relationship(back_populates="moves")


class Explanation(Base):
    __tablename__ = "explanations"
    __table_args__ = (
        UniqueConstraint("fen", "move_uci", name="uq_fen_move"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    fen: Mapped[str] = mapped_column(String, index=True)
    move_uci: Mapped[str] = mapped_column(String)
    text: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(default=_utcnow)


class PuzzleAttempt(Base):
    __tablename__ = "puzzle_attempts"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    puzzle_id: Mapped[str] = mapped_column(String, index=True)
    category: Mapped[str] = mapped_column(String, index=True)
    puzzle_rating: Mapped[int] = mapped_column(Integer, default=0)
    solved: Mapped[bool] = mapped_column(default=False)
    rating_before: Mapped[int] = mapped_column(Integer, default=0)
    rating_after: Mapped[int] = mapped_column(Integer, default=0)
    created_at: Mapped[datetime] = mapped_column(default=_utcnow)


class PuzzleRating(Base):
    __tablename__ = "puzzle_ratings"

    # category name, or the literal "overall"
    category: Mapped[str] = mapped_column(String, primary_key=True)
    rating: Mapped[float] = mapped_column(Float, default=1200.0)
    rd: Mapped[float] = mapped_column(Float, default=350.0)  # rating deviation
    attempts: Mapped[int] = mapped_column(Integer, default=0)
    updated_at: Mapped[datetime] = mapped_column(default=_utcnow)


# --------------------------------------------------------------------------- #
# Puzzle DB model
# --------------------------------------------------------------------------- #
class Puzzle(PuzzleBase):
    __tablename__ = "puzzles"

    id: Mapped[str] = mapped_column(String, primary_key=True)  # Lichess puzzle id
    fen: Mapped[str] = mapped_column(String)
    moves: Mapped[str] = mapped_column(String)  # space-separated UCI solution
    rating: Mapped[int] = mapped_column(Integer, index=True)
    rating_deviation: Mapped[int] = mapped_column(Integer, default=0)
    popularity: Mapped[int] = mapped_column(Integer, default=0)
    nb_plays: Mapped[int] = mapped_column(Integer, default=0)
    themes: Mapped[str] = mapped_column(String, default="")  # space-separated
    game_url: Mapped[str] = mapped_column(String, default="")
    opening_tags: Mapped[str] = mapped_column(String, default="")
    # Our bucket: Opening|Middlegame|Endgame|Mate|Fork|Pin|Skewer|Discovered Attack
    category: Mapped[str] = mapped_column(String, index=True)
