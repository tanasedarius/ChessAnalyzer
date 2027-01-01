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
from .engine import ENGINE_POOL_SIZE, EnginePool, EvalResult, get_pool

# Guard against launching two analyses for the same game concurrently.
_in_progress: set[str] = set()
_in_progress_lock = asyncio.Lock()

# How many full-game analyses may run at once, across all callers.
#
# Sized to the engine pool (one in-flight analysis per Stockfish process):
#   * More tasks than engines buys nothing. Every engine call already blocks on
#     a per-process lock, so extra analyses would only queue there — but they
#     queue while holding a thread from asyncio's default executor, and those
#     threads are shared with the interactive endpoints (explore, mate-line,
#     the Settings engine probe). A handful of simultaneous game analyses could
#     therefore starve the snappy requests the UI depends on.
#   * Fewer would leave an engine process idle.
#
# Games over the limit are NOT rejected: they are marked "running" with 0
# progress straight away and wait their turn, so the UI shows its usual progress
# bar and its existing polling carries it through to completion.
MAX_CONCURRENT_ANALYSES = ENGINE_POOL_SIZE
_analysis_slots = asyncio.Semaphore(MAX_CONCURRENT_ANALYSES)

# Stand-in "gap to the next-best move" when the position has exactly one legal
# move: there is no alternative, so the played move is trivially the only one.
ONLY_MOVE_GAP = 10_000

# Depth for the auxiliary multipv=2 "gap probe" (see `_run`). The gap only feeds
# a coarse 150cp "was this the only move?" test, so it does not need the full
# search depth — and a full-depth multipv=2 search costs ~3x a multipv=1 one,
# which would wipe out the single-pass saving. Capped by the analysis depth.
GAP_PROBE_DEPTH = 8


async def start_analysis(
    game_id: str, stockfish_path: str, depth: int, *, force: bool = False
) -> bool:
    """Launch background analysis. Returns True if a run was started.

    `force` powers the "Re-analyze" action: it discards the cached analysis and
    starts over regardless of the current status. That is also the recovery path
    for a game whose status is stuck at "running" — an older build could leave
    such a row behind if the process died mid-run, and without this the UI would
    sit on a progress bar forever with no way out.

    The in-progress guard is still honoured for a run started in THIS process,
    so a double click cannot spawn two concurrent analyses of the same game. A
    stale flag from a previous process cannot exist, because the set is
    in-memory.

    At most MAX_CONCURRENT_ANALYSES games are analysed at a time; a run started
    beyond that waits its turn inside the background task, so this function
    still returns immediately and the game still reports as "running".
    """
    async with _in_progress_lock:
        if game_id in _in_progress:
            return False
        _in_progress.add(game_id)

    # From here the flag is held, so every failure path has to release it or the
    # game would be permanently unanalysable in this process — the one way the
    # per-game guard could wedge itself.
    try:
        if force:
            # Wipe the cached result before the new run so the UI immediately
            # shows a fresh 0% rather than the previous game's numbers.
            _clear_cached_analysis(game_id)
        asyncio.create_task(_run(game_id, stockfish_path, depth))
    except BaseException:
        async with _in_progress_lock:
            _in_progress.discard(game_id)
        raise
    return True


def _clear_cached_analysis(game_id: str) -> None:
    """Drop a game's stored analysis: per-move rows plus the summary row."""
    session = AppSession()
    try:
        session.query(MoveAnalysis).filter(
            MoveAnalysis.game_id == game_id
        ).delete(synchronize_session=False)
        meta = session.get(GameAnalysisMeta, game_id)
        if meta is not None:
            meta.status = "none"
            meta.progress = 0.0
            meta.error = ""
            meta.white_accuracy = 0.0
            meta.black_accuracy = 0.0
            meta.white_acpl = 0.0
            meta.black_acpl = 0.0
            meta.white_counts = "{}"
            meta.black_counts = "{}"
            meta.white_phases = "{}"
            meta.black_phases = "{}"
            meta.turning_point = "null"
        session.commit()
    finally:
        session.close()


