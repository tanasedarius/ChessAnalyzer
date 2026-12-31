"""SQLAlchemy engine/session setup for the app DB and the puzzle DB.

Two separate SQLite files:
  * app DB     — mutable: settings, cached games/analysis, AI explanations,
                 puzzle progress. Created on first run, gitignored.
  * puzzle DB  — read-mostly: the ~5k imported Lichess puzzles. Committed.

Schema is auto-created on first run via `init_db()`.
"""
from __future__ import annotations

from collections.abc import Iterator
from pathlib import Path

from sqlalchemy import create_engine
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker

from .config import get_settings


class Base(DeclarativeBase):
    """Declarative base for all app-DB models."""


class PuzzleBase(DeclarativeBase):
    """Declarative base for the separate puzzle-DB models."""


def _make_engine(db_path: Path):
    db_path.parent.mkdir(parents=True, exist_ok=True)
    # check_same_thread=False: we run blocking engine/analysis work in a thread
    # pool, so a connection may be touched from a worker thread.
    engine = create_engine(
        f"sqlite:///{db_path}",
        connect_args={"check_same_thread": False},
        future=True,
    )
    return engine


_settings = get_settings()
app_engine = _make_engine(_settings.resolve_path(_settings.app_db_path))
puzzle_engine = _make_engine(_settings.resolve_path(_settings.puzzle_db_path))

AppSession = sessionmaker(bind=app_engine, expire_on_commit=False, class_=Session)
PuzzleSession = sessionmaker(bind=puzzle_engine, expire_on_commit=False, class_=Session)


def init_db() -> None:
    """Create all tables if they do not exist. Safe to call repeatedly."""
    # Import models so they register on the metadata before create_all.
    from . import models  # noqa: F401

    Base.metadata.create_all(app_engine)
    PuzzleBase.metadata.create_all(puzzle_engine)


def get_app_session() -> Iterator[Session]:
    """FastAPI dependency yielding an app-DB session."""
    session = AppSession()
    try:
        yield session
    finally:
        session.close()


def get_puzzle_session() -> Iterator[Session]:
    """FastAPI dependency yielding a puzzle-DB session."""
    session = PuzzleSession()
    try:
        yield session
    finally:
        session.close()
