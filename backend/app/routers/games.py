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


@router.post("/import", response_model=ImportResponse)
async def import_games(
    req: ImportRequest, session: Session = Depends(get_app_session)
) -> ImportResponse:
    username = req.username.strip()
    if not username:
        raise HTTPException(status_code=400, detail="Username is required.")

    if req.months is not None and req.months > 1:
        return await _import_recent_months(session, username, req.months)

    # Resolve the month: explicit, else most recent archive.
    year, month = req.year, req.month
    if year is None or month is None:
        try:
            archives = await chesscom.list_archives(username)
        except chesscom.ChessComError as exc:
            raise HTTPException(status_code=exc.status, detail=exc.message) from exc
        if not archives:
            now = datetime.now(timezone.utc)
            year, month = now.year, now.month
        else:
            year, month = _archive_from_url(archives[-1])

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

    Sequential on purpose: chess.com's public API is unauthenticated and asks to
    be used considerately, so this issues one request at a time with the same
    User-Agent and error handling as a single-month import.

    A month that fails does NOT abort the run. Its error is collected and the
    response reports everything that did import, so a rate limit or one empty
    month cannot throw away the rest of the work.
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

    imported = 0
    done: list[str] = []
    failed: list[ImportFailure] = []
    for year, month in months:
        archive = f"{year:04d}/{month:02d}"
        try:
            imported += await _import_month(session, username, year, month)
            done.append(archive)
        except chesscom.ChessComError as exc:
            failed.append(ImportFailure(archive=archive, error=exc.message))

    if not done:
        # Nothing at all came through: surface the first reason as the error.
        detail = failed[0].error if failed else "No months could be imported."
        raise HTTPException(status_code=502, detail=detail)

    stored = _stored_for_archives(session, username, done)
    newest = sorted(done, reverse=True)[0]
    return ImportResponse(
        username=username.lower(),
        archive=newest,
        imported=imported,
        total=len(stored),
        games=[_to_summary(g) for g in stored],
        archives=sorted(done, reverse=True),
        failed=failed,
    )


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