def reset_stale_analyses() -> int:
    """Clear "running" rows left behind by a previous process.

    Analyses live in an asyncio task inside this process and `_in_progress` is
    in-memory, so a row still marked running at startup can only be a leftover
    from a run that was interrupted. Such a row makes the analyzer show a
    progress spinner forever with no way to restart, so it is reset to the
    unanalysed state. Returns how many rows were cleared.
    """
    session = AppSession()
    try:
        stale = (
            session.query(GameAnalysisMeta)
            .filter(GameAnalysisMeta.status == "running")
            .all()
        )
        for meta in stale:
            meta.status = "none"
            meta.progress = 0.0
            meta.error = ""
        if stale:
            session.commit()
        return len(stale)
    finally:
        session.close()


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
    """Background entry point: queue for a slot, then analyse.

    The per-game flag is released here, in one place, so it is freed whatever
    happens inside — including cancellation at shutdown while still queued.
    """
    try:
        # Mark it running BEFORE waiting for a slot, so a queued game shows the
        # usual progress bar instead of looking unanalysed.
        _mark_running(game_id, depth)
        async with _analysis_slots:
            await _analyse(game_id, stockfish_path, depth)
    finally:
        async with _in_progress_lock:
            _in_progress.discard(game_id)


def _mark_running(game_id: str, depth: int) -> None:
    """Flip the stored status to running/0% in its own short session."""
    session = AppSession()
    try:
        _set_meta(
            session, game_id, status="running", progress=0.0, depth=depth, error=""
        )
    finally:
        session.close()


async def _analyse(game_id: str, stockfish_path: str, depth: int) -> None:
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

        # --- SINGLE-PASS EVALUATION -------------------------------------- #
        # The position *after* move N is the same position as the one *before*
        # move N+1, so evaluating both per move would search every interior node
        # twice. Instead we walk the mainline once and evaluate each distinct
        # node exactly once at full depth: node i is the position after i plies
        # (node 0 = the start). Move N then reuses node[N-1] (eval before + best
        # move + PV) and node[N].score_cp (eval after) — no re-search.
        #
        # Alongside each pre-move node we run one cheap multipv=2 "gap probe" at
        # GAP_PROBE_DEPTH purely to learn how far the best move is ahead of the
        # second-best, which the classifier needs for the "Great" label. Running
        # the MAIN search at multipv=2 was measured ~3x slower than multipv=1,
        # so keeping the probe shallow and separate is what makes this a net win.
        nodes: list[chess.Board] = []
        walker = parsed.board()
        nodes.append(walker.copy())
        for move in moves:
            walker.push(move)
            nodes.append(walker.copy())

        probe_depth = min(GAP_PROBE_DEPTH, depth)
        total_nodes = len(nodes)
        node_evals: list[EvalResult] = []
        gaps: list[int] = []
        seconds: list[tuple[str, str]] = []
        try:
            for i, node_board in enumerate(nodes):
                node_evals.append(await pool.analyse(node_board, depth, 1))
                if i < len(moves):
                    # Probe immediately after the full search so it reuses the
                    # engine's warm transposition table for this position.
                    probe = await pool.analyse(node_board, probe_depth, 2)
                    gaps.append(
                        _second_best_gap(probe, node_board.turn == chess.WHITE)
                    )
                    # Same probe supplies the second-best MOVE for the optional
                    # arrow, so no extra search is needed for it.
                    seconds.append(
                        (probe.second_best_move_uci, probe.second_best_move_san)
                    )
                if (i + 1) % 2 == 0 or i + 1 == total_nodes:
                    _set_meta(session, game_id, progress=(i + 1) / total_nodes)
        except Exception as exc:  # engine died / missing
            _set_meta(session, game_id, status="error",
                      error=f"Engine error during analysis: {exc}")
            return

        move_rows = [
            _build_move_row(
                board_before=nodes[i],
                move=move,
                ply=i + 1,
                before=node_evals[i],
                after=node_evals[i + 1],
                fen_after=nodes[i + 1].fen(),
                second_best_gap=gaps[i],
                second_best=seconds[i],
            )
            for i, move in enumerate(moves)
        ]

        for row in move_rows:
            row.game_id = game_id
            session.add(row)
        session.commit()

        _finalise_summary(session, game, move_rows, depth)
        _set_meta(session, game_id, status="done", progress=1.0)
    finally:
        session.close()


def _second_best_gap(probe: EvalResult, white_to_move: bool) -> int:
    """How far the best move is ahead of the second-best, in the mover's POV.

    Both evals come from the same multipv probe, so they are directly
    comparable. A position with a single legal move reports no second line,
    which we treat as an infinite gap (it genuinely is the only move).
    """
    if probe.second_best_cp is None:
        return ONLY_MOVE_GAP
    sign = 1 if white_to_move else -1
    return max(0, (probe.score_cp - probe.second_best_cp) * sign)


def ply_of(board: chess.Board) -> int:
    """1-based half-move index of the move about to be played from `board`.

    The classifier uses it for the "Book" window, so explore-mode moves need the
    same number a full-game walk would have given them.
    """
    base = (board.fullmove_number - 1) * 2
    return base + (1 if board.turn == chess.WHITE else 2)


