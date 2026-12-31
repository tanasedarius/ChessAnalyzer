"""Move classification + accuracy math.

IMPORTANT: chess.com's exact move-classification formula is closed and
unpublished. Everything here is a *documented approximation* built from signals
anyone can compute from an engine:

  * centipawn loss (cpl): how much worse the played move is than the engine's
    best move, measured from the mover's point of view;
  * whether the move matches the engine's top choice ("is best");
  * win-probability swing: cpl re-expressed on a 0..1 win-probability scale via
    a standard logistic mapping, because a 100cp blunder matters far more in an
    equal position than in a winning one;
  * a few heuristics for the "spectacular" labels (Brilliant / Great / Miss).

ALL tunable numbers live in the THRESHOLDS block below so they are easy to find
and adjust. Change them freely; nothing else in the app hard-codes these cuts.

Labels mirror chess.com's UI exactly:
  Brilliant (!!), Great (!), Best, Excellent, Good, Book,
  Inaccuracy (?!), Mistake (?), Blunder (??), Miss.
"""
from __future__ import annotations

import math
from dataclasses import dataclass

import chess

from .engine import MATE_SCORE

# --------------------------------------------------------------------------- #
# Canonical label names (match chess.com's wording).
# --------------------------------------------------------------------------- #
BRILLIANT = "Brilliant"
GREAT = "Great"
BEST = "Best"
EXCELLENT = "Excellent"
GOOD = "Good"
BOOK = "Book"
INACCURACY = "Inaccuracy"
MISTAKE = "Mistake"
MISS = "Miss"
BLUNDER = "Blunder"

ALL_LABELS = [
    BRILLIANT, GREAT, BEST, EXCELLENT, GOOD, BOOK,
    INACCURACY, MISTAKE, MISS, BLUNDER,
]

# --------------------------------------------------------------------------- #
# THRESHOLDS — tune here.
# --------------------------------------------------------------------------- #

# Logistic steepness for centipawns -> win probability. 0.00368 is the constant
# used by Lichess (win% = 50 + 50*(2/(1+exp(-0.00368*cp)) - 1)). We keep the same
# so accuracy numbers line up with the widely-used Lichess-style scale.
WIN_PROB_K = 0.00368

# Centipawn-loss buckets (used together with win-prob swing). Values are the
# UPPER bound of each bucket, in centipawns, for a move that is NOT the engine's
# top move. A move at or below EXCELLENT_MAX but not best is "Excellent", etc.
BEST_MATCH_CPL_MAX = 0      # exactly the engine move (or equal-eval) => Best
EXCELLENT_CPL_MAX = 20
GOOD_CPL_MAX = 50
INACCURACY_CPL_MAX = 100
MISTAKE_CPL_MAX = 250
# Anything above MISTAKE_CPL_MAX is a Blunder.

# Win-probability swing (0..1) overrides for the error labels. A move is at
# least this bad on the win-prob scale to earn the label, whichever of cpl/swing
# is harsher wins. This catches big practical swings the raw cp buckets miss.
INACCURACY_WP_SWING = 0.06
MISTAKE_WP_SWING = 0.12
BLUNDER_WP_SWING = 0.22

# "Book" moves: if we are still within the opening (<= this many plies) and the
# move is reasonable (small loss), label it Book instead of Best/Excellent.
BOOK_MAX_PLY = 16
BOOK_CPL_MAX = 25

# Brilliant / Great heuristics.
# Brilliant: the move is (essentially) best AND it is a sound sacrifice — it
# gives up material the opponent could capture, yet the position stays good for
# the mover. We require the post-move eval to still favour the mover by at least
# BRILLIANT_MIN_EVAL centipawns and the move to hang >= BRILLIANT_MIN_MATERIAL.
BRILLIANT_MIN_MATERIAL = 2       # in pawns (a minor piece or more, roughly)
BRILLIANT_MIN_EVAL = -50         # position still ~equal-or-better after the sac
BRILLIANT_MAX_CPL = 10           # must be best (or nearly)

