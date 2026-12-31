"""Full-game analysis orchestration.

Walks every position of a game, asks Stockfish for the eval + best move + PV,
derives centipawn loss and a chess.com-style classification per move, then
computes per-player accuracy, classification counts, and the biggest turning
point. Results are cached in SQLite keyed by game id.

Analysis runs as a background asyncio task so the HTTP request returns at once;
the frontend polls the status endpoint for progress (0..1).
"""
from __future__ import annotations

import asyncio
import io
import json

import chess
import chess.pgn

from ..db import AppSession
from ..models import Game, GameAnalysisMeta, MoveAnalysis
from . import classification as clf
from .engine import EnginePool, get_pool

# Guard against launching two analyses for the same game concurrently.
_in_progress: set[str] = set()
_in_progress_lock = asyncio.Lock()


async def start_analysis(game_id: str, stockfish_path: str, depth: int) -> bool:
    """Launch background analysis if not already running. Returns True if started."""
    async with _in_progress_lock:
        if game_id in _in_progress:
            return False
        _in_progress.add(game_id)
    asyncio.create_task(_run(game_id, stockfish_path, depth))
    return True


def _set_meta(
    session, game_id: str, *, status: str | None = None,
    progress: float | None = None, depth: int | None = None, error: str | None = None,
) -> None:
    meta = session.get(GameAnalysisMeta, game_id)
    if meta is None:
        meta = GameAnalysisMeta(game_id=game_id)
        session.add(meta)
    if status is not None:
        meta.status = status
    if progress is not None:
        meta.progress = progress
    if depth is not None:
        meta.depth = depth
    if error is not None:
        meta.error = error
    session.commit()


async def _run(game_id: str, stockfish_path: str, depth: int) -> None:
    session = AppSession()
    try:
        game = session.get(Game, game_id)
        if game is None:
            return
        _set_meta(session, game_id, status="running", progress=0.0, depth=depth, error="")

        parsed = chess.pgn.read_game(io.StringIO(game.pgn))
        if parsed is None:
            _set_meta(session, game_id, status="error", error="Could not parse PGN.")
            return

        moves = list(parsed.mainline_moves())
        if not moves:
            _set_meta(session, game_id, status="error", error="Game has no moves.")
            return

        pool = get_pool(stockfish_path)

        # Clear any stale per-move rows before recomputing.
        for row in list(game.moves):
            session.delete(row)
        session.commit()

        board = parsed.board()
        total = len(moves)
        move_rows: list[MoveAnalysis] = []

        # We need the eval BEFORE each move (= eval of the resulting position of
        # the previous analysis). Evaluate the start position once, then after
        # each move evaluate the new position; the "best move" for classifying
        # move N comes from analysing the position BEFORE move N.
        try:
            for i, move in enumerate(moves):
                row = await _analyse_one(pool, board, move, i + 1, depth)
                move_rows.append(row)
                board.push(move)
                # Progress update roughly every few plies to limit DB writes.
                if (i + 1) % 2 == 0 or i + 1 == total:
                    _set_meta(session, game_id, progress=(i + 1) / total)
        except Exception as exc:  # engine died / missing
            _set_meta(session, game_id, status="error",
                      error=f"Engine error during analysis: {exc}")
            return

        for row in move_rows:
            row.game_id = game_id
            session.add(row)
        session.commit()

        _finalise_summary(session, game, move_rows, depth)
        _set_meta(session, game_id, status="done", progress=1.0)
    finally:
        session.close()
        async with _in_progress_lock:
            _in_progress.discard(game_id)


async def _analyse_one(
    pool: EnginePool, board: chess.Board, move: chess.Move, ply: int, depth: int
) -> MoveAnalysis:
    """Analyse the position before `move`, then build a MoveAnalysis row."""
    white_to_move = board.turn == chess.WHITE
    color = "white" if white_to_move else "black"
    move_number = board.fullmove_number
    san = board.san(move)
    fen_before = board.fen()

    # Eval + best line for the position BEFORE the move.
    before = await pool.analyse(board, depth)
    eval_before_white = before.score_cp
    best_eval_white = before.score_cp  # best move keeps the engine's own eval

    # Eval AFTER the played move (from the resulting position, flipped POV handled
    # downstream because evals are always White-POV).
    after_board = board.copy()
    after_board.push(move)
    after = await pool.analyse(after_board, depth)
    eval_after_white = after.score_cp
    fen_after = after_board.fen()

    best_move = (
        chess.Move.from_uci(before.best_move_uci) if before.best_move_uci else None
    )

    ctx = clf.MoveContext(
        board_before=board.copy(),
        played_move=move,
        eval_before_white=eval_before_white,
        eval_after_white=eval_after_white,
        best_eval_white=best_eval_white,
        best_move=best_move,
        ply=ply,
    )
    label, cpl = clf.classify_move(ctx)

    return MoveAnalysis(
        ply=ply,
        move_number=move_number,
        color=color,
        san=san,
        uci=move.uci(),
        fen_before=fen_before,
        fen_after=fen_after,
        eval_before=eval_before_white,
        eval_after=eval_after_white,
        cpl=cpl,
        best_move_uci=before.best_move_uci,
        best_move_san=before.best_move_san,
        pv=" ".join(before.pv_uci[:12]),
        classification=label,
    )


def _finalise_summary(
    session, game: Game, rows: list[MoveAnalysis], depth: int
) -> None:
    """Compute per-player accuracy, counts, and the turning point."""
    white_accs: list[float] = []
    black_accs: list[float] = []
    white_cpls: list[int] = []
    black_cpls: list[int] = []
    white_counts: dict[str, int] = {}
    black_counts: dict[str, int] = {}

    biggest_swing = -1
    turning: dict | None = None

    for r in rows:
        white_pov = r.color == "white"
        # Per-move accuracy from win-prob loss (mover POV).
        wp_before = clf.win_prob_from_cp(
            r.eval_before if white_pov else -r.eval_before
        )
        wp_after = clf.win_prob_from_cp(
            r.eval_after if white_pov else -r.eval_after
        )
        acc = clf.accuracy_from_win_prob_loss(wp_before, wp_after)

        if white_pov:
            white_accs.append(acc)
            white_cpls.append(r.cpl)
            white_counts[r.classification] = white_counts.get(r.classification, 0) + 1
        else:
            black_accs.append(acc)
            black_cpls.append(r.cpl)
            black_counts[r.classification] = black_counts.get(r.classification, 0) + 1

        # Turning point: largest absolute swing in White-POV eval across a move.
        swing = abs(r.eval_after - r.eval_before)
        if swing > biggest_swing:
            biggest_swing = swing
            turning = {
                "ply": r.ply,
                "move_number": r.move_number,
                "color": r.color,
                "san": r.san,
                "swing": int(swing),
            }

    meta = session.get(GameAnalysisMeta, game.id)
    if meta is None:
        meta = GameAnalysisMeta(game_id=game.id)
        session.add(meta)

    meta.white_accuracy = round(clf.game_accuracy(white_accs), 1)
    meta.black_accuracy = round(clf.game_accuracy(black_accs), 1)
    meta.white_acpl = round(sum(white_cpls) / len(white_cpls), 1) if white_cpls else 0.0
    meta.black_acpl = round(sum(black_cpls) / len(black_cpls), 1) if black_cpls else 0.0
    meta.white_counts = json.dumps(white_counts)
    meta.black_counts = json.dumps(black_counts)
    meta.turning_point = json.dumps(turning)
    meta.depth = depth
    session.commit()
