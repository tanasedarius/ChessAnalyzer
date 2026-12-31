"""Thin async client for the chess.com public read-only API.

No API key required. chess.com asks for a descriptive User-Agent; omitting it
gets requests throttled/blocked, so we always send one.

Endpoints used:
  * GET /pub/player/{user}/games/archives   -> list of month archive URLs
  * GET /pub/player/{user}/games/{YYYY}/{MM} -> games for one month
"""
from __future__ import annotations

import httpx

API_BASE = "https://api.chess.com/pub"
# A contactable User-Agent is what chess.com's API docs request.
USER_AGENT = "ChessAnalyzer/1.0 (local personal analysis tool)"


class ChessComError(Exception):
    """Raised for user-facing chess.com API failures."""

    def __init__(self, message: str, status: int = 502) -> None:
        super().__init__(message)
        self.message = message
        self.status = status


def _client() -> httpx.AsyncClient:
    return httpx.AsyncClient(
        headers={"User-Agent": USER_AGENT, "Accept": "application/json"},
        timeout=httpx.Timeout(20.0),
        follow_redirects=True,
        # Same IPv6 precaution as the Gemini client: bind IPv4 so a broken v6
        # route cannot stall requests.
        transport=httpx.AsyncHTTPTransport(local_address="0.0.0.0"),
    )


async def _get_json(url: str) -> dict:
    async with _client() as client:
        try:
            resp = await client.get(url)
        except httpx.RequestError as exc:
            raise ChessComError(
                f"Could not reach chess.com: {exc}", status=503
            ) from exc

    if resp.status_code == 404:
        raise ChessComError("User or data not found on chess.com.", status=404)
    if resp.status_code == 429:
        raise ChessComError(
            "chess.com rate limit hit. Wait a moment and try again.", status=429
        )
    if resp.status_code >= 400:
        raise ChessComError(
            f"chess.com returned an error ({resp.status_code}).",
            status=502,
        )
    try:
        return resp.json()
    except ValueError as exc:
        raise ChessComError("chess.com returned an invalid response.") from exc


async def list_archives(username: str) -> list[str]:
    """Return month-archive URLs, newest last (as chess.com orders them)."""
    user = username.strip().lower()
    if not user:
        raise ChessComError("Username is required.", status=400)
    data = await _get_json(f"{API_BASE}/player/{user}/games/archives")
    return list(data.get("archives", []))


async def fetch_month(username: str, year: int, month: int) -> list[dict]:
    """Return raw game dicts for one month (YYYY/MM)."""
    user = username.strip().lower()
    url = f"{API_BASE}/player/{user}/games/{year:04d}/{month:02d}"
    data = await _get_json(url)
    return list(data.get("games", []))
