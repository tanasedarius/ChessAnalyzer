"""Game import and listing endpoints (chess.com)."""
from __future__ import annotations

from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..db import get_app_session
from ..models import Game, GameAnalysisMeta
from ..schemas import ArchiveInfo, GameSummary, ImportRequest, ImportResponse
from ..services import chesscom
from ..services.games_service import parse_game, upsert_games

router = APIRouter(prefix="/api", tags=["games"])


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


@router.post("/import", response_model=ImportResponse)
async def import_games(
    req: ImportRequest, session: Session = Depends(get_app_session)
) -> ImportResponse:
    username = req.username.strip()
    if not username:
        raise HTTPException(status_code=400, detail="Username is required.")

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
        raw_games = await chesscom.fetch_month(username, year, month)
    except chesscom.ChessComError as exc:
        raise HTTPException(status_code=exc.status, detail=exc.message) from exc

    archive = f"{year:04d}/{month:02d}"
    parsed = [parse_game(rg, username, archive) for rg in raw_games]
    rows = [g for g in parsed if g is not None]
    imported = upsert_games(session, rows)

    # Return the full set for that month (newest first).
    stored = (
        session.execute(
            select(Game)
            .where(Game.username == username.lower(), Game.archive == archive)
            .order_by(Game.end_time.desc())
        )
        .scalars()
        .all()
    )
    return ImportResponse(
        username=username.lower(),
        archive=archive,
        imported=imported,
        total=len(stored),
        games=[_to_summary(g) for g in stored],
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
