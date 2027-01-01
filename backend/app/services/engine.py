"""Stockfish engine management.

python-chess talks to Stockfish over UCI with a *blocking* API. To keep FastAPI
responsive we:
  * keep a small pool of long-lived engine processes (started once, reused),
  * guard each with a lock so one process serves one request at a time,
  * run every blocking engine call inside `asyncio.to_thread`,
  * shut every process down cleanly on app shutdown (no leaked processes).

Evaluations are normalised to centipawns from White's point of view. Mate scores
are mapped to +/- MATE_SCORE so downstream math has a finite number to work with.
"""
from __future__ import annotations

import asyncio
import logging
import threading
from dataclasses import dataclass

import chess
import chess.engine

logger = logging.getLogger(__name__)

# A mate is represented as this many centipawns (clamped). Large enough to sit
# well above any normal material eval, small enough to keep win% math stable.
MATE_SCORE = 10_000

# Any |score| within this much of MATE_SCORE is a mate score, not a material
# eval. Also caps how deep a mate we claim to recognise. The frontend mirrors
# this as MATE_BAND in chess/eval.ts.
MATE_DISTANCE_LIMIT = 1_000


@dataclass(frozen=True)
class EvalResult:
    """Result of evaluating a single position."""

    # Centipawns from White's POV (mate encoded as +/- MATE_SCORE-ish).
    score_cp: int
    best_move_uci: str
    best_move_san: str
    pv_uci: list[str]
    # Eval (White POV) of the engine's SECOND-best line, when the caller asked
    # for multipv >= 2. None when only one line was requested, or when the
    # position has a single legal move (there is no alternative).
    second_best_cp: int | None = None
    # First move of that second-best line, so callers can draw it as an arrow.
    # Empty whenever second_best_cp is None.
    second_best_move_uci: str = ""
    second_best_move_san: str = ""
    # Forced-mate distance in MOVES, from the SIDE TO MOVE's point of view:
    # positive = the side to move mates in N, negative = it gets mated in N.
    # None when the position is not a forced mate. This is the side-to-move
    # convention deliberately, because "mate in N" is only meaningful relative
    # to whoever is delivering it; `score_cp` stays White-POV as always.
    mate_in: int | None = None


def score_to_cp_white(score: chess.engine.PovScore) -> int:
    """Convert a PovScore to centipawns from White's perspective."""
    white = score.white()
    if white.is_mate():
        mate_in = white.mate() or 0
        # Closer mates are "more winning". Subtract plies so mate-in-1 > mate-in-5.
        if mate_in > 0:
            return MATE_SCORE - mate_in
        return -MATE_SCORE - mate_in  # mate_in negative -> -MATE+|n|
    cp = white.score()
    return 0 if cp is None else cp


def score_to_mate_in(score: chess.engine.PovScore) -> int | None:
    """Forced-mate distance from the side-to-move's POV, or None.

    `PovScore.relative` is already relative to whoever is to move in the
    analysed position, so its `.mate()` is exactly the signed distance we want.
    """
    relative = score.relative
    return relative.mate() if relative.is_mate() else None


def mate_in_from_cp(cp_white: int, white_to_move: bool) -> int | None:
    """Recover the mate distance from a stored White-POV centipawn score.

    `score_to_cp_white` encodes a mate as `MATE_SCORE - distance` (or the
    negative mirror), which is lossless, so cached analysis rows can report
    "mate in N" without needing their own column. Returns the same
    side-to-move-relative sign convention as `EvalResult.mate_in`.

    A return of 0 means the side to move is checkmated *right now* — there is no
    sequence left to play out, which is why callers offering a "show the mate"
    action must treat 0 as "nothing to show".
    """
    magnitude = abs(cp_white)
    if magnitude < MATE_SCORE - MATE_DISTANCE_LIMIT:
        return None
    distance = MATE_SCORE - magnitude
    white_mates = cp_white > 0
    return distance if white_mates == white_to_move else -distance


class _EngineHandle:
    """A single Stockfish process plus a lock serialising access to it."""

    def __init__(self, path: str) -> None:
        self._path = path
        self._engine = chess.engine.SimpleEngine.popen_uci(path)
        self.lock = threading.Lock()

    @property
    def engine(self) -> chess.engine.SimpleEngine:
        return self._engine

    def close(self) -> None:
        try:
            self._engine.quit()
        except Exception:
            # Best-effort; process may already be gone.
            try:
                self._engine.close()
            except Exception:
                pass


# How many Stockfish processes the shared pool keeps alive. Each one serves a
# single request at a time (guarded by its own lock), so this is the real cap on
# how much engine work can happen at once. `analysis_service` sizes its
# concurrent-analysis limit from this, so the two cannot drift apart.
ENGINE_POOL_SIZE = 2


