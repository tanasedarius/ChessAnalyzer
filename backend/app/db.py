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

import logging

from sqlalchemy import create_engine, inspect, text
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker

from .config import get_settings

logger = logging.getLogger(__name__)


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


def _migrate_app_schema() -> None:
    """Add columns introduced after a database was first created.

    `create_all` only ever creates missing TABLES, so a column added to an
    existing model is invisible to an older file and every query against it
    fails with "no such column". There is no Alembic here (and no new
    dependencies allowed), so this does the one thing SQLite needs: compare the
    model's columns against `PRAGMA table_info` and `ALTER TABLE ... ADD COLUMN`
    whatever is missing. Idempotent, and a no-op on a fresh database.
    """
    from . import models  # noqa: F401  (ensures metadata is populated)

    inspector = inspect(app_engine)
    existing_tables = set(inspector.get_table_names())

    with app_engine.begin() as connection:
        for table in Base.metadata.sorted_tables:
            if table.name not in existing_tables:
                continue  # create_all just made it, so it is already current
            present = {col["name"] for col in inspector.get_columns(table.name)}
            for column in table.columns:
                if column.name in present:
                    continue
                ddl_type = column.type.compile(dialect=app_engine.dialect)
                default = column.default.arg if column.default is not None else None
                clause = f'ALTER TABLE "{table.name}" ADD COLUMN "{column.name}" {ddl_type}'
                if isinstance(default, (str, int, float)):
                    literal = (
                        f"'{default}'" if isinstance(default, str) else str(default)
                    )
                    clause += f" DEFAULT {literal}"
                connection.execute(text(clause))
                logger.info(
                    "Added missing column %s.%s", table.name, column.name
                )


def init_db() -> None:
    """Create all tables if they do not exist. Safe to call repeatedly."""
    # Import models so they register on the metadata before create_all.
    from . import models  # noqa: F401

    Base.metadata.create_all(app_engine)
    PuzzleBase.metadata.create_all(puzzle_engine)
    # Bring an older app DB up to date with columns added since it was made.
    _migrate_app_schema()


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
