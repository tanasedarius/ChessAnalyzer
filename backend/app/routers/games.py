"""Game import and listing endpoints (chess.com)."""
from __future__ import annotations

from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..db import get_app_session
from ..models import Game, GameAnalysisMeta
from ..schemas import (
    ArchiveInfo,
    GameSummary,
    ImportFailure,
    ImportRequest,
    ImportResponse,
)
from ..services import chesscom
from ..services.games_service import parse_game, upsert_games

router = APIRouter(prefix="/api", tags=["games"])

# "Import recent" pulls this many month archives when the caller does not say.
DEFAULT_RECENT_MONTHS = 3
# Hard cap, so one click can never walk years of archives. chess.com asks for
# considerate use of the public API and each month is its own request.
MAX_RECENT_MONTHS = 12


def _archive_from_url(url: str) -> tuple[int, int]:
    # .../games/2024/06
    parts = url.rstrip("/").split("/")
    return int(parts[-2]), int(parts[-1])


def _accuracy_for(game: Game, meta: GameAnalysisMeta | None) -> float | None:
    if meta is None or meta.status != "done":
        return None
    return meta.white_accuracy if game.user_color == "white" else meta.black_accuracy


def _to_summary(game: Game) -> GameSummary:
    meta = game.analysis
    return GameSummary(
        id=game.id,
        url=game.url,
        white=game.white,
        black=game.black,
        white_rating=game.white_rating,
        black_rating=game.black_rating,
        user_color=game.user_color,
        user_result=game.user_result,
        result_raw=game.result_raw,
        time_class=game.time_class,
        time_control=game.time_control,
        end_time=game.end_time,
        archive=game.archive,
        eco=game.eco,
        opening_name=game.opening_name,
        analysis_status=meta.status if meta else "none",
        user_accuracy=_accuracy_for(game, meta),
    )


@router.get("/archives", response_model=list[ArchiveInfo])
async def get_archives(username: str = Query(..., min_length=1)) -> list[ArchiveInfo]:
    try:
        urls = await chesscom.list_archives(username)
    except chesscom.ChessComError as exc:
        raise HTTPException(status_code=exc.status, detail=exc.message) from exc
    out: list[ArchiveInfo] = []
    for url in urls:
        try:
            y, m = _archive_from_url(url)
        except (ValueError, IndexError):
            continue
        out.append(ArchiveInfo(year=y, month=m, label=f"{y:04d}-{m:02d}"))
    # Newest first for the UI.
    out.sort(key=lambda a: (a.year, a.month), reverse=True)
    return out


async def _import_month(
    session: Session, username: str, year: int, month: int
) -> int:
    """Fetch and upsert one month. Returns how many games were new.

    Raises ChessComError, which the callers translate differently: a single
    month becomes an HTTP error, whereas one bad month inside a multi-month run
    is collected and reported alongside whatever did import.
    """
    raw_games = await chesscom.fetch_month(username, year, month)
    archive = f"{year:04d}/{month:02d}"
    parsed = [parse_game(rg, username, archive) for rg in raw_games]
    rows = [g for g in parsed if g is not None]
    return upsert_games(session, rows)


def _stored_for_archives(
    session: Session, username: str, archives: list[str]
) -> list[Game]:
    """Every stored game for the given months, newest first."""
    return list(
        session.execute(
            select(Game)
            .where(Game.username == username.lower(), Game.archive.in_(archives))
            .order_by(Game.end_time.desc())
        )
        .scalars()
        .all()
    )


def _previous_month(year: int, month: int) -> tuple[int, int]:
    """The calendar month before (year, month), rolling the year over."""
    if month == 1:
        return year - 1, 12
    return year, month - 1