class EnginePool:
    """A tiny pool of reusable Stockfish processes."""

    def __init__(self, path: str, size: int = ENGINE_POOL_SIZE) -> None:
        self._path = path
        self._size = max(1, size)
        self._handles: list[_EngineHandle] = []
        self._rr = 0
        self._rr_lock = threading.Lock()
        self._started = False

    def start(self) -> None:
        if self._started:
            return
        self._handles = [_EngineHandle(self._path) for _ in range(self._size)]
        self._started = True

    def _acquire(self) -> _EngineHandle:
        """Round-robin pick, then block on that handle's lock (blocking call)."""
        with self._rr_lock:
            handle = self._handles[self._rr % len(self._handles)]
            self._rr += 1
        handle.lock.acquire()
        return handle

    @staticmethod
    def _terminal_result(board: chess.Board) -> EvalResult:
        """Encode a finished position without calling the engine.

        Stockfish cannot search a position where the game is already over (it
        has no legal moves to return), so we derive the score directly. Uses the
        same White-POV convention as `score_to_cp_white`.
        """
        if board.is_checkmate():
            # The side to move has been mated.
            cp = -MATE_SCORE if board.turn == chess.WHITE else MATE_SCORE
        else:
            # Stalemate, insufficient material, repetition, fifty-move.
            cp = 0
        # 0 = "mated on the board", matching mate_in_from_cp so the cached-eval
        # and live-engine paths agree. Not None, which means "not a mate", and
        # not a signed distance, because there is no sequence left to play.
        return EvalResult(
            score_cp=cp,
            best_move_uci="",
            best_move_san="",
            pv_uci=[],
            mate_in=0 if board.is_checkmate() else None,
        )

    def _run_analysis(
        self, handle: _EngineHandle, board: chess.Board, depth: int, multipv: int
    ) -> EvalResult:
        """One analysis on an already-acquired handle."""
        limit = chess.engine.Limit(depth=depth)
        second_cp: int | None = None
        second_uci = ""
        second_san = ""

        if multipv > 1:
            # python-chess returns a LIST of info dicts when multipv is set,
            # ordered best-first (we sort defensively on the multipv rank).
            infos = handle.engine.analyse(board, limit, multipv=multipv)
            infos = sorted(infos, key=lambda i: int(i.get("multipv", 1)))
            primary = infos[0]
            if len(infos) > 1:
                second_cp = score_to_cp_white(infos[1]["score"])
                second_pv = infos[1].get("pv", []) or []
                if second_pv:
                    second_uci = second_pv[0].uci()
                    second_san = board.san(second_pv[0])
        else:
            primary = handle.engine.analyse(board, limit)

        score = primary["score"]
        pv_moves = primary.get("pv", []) or []
        best = pv_moves[0] if pv_moves else None
        best_san = board.san(best) if best else ""
        return EvalResult(
            score_cp=score_to_cp_white(score),
            best_move_uci=best.uci() if best else "",
            best_move_san=best_san,
            pv_uci=[m.uci() for m in pv_moves],
            second_best_cp=second_cp,
            second_best_move_uci=second_uci,
            second_best_move_san=second_san,
            mate_in=score_to_mate_in(score),
        )

    def _restart_slot(self, dead: _EngineHandle) -> None:
        """Swap a dead engine out of the pool for a fresh process.

        Stockfish exits if it is ever handed a position it rejects, and every
        later call on that handle then raises "engine event loop dead" — which
        used to brick the whole pool until the server restarted. Replacing the
        slot keeps the rest of the session working.
        """
        with self._rr_lock:
            for i, handle in enumerate(self._handles):
                if handle is dead:
                    try:
                        dead.close()
                    except Exception:
                        pass
                    self._handles[i] = _EngineHandle(self._path)
                    logger.warning("Replaced a dead Stockfish process in the pool.")
                    return

    def _analyse_sync(
        self, board: chess.Board, depth: int, multipv: int = 1
    ) -> EvalResult:
        if board.is_game_over():
            return self._terminal_result(board)

        last_error: chess.engine.EngineTerminatedError | None = None
        # Two attempts: if the engine in this slot has died, replace it and try
        # once more on a fresh process.
        for _ in range(2):
            handle = self._acquire()
            try:
                return self._run_analysis(handle, board, depth, multipv)
            except chess.engine.EngineTerminatedError as exc:
                last_error = exc
                self._restart_slot(handle)
            finally:
                handle.lock.release()

        assert last_error is not None
        raise last_error

    async def analyse(
        self, board: chess.Board, depth: int, multipv: int = 1
    ) -> EvalResult:
        """Analyse a position asynchronously (runs in a worker thread).

        Pass multipv=2 to also get the second-best line's eval, which the move
        classifier needs to recognise "only move" situations ("Great").
        """
        # Copy the board so the worker thread owns its own object.
        return await asyncio.to_thread(
            self._analyse_sync, board.copy(), depth, multipv
        )

    def shutdown(self) -> None:
        for handle in self._handles:
            handle.close()
        self._handles = []
        self._started = False


# --------------------------------------------------------------------------- #
# Process-wide pool, (re)built when the Stockfish path changes.
# --------------------------------------------------------------------------- #
_pool: EnginePool | None = None
_pool_path: str | None = None
_pool_guard = threading.Lock()


def get_pool(path: str) -> EnginePool:
    """Return the shared pool, rebuilding it if the configured path changed."""
    global _pool, _pool_path
    with _pool_guard:
        if _pool is None or _pool_path != path:
            if _pool is not None:
                _pool.shutdown()
            _pool = EnginePool(path)
            _pool.start()
            _pool_path = path
        return _pool


def shutdown_pool() -> None:
    global _pool, _pool_path
    with _pool_guard:
        if _pool is not None:
            _pool.shutdown()
        _pool = None
        _pool_path = None


def probe_engine(path: str) -> tuple[bool, str]:
    """Quick connection test for the Settings 'test connection' button.

    Starts a throwaway engine, reads its name, and shuts it down. Returns
    (ok, message) and never raises.
    """
    try:
        engine = chess.engine.SimpleEngine.popen_uci(path)
        try:
            name = engine.id.get("name", "Stockfish")
        finally:
            engine.quit()
        return True, f"Connected to {name}"
    except FileNotFoundError:
        return False, f"Stockfish binary not found at '{path}'"
    except Exception as exc:  # pragma: no cover - defensive
        return False, f"Failed to start engine: {exc}"
