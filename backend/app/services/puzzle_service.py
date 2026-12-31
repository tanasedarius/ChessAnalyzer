"""Puzzle selection and local rating updates.

Rating uses a simplified Glicko-style update (a single-player Elo with a
shrinking deviation). It is intentionally lightweight: enough to move the user's
rating sensibly up/down and to serve puzzles near their level, without a full
Glicko-2 implementation.
"""
from __future__ import annotations

import math

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..models import Puzzle, PuzzleAttempt, PuzzleRating

OVERALL = "overall"
DEFAULT_RATING = 1200.0
DEFAULT_RD = 350.0
MIN_RD = 50.0
Q = math.log(10) / 400.0


def _expected(rating: float, opp: float) -> float:
    return 1.0 / (1.0 + 10 ** ((opp - rating) / 400.0))


def _g(rd: float) -> float:
    return 1.0 / math.sqrt(1.0 + 3.0 * (Q**2) * (rd**2) / (math.pi**2))


def update_rating(rating: float, rd: float, opp_rating: float, score: float) -> tuple[float, float]:
    """One Glicko-style update. score=1 solved, 0 failed. Returns (rating, rd)."""
    g = _g(rd)
    e = _expected(rating, opp_rating)
    d2_inv = (Q**2) * (g**2) * e * (1 - e)
    if d2_inv <= 0:
        return rating, rd
    d2 = 1.0 / d2_inv
    denom = (1.0 / (rd**2)) + (1.0 / d2)
    new_rating = rating + (Q / denom) * g * (score - e)
    new_rd = max(MIN_RD, math.sqrt(1.0 / denom))
    return new_rating, new_rd


def get_or_create_rating(session: Session, category: str) -> PuzzleRating:
    row = session.get(PuzzleRating, category)
    if row is None:
        row = PuzzleRating(category=category, rating=DEFAULT_RATING, rd=DEFAULT_RD)
        session.add(row)
        session.commit()
    return row


def all_ratings(session: Session) -> list[PuzzleRating]:
    return list(session.execute(select(PuzzleRating)).scalars().all())


def categories(session: Session) -> list[str]:
    rows = session.execute(select(Puzzle.category).distinct()).scalars().all()
    return sorted(r for r in rows if r)


def pick_puzzle(
    session: Session,
    category: str | None,
    target_rating: float,
    window: int = 150,
    hard_min: int | None = None,
    hard_max: int | None = None,
    exclude: set[str] | None = None,
    allowed_categories: list[str] | None = None,
) -> Puzzle | None:
    """Pick a random puzzle near the target rating, widening the window if needed.

    `allowed_categories` restricts the pool to the user's chosen categories; an
    empty or None value means every category is eligible. It applies on top of
    `category`, which selects one specific bucket.
    """
    exclude = exclude or set()
    lo = int(target_rating - window)
    hi = int(target_rating + window)
    if hard_min is not None:
        lo = max(lo, hard_min)
    if hard_max is not None:
        hi = min(hi, hard_max)

    for attempt in range(4):
        stmt = select(Puzzle).where(Puzzle.rating >= lo, Puzzle.rating <= hi)
        if category and category != OVERALL:
            stmt = stmt.where(Puzzle.category == category)
        elif allowed_categories:
            stmt = stmt.where(Puzzle.category.in_(allowed_categories))
        if exclude:
            stmt = stmt.where(Puzzle.id.notin_(exclude))
        # Random ordering via SQLite's random().
        stmt = stmt.order_by(func.random()).limit(1)
        found = session.execute(stmt).scalars().first()
        if found is not None:
            return found
        # Widen the window and retry.
        lo -= window
        hi += window

    # Last resort: any puzzle in the category (still honouring the filter).
    stmt = select(Puzzle)
    if category and category != OVERALL:
        stmt = stmt.where(Puzzle.category == category)
    elif allowed_categories:
        stmt = stmt.where(Puzzle.category.in_(allowed_categories))
    return session.execute(stmt.order_by(func.random()).limit(1)).scalars().first()


def record_attempt(
    session: Session, puzzle_id: str, category: str, puzzle_rating: int, solved: bool
) -> dict[str, float]:
    """Update category + overall ratings and log the attempt."""
    result: dict[str, float] = {}
    score = 1.0 if solved else 0.0

    for cat in {category, OVERALL}:
        row = get_or_create_rating(session, cat)
        before = row.rating
        new_rating, new_rd = update_rating(row.rating, row.rd, float(puzzle_rating), score)
        row.rating = new_rating
        row.rd = new_rd
        row.attempts += 1
        if cat == category:
            result["rating_before"] = before
            result["rating_after"] = new_rating
        if cat == OVERALL:
            result["overall_before"] = before
            result["overall_after"] = new_rating

    session.add(
        PuzzleAttempt(
            puzzle_id=puzzle_id,
            category=category,
            puzzle_rating=puzzle_rating,
            solved=solved,
            rating_before=int(result.get("rating_before", 0)),
            rating_after=int(result.get("rating_after", 0)),
        )
    )
    session.commit()
    return result
