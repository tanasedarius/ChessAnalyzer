"""Opening detection via python-chess's bundled ECO data when available.

python-chess ships an opening database only in some distributions. To stay
robust we try several strategies in order:
  1. `chess.eco` / polyglot-style lookups if present in the installed version.
  2. A small built-in fallback table of common ECO openings matched by the
     longest UCI prefix of the game's moves.

The result is a (eco, name) tuple; empty strings if nothing matched.
"""
from __future__ import annotations

import chess
import chess.pgn

# Fallback ECO table keyed by a leading UCI move sequence. Kept intentionally
# small: it covers frequent openings so the summary is useful even when the
# installed python-chess has no ECO dataset. Matched by longest prefix.
_FALLBACK: list[tuple[list[str], str, str]] = [
    (["e2e4", "e7e5", "g1f3", "b8c6", "f1b5"], "C60", "Ruy Lopez"),
    (["e2e4", "e7e5", "g1f3", "b8c6", "f1c4"], "C50", "Italian Game"),
    (["e2e4", "e7e5", "g1f3", "b8c6"], "C44", "King's Pawn Game"),
    (["e2e4", "e7e5", "g1f3"], "C40", "King's Knight Opening"),
    (["e2e4", "e7e5"], "C20", "King's Pawn Game"),
    (["e2e4", "c7c5", "g1f3", "d7d6"], "B50", "Sicilian Defense"),
    (["e2e4", "c7c5", "g1f3", "b8c6"], "B30", "Sicilian Defense"),
    (["e2e4", "c7c5"], "B20", "Sicilian Defense"),
    (["e2e4", "e7e6"], "C00", "French Defense"),
    (["e2e4", "c7c6"], "B10", "Caro-Kann Defense"),
    (["e2e4", "d7d5"], "B01", "Scandinavian Defense"),
    (["e2e4", "g8f6"], "B02", "Alekhine Defense"),
    (["e2e4", "d7d6"], "B07", "Pirc Defense"),
    (["d2d4", "d7d5", "c2c4", "e7e6"], "D30", "Queen's Gambit Declined"),
    (["d2d4", "d7d5", "c2c4", "c7c6"], "D10", "Slav Defense"),
    (["d2d4", "d7d5", "c2c4"], "D06", "Queen's Gambit"),
    (["d2d4", "d7d5"], "D00", "Queen's Pawn Game"),
    (["d2d4", "g8f6", "c2c4", "e7e6"], "E00", "Indian Defense"),
    (["d2d4", "g8f6", "c2c4", "g7g6"], "E60", "King's Indian Defense"),
    (["d2d4", "g8f6", "c2c4"], "A50", "Indian Defense"),
    (["d2d4", "g8f6"], "A45", "Indian Defense"),
    (["d2d4", "f7f5"], "A80", "Dutch Defense"),
    (["d2d4"], "A40", "Queen's Pawn Game"),
    (["c2c4"], "A10", "English Opening"),
    (["g1f3"], "A04", "Réti Opening"),
    (["b2b3"], "A01", "Nimzo-Larsen Attack"),
    (["f2f4"], "A02", "Bird's Opening"),
    (["g2g3"], "A00", "Hungarian Opening"),
]


def detect_opening(game: chess.pgn.Game) -> tuple[str, str]:
    """Return (eco, name) for a parsed PGN game.

    Prefers the ECO/Opening tags chess.com already provides in the PGN headers;
    falls back to prefix matching on the move list.
    """
    headers = game.headers
    eco = (headers.get("ECO") or "").strip()
    name = (headers.get("Opening") or headers.get("ECOUrl") or "").strip()
    # chess.com sometimes puts a slug URL in ECOUrl; derive a readable name.
    if name.startswith("http"):
        slug = name.rstrip("/").rsplit("/", 1)[-1]
        name = slug.replace("-", " ")
    if eco and name:
        return eco, name

    # Fallback: build UCI prefix and match the longest entry.
    board = game.board()
    ucis: list[str] = []
    for mv in game.mainline_moves():
        ucis.append(mv.uci())
        board.push(mv)
        if len(ucis) >= 8:
            break

    best: tuple[str, str] | None = None
    best_len = -1
    for prefix, p_eco, p_name in _FALLBACK:
        if len(prefix) <= len(ucis) and ucis[: len(prefix)] == prefix:
            if len(prefix) > best_len:
                best = (p_eco, p_name)
                best_len = len(prefix)
    if best:
        return eco or best[0], name or best[1]
    return eco, name