# Great: the move is best/near-best AND it was the *only* good move — every
# alternative is much worse. Approximated by the gap between best and 2nd-best.
# We don't always have 2nd-best, so Great also fires when a best move converts a
# losing/equal spot into a clearly better one (a found resource).
GREAT_MAX_CPL = 15
GREAT_ONLY_MOVE_GAP = 150        # best is this much better than alternatives

# Miss: chess.com flags "Miss" when the player had a clearly winning/strong shot
# (often a tactic) and chose something that throws most of it away. Approximated
# as: engine had a strong advantage available (>= MISS_BEST_EVAL) and the played
# move is at least a Mistake-sized drop.
MISS_BEST_EVAL = 200
MISS_MIN_CPL = 150


def win_prob_from_cp(cp: int) -> float:
    """Map centipawns (mover POV) to win probability in [0, 1].

    Lichess-style logistic. Mate scores saturate near 0/1.
    """
    cp = max(-MATE_SCORE, min(MATE_SCORE, cp))
    return 1.0 / (1.0 + math.exp(-WIN_PROB_K * cp))


def accuracy_from_win_prob_loss(win_before: float, win_after: float) -> float:
    """Per-move accuracy % from the drop in win probability.

    Uses the Lichess formula:
        accuracy = 103.1668 * exp(-4.0355 * wp_loss) - 3.1669
    clamped to [0, 100], where wp_loss is the win-probability lost by the move
    (from the mover's POV, in 0..1). A perfect move (no loss) => ~100.
    """
    wp_loss = max(0.0, win_before - win_after)
    acc = 103.1668 * math.exp(-4.0355 * wp_loss) - 3.1669
    return max(0.0, min(100.0, acc))


def game_accuracy(move_accuracies: list[float]) -> float:
    """Combine per-move accuracies into one game accuracy for a player.

    chess.com/Lichess blend a weighted mean with a "volatility" harmonic-style
    term. We use the simple mean of per-move accuracies, which tracks the same
    scale closely and is easy to reason about. Returns 0..100.
    """
    if not move_accuracies:
        return 0.0
    return sum(move_accuracies) / len(move_accuracies)


@dataclass
class MoveContext:
    """Everything the classifier needs about one played move."""

    board_before: chess.Board      # position before the move
    played_move: chess.Move        # the move actually played
    eval_before_white: int         # engine eval before, White POV (cp)
    eval_after_white: int          # engine eval after the played move, White POV
    best_eval_white: int           # eval if the engine's best move were played
    best_move: chess.Move | None   # engine's top move in this position
    ply: int                       # 1-based half-move index
    # Gap (cp) between best and the next-best alternative, if known (>=0), else None.
    second_best_gap: int | None = None


def _mover_pov(cp_white: int, white_to_move: bool) -> int:
    """Flip a White-POV eval to the mover's POV."""
    return cp_white if white_to_move else -cp_white


def _hanging_material_pawns(ctx: MoveContext) -> float:
    """Rough material the move offers up: does the moved piece land on a square
    the opponent can immediately capture, and is there a net material give-up?

    Returns the value (in pawns) of the largest capture the opponent has on the
    moved piece's destination, 0 if it is defended/none. This is a heuristic
    sacrifice detector, not a full tactics solver.
    """
    board = ctx.board_before.copy()
    board.push(ctx.played_move)
    dest = ctx.played_move.to_square
    # After pushing, board.turn is the opponent. The opponent's attackers of the
    # destination square are the pieces that can capture what we just moved.
    opp = board.turn
    attackers = board.attackers(opp, dest)
    if not attackers:
        return 0.0
    piece = board.piece_at(dest)
    if piece is None:
        return 0.0
    values = {
        chess.PAWN: 1.0, chess.KNIGHT: 3.0, chess.BISHOP: 3.0,
        chess.ROOK: 5.0, chess.QUEEN: 9.0, chess.KING: 0.0,
    }
    defenders = board.attackers(not opp, dest)
    # If undefended and attacked, the whole piece is hanging; if defended, treat
    # as a sacrifice only when attacker is cheaper (simplified SEE).
    if not defenders:
        return values.get(piece.piece_type, 0.0)
    cheapest_attacker = min(
        values.get(board.piece_at(sq).piece_type, 0.0) for sq in attackers
    )
    if cheapest_attacker < values.get(piece.piece_type, 0.0):
        return values.get(piece.piece_type, 0.0) - cheapest_attacker
    return 0.0


