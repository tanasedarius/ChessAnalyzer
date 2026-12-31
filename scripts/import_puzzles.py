#!/usr/bin/env python3
"""One-time (re-runnable) Lichess puzzle importer.

Downloads the Lichess puzzle database (lichess_db_puzzle.csv.zst), decompresses
it on the fly, filters to ~5,000 puzzles bucketed across categories and a spread
of ratings, and writes them into the committed puzzle SQLite DB in /data.

Lichess puzzle DB: https://database.lichess.org/#puzzles
License: Creative Commons CC0 (public domain). See README.

Usage:
    python scripts/import_puzzles.py                 # download + import
    python scripts/import_puzzles.py --limit 5000    # tune total count
    python scripts/import_puzzles.py --input FILE.zst  # use a local file
    python scripts/import_puzzles.py --keep-download   # keep the .zst

Re-running rebuilds the puzzles table from scratch (safe refresh).
"""
from __future__ import annotations

import argparse
import csv
import io
import sys
from collections import defaultdict
from pathlib import Path

import httpx
import zstandard as zstd

REPO_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(REPO_ROOT / "backend"))

# Reuse the app's models/engine so the schema stays in one place.
from app.config import get_settings  # noqa: E402
from app.db import PuzzleBase, puzzle_engine  # noqa: E402
from app.models import Puzzle  # noqa: E402
from sqlalchemy import delete  # noqa: E402
from sqlalchemy.orm import Session  # noqa: E402

LICHESS_URL = "https://database.lichess.org/lichess_db_puzzle.csv.zst"

# Rating bands we spread puzzles across so the trainer has easy->hard options.
RATING_BANDS = [(600, 1000), (1000, 1400), (1400, 1800), (1800, 2200), (2200, 2800)]

# Category detection from Lichess theme tags. Order matters: the first matching
# rule wins, so specific tactical themes are checked before broad phases.
# Lichess themes reference: https://lichess.org/training/themes
THEME_CATEGORIES: list[tuple[str, set[str]]] = [
    ("Mate", {"mate", "mateIn1", "mateIn2", "mateIn3"}),
    ("Fork", {"fork"}),
    ("Pin", {"pin"}),
    ("Skewer", {"skewer"}),
    ("Discovered Attack", {"discoveredAttack"}),
    ("Opening", {"opening"}),
    ("Endgame", {"endgame"}),
    ("Middlegame", {"middlegame"}),
]

# Target count per (category) — distributed across rating bands.
CATEGORIES = [c for c, _ in THEME_CATEGORIES]


def categorise(theme_tokens: set[str]) -> str | None:
    for name, markers in THEME_CATEGORIES:
        if theme_tokens & markers:
            return name
    return None


def band_of(rating: int) -> int:
    for i, (lo, hi) in enumerate(RATING_BANDS):
        if lo <= rating < hi:
            return i
    return len(RATING_BANDS) - 1


def iter_rows(reader: csv.DictReader):
    for row in reader:
        try:
            rating = int(row["Rating"])
        except (KeyError, ValueError):
            continue
        themes = set((row.get("Themes") or "").split())
        category = categorise(themes)
        if category is None:
            continue
        yield row, rating, themes, category


def download_to(path: Path) -> None:
    """Download the Lichess .zst to `path` (streamed, with simple progress)."""
    print(f"Downloading {LICHESS_URL}\n  -> {path} (large file, be patient)…")
    with httpx.Client(timeout=None, follow_redirects=True) as client:
        with client.stream("GET", LICHESS_URL) as resp:
            resp.raise_for_status()
            total = int(resp.headers.get("Content-Length", 0) or 0)
            done = 0
            with path.open("wb") as fh:
                for chunk in resp.iter_bytes(chunk_size=1 << 20):
                    fh.write(chunk)
                    done += len(chunk)
                    if total:
                        pct = done * 100 // total
                        print(f"\r  {done >> 20} / {total >> 20} MiB ({pct}%)", end="")
            print()