# A mate line is a forced sequence, so the engine finds it quickly, but the PV
# returned by one search is only ~depth plies long. Rather than guessing a depth
# big enough for an M14 (27 plies), we walk the PV and re-analyse from wherever
# it runs out, appending until the line actually ends in checkmate. That keeps
# each individual search cheap and terminates on its own.
MATE_LINE_MAX_PLIES = 60
MATE_LINE_MAX_SEARCHES = 16


async def build_mate_line(
    pool: EnginePool, board: chess.Board, depth: int
) -> tuple[list[chess.Move], bool]:
    """Follow the engine's forced line until checkmate.

    Returns (moves, reaches_mate). `reaches_mate` is False when the search ran
    out of budget before a mate appeared, in which case the caller still gets
    the best line found so far.
    """
    line: list[chess.Move] = []
    walker = board.copy()

    for _ in range(MATE_LINE_MAX_SEARCHES):
        if walker.is_game_over():
            break

        result = await pool.analyse(walker, depth)
        if not result.pv_uci:
            break

        advanced = False
        for uci in result.pv_uci:
            try:
                move = chess.Move.from_uci(uci)
            except ValueError:
                break
            if move not in walker.legal_moves:
                break
            walker.push(move)
            line.append(move)
            advanced = True
            if walker.is_checkmate():
                return line, True
            if len(line) >= MATE_LINE_MAX_PLIES:
                return line, False

        # No usable move came back, so another search would just repeat itself.
        if not advanced:
            break

    return line, walker.is_checkmate()


async def classify_single_move(
    pool: EnginePool,
    board_before: chess.Board,
    move: chess.Move,
    depth: int,
) -> tuple[str, int, EvalResult, EvalResult, tuple[str, str]]:
    """Classify one ad-hoc move with the SAME rules as full-game analysis.

    Used by explore mode, where the user plays a move off the mainline and we
    want a move-type badge for it. Runs at the caller's (lighter) depth to stay
    interactive, with the usual shallow multipv probe for the "only move" gap.

    Returns (label, cpl, eval_before, eval_after, second_best) so the caller can
    reuse the post-move evaluation for the eval bar without searching it twice,
    and draw the second-best arrow without another probe.

    `second_best` is the runner-up move in the position AFTER the move, matching
    `after.best_move_uci` — both arrows then describe the position the caller is
    showing on the board.
    """
    before = await pool.analyse(board_before, depth, 1)

    after_board = board_before.copy()
    after_board.push(move)
    # multipv=2 so the runner-up move comes out of the search the eval bar
    # already needs, rather than a second one.
    after = await pool.analyse(after_board, depth, 2)
    second_best = (after.second_best_move_uci, after.second_best_move_san)

    # Same cheap gap probe the full-game path uses, so "Great" can still fire.
    probe = await pool.analyse(
        board_before, min(GAP_PROBE_DEPTH, depth), 2
    )
    gap = _second_best_gap(probe, board_before.turn == chess.WHITE)

    best_move = (
        chess.Move.from_uci(before.best_move_uci) if before.best_move_uci else None
    )
    ctx = clf.MoveContext(
        board_before=board_before.copy(),
        played_move=move,
        eval_before_white=before.score_cp,
        best_eval_white=before.score_cp,
        eval_after_white=after.score_cp,
        best_move=best_move,
        ply=ply_of(board_before),
        second_best_gap=gap,
        pv_uci=list(before.pv_uci),
    )
    label, cpl = clf.classify_move(ctx)
    return label, cpl, before, after, second_best


def _build_move_row(
    *,
    board_before: chess.Board,
    move: chess.Move,
    ply: int,
    before: EvalResult,
    after: EvalResult,
    fen_after: str,
    second_best_gap: int | None = None,
    second_best: tuple[str, str] = ("", ""),
) -> MoveAnalysis:
    """Classify one move from already-computed node evals (no new searches)."""
    white_to_move = board_before.turn == chess.WHITE
    color = "white" if white_to_move else "black"

    eval_before_white = before.score_cp
    # With best play the engine's own eval of the pre-move position stands.
    best_eval_white = before.score_cp
    eval_after_white = after.score_cp

    best_move = (
        chess.Move.from_uci(before.best_move_uci) if before.best_move_uci else None
    )

    ctx = clf.MoveContext(
        board_before=board_before.copy(),
        played_move=move,
        eval_before_white=eval_before_white,
        eval_after_white=eval_after_white,
        best_eval_white=best_eval_white,
        best_move=best_move,
        ply=ply,
        second_best_gap=second_best_gap,
        pv_uci=list(before.pv_uci),
    )
    label, cpl = clf.classify_move(ctx)

    return MoveAnalysis(
        ply=ply,
        move_number=board_before.fullmove_number,
        color=color,
        san=board_before.san(move),
        uci=move.uci(),
        fen_before=board_before.fen(),
        fen_after=fen_after,
        eval_before=eval_before_white,
        eval_after=eval_after_white,
        cpl=cpl,
        best_move_uci=before.best_move_uci,
        best_move_san=before.best_move_san,
        pv=" ".join(before.pv_uci[:12]),
        second_best_uci=second_best[0],
        second_best_san=second_best[1],
        classification=label,
    )