def classify_move(ctx: MoveContext) -> tuple[str, int]:
    """Classify a move and return (label, cpl).

    cpl is centipawn loss from the mover's POV, >= 0.
    """
    white_to_move = ctx.board_before.turn == chess.WHITE

    best_mover = _mover_pov(ctx.best_eval_white, white_to_move)
    played_mover = _mover_pov(ctx.eval_after_white, white_to_move)
    cpl = max(0, best_mover - played_mover)

    is_best = (
        ctx.best_move is not None and ctx.played_move == ctx.best_move
    ) or cpl <= BEST_MATCH_CPL_MAX

    # Win-probability swing from the mover's POV.
    wp_before = win_prob_from_cp(_mover_pov(ctx.eval_before_white, white_to_move))
    wp_after = win_prob_from_cp(played_mover)
    wp_swing = max(0.0, wp_before - wp_after)

    # --- Book: early + accurate ---------------------------------------------
    if ctx.ply <= BOOK_MAX_PLY and cpl <= BOOK_CPL_MAX:
        return BOOK, cpl

    # --- Brilliant: best + sound sacrifice ----------------------------------
    if cpl <= BRILLIANT_MAX_CPL:
        sac = _hanging_material_pawns(ctx)
        if sac >= BRILLIANT_MIN_MATERIAL and played_mover >= BRILLIANT_MIN_EVAL:
            return BRILLIANT, cpl

    # --- Great: best/near-best AND the only move that holds -----------------
    if cpl <= GREAT_MAX_CPL and ctx.second_best_gap is not None:
        if ctx.second_best_gap >= GREAT_ONLY_MOVE_GAP:
            return GREAT, cpl

    # --- Error ladder, harsher of cp-bucket and win-prob swing --------------
    label_by_cp = _label_by_cpl(cpl, is_best)
    label_by_swing = _label_by_swing(wp_swing)
    label = _harsher(label_by_cp, label_by_swing)

    # --- Miss: a strong/winning idea was available and thrown away ----------
    if best_mover >= MISS_BEST_EVAL and cpl >= MISS_MIN_CPL:
        # Only relabel if we were about to call it Mistake/Blunder anyway.
        if label in {MISTAKE, BLUNDER}:
            return MISS, cpl

    return label, cpl


def _label_by_cpl(cpl: int, is_best: bool) -> str:
    if is_best:
        return BEST
    if cpl <= EXCELLENT_CPL_MAX:
        return EXCELLENT
    if cpl <= GOOD_CPL_MAX:
        return GOOD
    if cpl <= INACCURACY_CPL_MAX:
        return INACCURACY
    if cpl <= MISTAKE_CPL_MAX:
        return MISTAKE
    return BLUNDER


def _label_by_swing(wp_swing: float) -> str:
    if wp_swing >= BLUNDER_WP_SWING:
        return BLUNDER
    if wp_swing >= MISTAKE_WP_SWING:
        return MISTAKE
    if wp_swing >= INACCURACY_WP_SWING:
        return INACCURACY
    # Below the inaccuracy threshold the swing signal says nothing; return the
    # mildest label so it never overrides the cp-bucket (which may be Best).
    return BEST


# Severity ordering so we can pick the harsher of two labels.
_SEVERITY = {
    BEST: 0, EXCELLENT: 1, GOOD: 2, BOOK: 2,
    INACCURACY: 3, MISTAKE: 4, MISS: 4, BLUNDER: 5,
    GREAT: 0, BRILLIANT: 0,
}


def _harsher(a: str, b: str) -> str:
    return a if _SEVERITY.get(a, 0) >= _SEVERITY.get(b, 0) else b