def open_decompressed(zst_path: Path) -> io.TextIOWrapper:
    """Return a text stream decompressing the .zst on the fly from disk."""
    dctx = zstd.ZstdDecompressor()
    fh = zst_path.open("rb")
    return io.TextIOWrapper(dctx.stream_reader(fh), encoding="utf-8", newline="")


def main() -> int:
    parser = argparse.ArgumentParser(description="Import Lichess puzzles.")
    parser.add_argument("--limit", type=int, default=5000, help="total puzzles")
    parser.add_argument(
        "--input",
        type=Path,
        default=None,
        help="local lichess_db_puzzle.csv.zst (skips download)",
    )
    parser.add_argument(
        "--keep-download",
        action="store_true",
        help="keep the downloaded .zst instead of deleting it",
    )
    parser.add_argument(
        "--min-popularity",
        type=int,
        default=50,
        help="skip puzzles below this popularity",
    )
    args = parser.parse_args()

    settings = get_settings()
    db_path = settings.resolve_path(settings.puzzle_db_path)
    db_path.parent.mkdir(parents=True, exist_ok=True)

    # How many puzzles per (category, band). Aim for an even spread.
    per_cat = max(1, args.limit // len(CATEGORIES))
    per_cell = max(1, per_cat // len(RATING_BANDS))
    target: dict[tuple[str, int], int] = {
        (c, b): per_cell for c in CATEGORIES for b in range(len(RATING_BANDS))
    }
    collected: dict[tuple[str, int], list[Puzzle]] = defaultdict(list)
    total = 0

    # Resolve the source: a provided local file, or download to scripts/.
    downloaded_tmp: Path | None = None
    if args.input and args.input.exists():
        zst_path = args.input
    else:
        zst_path = Path(__file__).resolve().parent / "lichess_db_puzzle.csv.zst"
        if not zst_path.exists():
            download_to(zst_path)
            downloaded_tmp = zst_path

    stream = open_decompressed(zst_path)
    reader = csv.DictReader(stream)

    print("Filtering puzzles…")
    for row, rating, themes, category in iter_rows(reader):
        if int(row.get("Popularity", 0) or 0) < args.min_popularity:
            continue
        band = band_of(rating)
        key = (category, band)
        if len(collected[key]) >= target[key]:
            continue
        collected[key].append(
            Puzzle(
                id=row["PuzzleId"],
                fen=row["FEN"],
                moves=row["Moves"],
                rating=rating,
                rating_deviation=int(row.get("RatingDeviation", 0) or 0),
                popularity=int(row.get("Popularity", 0) or 0),
                nb_plays=int(row.get("NbPlays", 0) or 0),
                themes=row.get("Themes", ""),
                game_url=row.get("GameUrl", ""),
                opening_tags=row.get("OpeningTags", ""),
                category=category,
            )
        )
        total += 1
        if total % 500 == 0:
            print(f"  collected {total}…")
        # Stop once every cell is full.
        if all(len(collected[k]) >= target[k] for k in target):
            break

    all_puzzles = [p for bucket in collected.values() for p in bucket]
    print(f"Collected {len(all_puzzles)} puzzles across {len(CATEGORIES)} categories.")

    stream.close()
    if downloaded_tmp and not args.keep_download:
        downloaded_tmp.unlink(missing_ok=True)
        print(f"Removed temporary download {downloaded_tmp.name} (use --keep-download to retain).")

    # Count per category now, before the session detaches these instances.
    counts: dict[str, int] = defaultdict(int)
    for p in all_puzzles:
        counts[p.category] += 1

    # Rewrite the table.
    PuzzleBase.metadata.create_all(puzzle_engine)
    with Session(puzzle_engine) as session:
        session.execute(delete(Puzzle))
        session.add_all(all_puzzles)
        session.commit()

    print("Per-category counts:")
    for c in CATEGORIES:
        print(f"  {c:>18}: {counts[c]}")
    print(f"Wrote {len(all_puzzles)} puzzles to {db_path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