async def _import_month_set(
    session: Session,
    username: str,
    months: list[tuple[int, int]],
    *,
    skip_missing: bool = False,
) -> ImportResponse:
    """Import several months sequentially and merge the results.

    Sequential on purpose: chess.com's public API is unauthenticated and asks
    to be used considerately, so this issues one request at a time with the
    same User-Agent and error handling as a single-month import.

    A month that fails does NOT abort the run. Its error is collected and the
    response reports everything that did import, so a rate limit on one month
    cannot throw away the rest of the work.

    With `skip_missing`, a 404 is read as "that month simply is not on
    chess.com" and is not reported as a failure at all — which is the normal
    state of the current month before its first game is played. Other errors
    are still collected. If NOTHING imported (a mistyped username, say), the
    first error is raised so the user sees a real failure rather than an
    empty success.
    """
    imported = 0
    done: list[str] = []
    failed: list[ImportFailure] = []
    first_error: chesscom.ChessComError | None = None

    for year, month in months:
        archive = f"{year:04d}/{month:02d}"
        try:
            imported += await _import_month(session, username, year, month)
            done.append(archive)
        except chesscom.ChessComError as exc:
            if first_error is None:
                first_error = exc
            if skip_missing and exc.status == 404:
                continue
            failed.append(ImportFailure(archive=archive, error=exc.message))

    if not done:
        raise HTTPException(
            status_code=first_error.status if first_error else 502,
            detail=(
                first_error.message
                if first_error
                else "No months could be imported."
            ),
        )

    stored = _stored_for_archives(session, username, done)
    # Select the newest month that actually HAS games, so the UI never lands on
    # an empty month while the games sit in the one below it.
    with_games = sorted({g.archive for g in stored}, reverse=True)
    newest = with_games[0] if with_games else sorted(done, reverse=True)[0]

    return ImportResponse(
        username=username.lower(),
        archive=newest,
        imported=imported,
        total=len(stored),
        games=[_to_summary(g) for g in stored],
        archives=sorted(done, reverse=True),
        failed=failed,
    )


async def _import_latest(session: Session, username: str) -> ImportResponse:
    """The default import: the current calendar month plus the one before it.

    Deliberately does NOT ask the archives index which month is newest. That
    endpoint LAGS the per-month games endpoint: just after a month — or a year
    — rolls over it can still name the previous month as the newest, so games
    already played in the new month would never be fetched. Going straight to
    the current month by the clock (UTC, matching chess.com's archive
    boundaries) removes that dependency.

    The previous month comes along for two reasons: the first days of a new
    month are mostly about the tail of the old one, and it is what keeps the
    response useful when the new month has no games in it yet.
    """
    now = datetime.now(timezone.utc)
    # Oldest first, so the sequential requests read chronologically.
    months = [_previous_month(now.year, now.month), (now.year, now.month)]
    # The current month legitimately may not exist on chess.com yet.
    return await _import_month_set(session, username, months, skip_missing=True)


@router.post("/import", response_model=ImportResponse)
async def import_games(
    req: ImportRequest, session: Session = Depends(get_app_session)
) -> ImportResponse:
    username = req.username.strip()
    if not username:
        raise HTTPException(status_code=400, detail="Username is required.")

    if req.months is not None and req.months > 1:
        return await _import_recent_months(session, username, req.months)

    # No explicit month: the "latest" / "refresh" path.
    if req.year is None or req.month is None:
        return await _import_latest(session, username)

    # An explicit month from the picker: exactly that month, unchanged.
    year, month = req.year, req.month
    try:
        imported = await _import_month(session, username, year, month)
    except chesscom.ChessComError as exc:
        raise HTTPException(status_code=exc.status, detail=exc.message) from exc

    archive = f"{year:04d}/{month:02d}"
    stored = _stored_for_archives(session, username, [archive])
    return ImportResponse(
        username=username.lower(),
        archive=archive,
        imported=imported,
        total=len(stored),
        games=[_to_summary(g) for g in stored],
        archives=[archive],
        failed=[],
    )


async def _import_recent_months(
    session: Session, username: str, requested: int
) -> ImportResponse:
    """Import the most recent N month archives, oldest first.

    Unlike the default path this still takes its months from the archives
    index, which is the only way to know which months a player actually has.
    The index lags by a month at a rollover, so the newest month may be missing
    here — "Import latest" / "Refresh" is what covers the current month.
    """
    count = max(1, min(MAX_RECENT_MONTHS, requested))
    try:
        archive_urls = await chesscom.list_archives(username)
    except chesscom.ChessComError as exc:
        raise HTTPException(status_code=exc.status, detail=exc.message) from exc
    if not archive_urls:
        raise HTTPException(
            status_code=404,
            detail=f"chess.com has no game archives for '{username}'.",
        )

    # chess.com orders archives oldest first, so the tail is the newest N.
    months: list[tuple[int, int]] = []
    for url in archive_urls[-count:]:
        try:
            months.append(_archive_from_url(url))
        except (ValueError, IndexError):
            continue

    # These months come from the index, so each one is supposed to exist: a 404
    # here is a real anomaly and gets reported, unlike in the default path.
    return await _import_month_set(session, username, months)


@router.get("/games", response_model=list[GameSummary])
def list_games(
    username: str = Query(..., min_length=1),
    archive: str | None = None,
    session: Session = Depends(get_app_session),
) -> list[GameSummary]:
    stmt = select(Game).where(Game.username == username.strip().lower())
    if archive:
        stmt = stmt.where(Game.archive == archive)
    stmt = stmt.order_by(Game.end_time.desc())
    games = session.execute(stmt).scalars().all()
    return [_to_summary(g) for g in games]