def _phase_breakdown(
    per_phase_accs: dict[str, list[float]], per_phase_cpls: dict[str, list[int]]
) -> dict[str, dict[str, float | int | None]]:
    """Summarise one player's accuracy/ACPL/estimated strength by phase.

    Phase accuracy is the PLAIN MEAN of the per-move accuracies, unlike the
    whole-game figure which uses the volatility-weighted + harmonic blend. A
    phase can be a handful of moves, and the harmonic term is dominated by its
    smallest value, so on small samples it swings wildly and would read as
    noise. The whole-game number is unchanged.
    """
    out: dict[str, dict[str, float | int | None]] = {}
    for phase in clf.PHASES:
        accs = per_phase_accs[phase]
        cpls = per_phase_cpls[phase]
        moves = len(accs)
        if moves == 0:
            out[phase] = {
                "moves": 0, "accuracy": 0.0, "acpl": 0.0, "estimated": None
            }
            continue
        accuracy = sum(accs) / moves
        out[phase] = {
            "moves": moves,
            "accuracy": round(accuracy, 1),
            "acpl": round(sum(cpls) / len(cpls), 1) if cpls else 0.0,
            # Too thin a sample to claim anything — the UI shows "—".
            "estimated": (
                clf.estimated_strength(accuracy)
                if moves >= clf.MIN_MOVES_PER_PHASE
                else None
            ),
        }
    return out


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
    # Win% (0..100, each player's own POV) at each of their positions. Feeds the
    # volatility weighting in the accuracy blend.
    white_wps: list[float] = []
    black_wps: list[float] = []

    # Same per-move accuracies and losses, split by game phase.
    phase_accs: dict[str, dict[str, list[float]]] = {
        "white": {p: [] for p in clf.PHASES},
        "black": {p: [] for p in clf.PHASES},
    }
    phase_cpls: dict[str, dict[str, list[int]]] = {
        "white": {p: [] for p in clf.PHASES},
        "black": {p: [] for p in clf.PHASES},
    }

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

        # Phase comes from the position the move was played FROM. Rebuilt from
        # the stored FEN so the analysis loop itself stays untouched.
        try:
            phase = clf.detect_phase(chess.Board(r.fen_before), r.ply)
        except ValueError:
            phase = clf.PHASE_MIDDLEGAME

        if white_pov:
            white_accs.append(acc)
            white_cpls.append(r.cpl)
            white_wps.append(wp_before * 100.0)
            white_counts[r.classification] = white_counts.get(r.classification, 0) + 1
            phase_accs["white"][phase].append(acc)
            phase_cpls["white"][phase].append(r.cpl)
        else:
            black_accs.append(acc)
            black_cpls.append(r.cpl)
            black_wps.append(wp_before * 100.0)
            black_counts[r.classification] = black_counts.get(r.classification, 0) + 1
            phase_accs["black"][phase].append(acc)
            phase_cpls["black"][phase].append(r.cpl)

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

    meta.white_accuracy = round(clf.game_accuracy(white_accs, white_wps), 1)
    meta.black_accuracy = round(clf.game_accuracy(black_accs, black_wps), 1)
    meta.white_acpl = round(sum(white_cpls) / len(white_cpls), 1) if white_cpls else 0.0
    meta.black_acpl = round(sum(black_cpls) / len(black_cpls), 1) if black_cpls else 0.0
    meta.white_counts = json.dumps(white_counts)
    meta.black_counts = json.dumps(black_counts)
    meta.white_phases = json.dumps(
        _phase_breakdown(phase_accs["white"], phase_cpls["white"])
    )
    meta.black_phases = json.dumps(
        _phase_breakdown(phase_accs["black"], phase_cpls["black"])
    )
    meta.turning_point = json.dumps(turning)
    meta.depth = depth
    session.commit()
